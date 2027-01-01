/**
 * geo-articles-1：官網貼文（relay promotions）每篇獨立成頁、文章列表分頁、首頁只留最新 3 篇
 *
 * 守門：
 * - /articles/<易讀 slug>/：canonical、og:url、Article JSON-LD（作者、發布日、修改日）、麵包屑、三題快答、免費健檢
 * - /articles/、/articles/page/N/、/articles/category/<分類>/：每頁 10 篇，可被搜尋引擎讀的網址
 * - 首頁只放最新 3 篇＋「看實戰筆記 →」
 * - sitemap.xml、llms.txt、llms-full.txt、rss.xml 收錄每篇文章網址
 * - 舊網址（/articles/<relay id>/、標題改過的 slug）301 到正確網址；首頁 #relay-updates 錨點導到 /articles/
 * - relay 只回最新 50 篇：較舊的文章存在 D1，不會從網站消失；下架的文章會消失
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

import geoWorker from "../worker.js";
import {
  articleSlug,
  categorizeArticle,
  resetArticlesCache,
  RELAY_ARTICLES_LIMIT,
} from "../functions/lib/geo-articles.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const ORIGIN = "https://anangeo.com";

function createSqliteD1() {
  const db = new DatabaseSync(":memory:");
  const norm = (args) => args.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
  function makeStatement(query, bindings = []) {
    return {
      bind(...args) {
        return makeStatement(query, norm(args));
      },
      async first(colName) {
        const row = db.prepare(query).get(...bindings);
        if (!row) return null;
        if (colName) return row[colName] ?? null;
        return { ...row };
      },
      async all() {
        return { success: true, results: db.prepare(query).all(...bindings).map((r) => ({ ...r })) };
      },
      async run() {
        const info = db.prepare(query).run(...bindings);
        return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
      },
    };
  }
  return {
    prepare: (q) => makeStatement(q),
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
    async exec(sql) {
      db.exec(sql);
      return { count: 1 };
    },
  };
}

const CONTENT_TYPES = {
  ".html": "text/html",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".css": "text/css",
  ".js": "text/javascript",
};

function makeAssets() {
  return {
    async fetch(input) {
      const url = new URL(typeof input === "string" ? input : input.url);
      let p = url.pathname;
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(GEO_ROOT, decodeURIComponent(p));
      try {
        const body = readFileSync(file);
        const ext = path.extname(file);
        return new Response(body, { status: 200, headers: { "content-type": CONTENT_TYPES[ext] || "application/octet-stream" } });
      } catch {
        return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
      }
    },
  };
}

const TOPICS = [
  "花錢做官網卻零詢問？補上這結構，舊站也能活過來",
  "Google 商家檔案沒人看？三個設定讓地圖排名回來",
  "客人問 AI 時，會不會推薦你？先免費測一次網站",
  "實戰案例：小吃店三週被 ChatGPT 推薦的過程",
];

function makeItem(n, { base = Date.parse("2026-11-01T00:00:00Z") } = {}) {
  const hex = n.toString(16).padStart(4, "0");
  return {
    id: `prm_${hex}a1b2c3d4e5f6`,
    title: `${TOPICS[n % TOPICS.length]}（第${n}篇）`,
    summary: `第${n}篇內文第一段，講老闆最常遇到的問題。\n\n第二段：怎麼做。\n\n1. 先檢查\n2. 再修正`,
    price_summary: n % 2 ? "在地商家・GEO優化" : "",
    image_url: n % 3 === 0 ? `https://relay.anangeo.com/media/poster-${hex}.svg` : null,
    threads_permalink: n % 5 === 0 ? `https://www.threads.com/@cccnan.music/post/P${hex}` : null,
    published_at: new Date(base + n * 3600 * 1000).toISOString(),
    updated_at: new Date(base + n * 3600 * 1000 + 600000).toISOString(),
  };
}

/** relay 模擬：一律依發布時間新→舊，最多回 limit（上限 50）篇 */
function installRelay(getList) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    calls.push(u.toString());
    if (u.pathname === "/api/promotions") {
      const limit = Math.min(Number(u.searchParams.get("limit")) || 20, 50);
      const list = [...getList()].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at)).slice(0, limit);
      return new Response(JSON.stringify({ tenant: "geo-26d78867", count: list.length, promotions: list }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("{}", { status: 404 });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

function makeEnv() {
  return { ASSETS: makeAssets(), DB: createSqliteD1() };
}

async function get(env, pathname, ctx) {
  const waits = [];
  const c = ctx || { waitUntil: (p) => waits.push(p) };
  const resp = await geoWorker.fetch(new Request(`${ORIGIN}${pathname}`, { headers: { accept: "text/html" } }), env, c);
  await Promise.all(waits);
  return resp;
}

function canonicalOf(html) {
  const m = html.match(/<link rel="canonical" href="([^"]+)">/);
  return m ? m[1] : null;
}

function jsonLdOf(html) {
  const out = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) out.push(JSON.parse(m[1]));
  return out;
}

function countArticleCards(html) {
  return (html.match(/data-article-card="true"/g) || []).length;
}

function sorted(list) {
  return [...list].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
}

test("articleSlug：易讀（保留中文標題）＋短碼，網址安全", () => {
  const item = { id: "prm_f57dabfa4ea040a2", title: "花錢做官網卻零詢問？補上這結構，舊站也能活過來" };
  const slug = articleSlug(item);
  assert.match(slug, /^花錢做官網卻零詢問-補上這結構-舊站也能活過來-f57dabfa$/);
  assert.doesNotMatch(slug, /[?？，,/#\s]/);
  assert.equal(categorizeArticle({ title: "Google 商家檔案沒人看", summary: "" }), "google-business");
  assert.equal(categorizeArticle({ title: "實戰案例：小吃店", summary: "" }), "case-study");
  assert.equal(categorizeArticle({ title: "花錢做官網卻零詢問", summary: "" }), "website");
  assert.equal(categorizeArticle({ title: "客人問 AI 時", summary: "" }), "ai-search");
});

test("每篇文章有自己的頁面：canonical、OG、Article JSON-LD、麵包屑、三題快答、免費健檢", async () => {
  resetArticlesCache();
  const items = Array.from({ length: 6 }, (_, i) => makeItem(i + 1));
  const relay = installRelay(() => items);
  try {
    const env = makeEnv();
    for (const raw of items) {
      const slug = articleSlug(raw);
      const url = `${ORIGIN}/articles/${encodeURIComponent(slug)}/`;
      const resp = await get(env, `/articles/${encodeURIComponent(slug)}/`);
      assert.equal(resp.status, 200, `${slug} 應 200`);
      assert.match(resp.headers.get("content-type"), /text\/html; charset=utf-8/);
      const html = await resp.text();
      assert.equal(canonicalOf(html), url);
      assert.ok(html.includes(`<meta property="og:url" content="${url}">`));
      assert.ok(html.includes('<meta property="og:type" content="article">'));
      assert.match(html, /<title>[^<]*第\d+篇[^<]*｜阿男 GEO 實戰工坊<\/title>/);
      assert.match(html, /<meta name="description" content="[^"]{10,}">/);
      const graph = jsonLdOf(html).flatMap((j) => j["@graph"] || [j]);
      const art = graph.find((n) => n["@type"] === "BlogPosting" || n["@type"] === "Article");
      assert.ok(art, "要有 Article／BlogPosting");
      assert.equal(art.headline, raw.title);
      assert.equal(art.mainEntityOfPage, url);
      assert.ok(art.author && art.author.name, "要有作者");
      assert.equal(art.datePublished, raw.published_at);
      assert.equal(art.dateModified, raw.updated_at);
      const crumbs = graph.find((n) => n["@type"] === "BreadcrumbList");
      assert.ok(crumbs, "要有 BreadcrumbList");
      assert.equal(crumbs.itemListElement.length, 3);
      assert.equal(crumbs.itemListElement[1].item, `${ORIGIN}/articles/`);
      assert.equal(crumbs.itemListElement[2].item, url);
      assert.match(html, /class="breadcrumb"/);
      assert.match(html, /href="\/#faq3-[a-z-]+-title"[^>]*>[^<]*三題快答/);
      assert.match(html, /href="\/#live-check"[^>]*>[^<]*免費看網站分數/);
      assert.ok(html.includes("第二段：怎麼做。"), "內文要完整顯示");
    }
    // 舊 relay id 網址、標題改過的 slug → 301 到正確網址
    const first = items[0];
    const r1 = await get(env, `/articles/${first.id}/`);
    assert.equal(r1.status, 301);
    assert.equal(r1.headers.get("location"), `${ORIGIN}/articles/${encodeURIComponent(articleSlug(first))}/`);
    const short = articleSlug(first).split("-").pop();
    const r2 = await get(env, `/articles/${encodeURIComponent("舊標題")}-${short}/`);
    assert.equal(r2.status, 301);
    assert.equal(r2.headers.get("location"), `${ORIGIN}/articles/${encodeURIComponent(articleSlug(first))}/`);
    const r3 = await get(env, `/articles/${encodeURIComponent(articleSlug(first))}`);
    assert.equal(r3.status, 301, "沒斜線補斜線");
    const r404 = await get(env, `/articles/${encodeURIComponent("不存在的文章")}-deadbeef/`);
    assert.equal(r404.status, 404);
  } finally {
    relay.restore();
  }
});

test("文章列表 /articles/：每頁 10 篇、/articles/page/N/ 分頁、分類篩選", async () => {
  resetArticlesCache();
  const items = Array.from({ length: 23 }, (_, i) => makeItem(i + 1));
  const relay = installRelay(() => items);
  try {
    const env = makeEnv();
    const order = sorted(items);
    const p1 = await get(env, "/articles/");
    assert.equal(p1.status, 200);
    const h1 = await p1.text();
    assert.equal(canonicalOf(h1), `${ORIGIN}/articles/`);
    assert.equal(countArticleCards(h1), 10);
    assert.ok(h1.includes(`/articles/${encodeURIComponent(articleSlug(order[0]))}/`), "第 1 頁從最新開始");
    assert.match(h1, /<link rel="next" href="https:\/\/anangeo\.com\/articles\/page\/2\/">/);
    assert.match(h1, /href="\/articles\/page\/2\/"/);
    for (const key of ["website", "google-business", "ai-search", "case-study"]) {
      assert.ok(h1.includes(`href="/articles/category/${key}/"`), `要有分類 ${key}`);
    }

    const p2 = await get(env, "/articles/page/2/");
    assert.equal(p2.status, 200);
    const h2 = await p2.text();
    assert.equal(canonicalOf(h2), `${ORIGIN}/articles/page/2/`);
    assert.equal(countArticleCards(h2), 10);
    assert.ok(h2.includes(`/articles/${encodeURIComponent(articleSlug(order[10]))}/`));
    assert.match(h2, /<link rel="prev" href="https:\/\/anangeo\.com\/articles\/">/);

    const p3 = await (await get(env, "/articles/page/3/")).text();
    assert.equal(countArticleCards(p3), 3, "舊文在最後一頁，不消失");
    assert.ok(p3.includes(`/articles/${encodeURIComponent(articleSlug(order[22]))}/`));

    assert.equal((await get(env, "/articles/page/4/")).status, 404);
    const redirect1 = await get(env, "/articles/page/1/");
    assert.equal(redirect1.status, 301);
    assert.equal(redirect1.headers.get("location"), `${ORIGIN}/articles/`);
    assert.equal((await get(env, "/articles")).status, 301);

    const cat = await get(env, "/articles/category/google-business/");
    assert.equal(cat.status, 200);
    const hc = await cat.text();
    const gbCount = items.filter((x) => categorizeArticle(x) === "google-business").length;
    assert.equal(countArticleCards(hc), gbCount);
    assert.equal(canonicalOf(hc), `${ORIGIN}/articles/category/google-business/`);
    assert.ok(!hc.includes("小吃店"), "分類頁不混入別的分類");
    assert.equal((await get(env, "/articles/category/not-a-cat/")).status, 404);

    const graph = jsonLdOf(h1).flatMap((j) => j["@graph"] || [j]);
    assert.ok(graph.find((n) => n["@type"] === "CollectionPage" || n["@type"] === "Blog"));
  } finally {
    relay.restore();
  }
});

test("首頁瘦身：完整站 /all/ 只放最新 3 篇文章卡＋「看實戰筆記 →」", async () => {
  resetArticlesCache();
  const items = Array.from({ length: 8 }, (_, i) => makeItem(i + 1));
  const relay = installRelay(() => items);
  try {
    const env = makeEnv();
    // geo-home-live-1：首頁 ≤3 屏，動態文章區塊隨舊首頁搬到 /all/。
    const html = await (await get(env, "/all/")).text();
    assert.equal(countArticleCards(html), 3);
    const order = sorted(items);
    for (const it of order.slice(0, 3)) {
      assert.ok(html.includes(`href="/articles/${encodeURIComponent(articleSlug(it))}/"`));
    }
    assert.ok(!html.includes(encodeURIComponent(articleSlug(order[3]))), "第 4 篇不在 /all/");
    assert.match(html, /<a[^>]+href="\/articles\/"[^>]*>看實戰筆記 →<\/a>/);
    assert.ok(!html.includes("data-relay-open"), "不再用彈窗整串閱讀");
  } finally {
    relay.restore();
  }
});

test("sitemap.xml、llms.txt、llms-full.txt、rss.xml 收錄每篇文章網址", async () => {
  resetArticlesCache();
  const items = Array.from({ length: 12 }, (_, i) => makeItem(i + 1));
  const relay = installRelay(() => items);
  try {
    const env = makeEnv();
    const sm = await get(env, "/sitemap.xml");
    assert.equal(sm.status, 200);
    const xml = await sm.text();
    assert.ok(xml.includes("<loc>https://anangeo.com/</loc>"), "原本網址保留");
    assert.ok(xml.includes("<loc>https://anangeo.com/articles/</loc>"));
    assert.ok(xml.includes("<loc>https://anangeo.com/articles/page/2/</loc>"));
    for (const it of items) {
      const loc = `${ORIGIN}/articles/${encodeURIComponent(articleSlug(it))}/`;
      assert.ok(xml.includes(`<loc>${loc}</loc>`), `sitemap 要有 ${loc}`);
    }
    assert.ok(xml.trim().endsWith("</urlset>"));

    for (const p of ["/llms.txt", "/llms-full.txt", "/rss.xml"]) {
      const body = await (await get(env, p)).text();
      for (const it of items) {
        const loc = `${ORIGIN}/articles/${encodeURIComponent(articleSlug(it))}/`;
        assert.ok(body.includes(loc), `${p} 要有 ${loc}`);
      }
    }
  } finally {
    relay.restore();
  }
});

test("新發的文章自動出現；relay 只回最新 50 篇時舊文仍在；下架的文章會消失", async () => {
  assert.equal(RELAY_ARTICLES_LIMIT, 50);
  resetArticlesCache();
  let items = Array.from({ length: 50 }, (_, i) => makeItem(i + 1));
  const relay = installRelay(() => items);
  try {
    const env = makeEnv();
    await get(env, "/articles/");
    // 立即發布 5 篇新文：relay 只回最新 50 篇，最舊 5 篇被擠出
    items = [...items, ...Array.from({ length: 5 }, (_, i) => makeItem(51 + i))];
    resetArticlesCache();
    const last = await (await get(env, "/articles/page/6/")).text();
    assert.equal(countArticleCards(last), 5, "共 55 篇，第 6 頁 5 篇（舊文不消失）");
    const oldest = makeItem(1);
    assert.equal((await get(env, `/articles/${encodeURIComponent(articleSlug(oldest))}/`)).status, 200);
    const newest = makeItem(55);
    assert.equal((await get(env, `/articles/${encodeURIComponent(articleSlug(newest))}/`)).status, 200, "新文自動有自己的頁");
    const latestHtml = await (await get(env, "/all/")).text();
    assert.ok(latestHtml.includes(encodeURIComponent(articleSlug(newest))), "/all/ 出現最新文章");

    // 下架：relay 清單不足 50 篇（完整清單）→ 不在清單裡的文章消失
    items = items.slice(-10).filter((x) => x.id !== makeItem(54).id);
    resetArticlesCache();
    const list = await (await get(env, "/articles/")).text();
    assert.equal(countArticleCards(list), 9);
    assert.equal((await get(env, `/articles/${encodeURIComponent(articleSlug(makeItem(54)))}/`)).status, 404);
    assert.equal((await get(env, `/articles/${encodeURIComponent(articleSlug(oldest))}/`)).status, 404);
  } finally {
    relay.restore();
  }
});

test("relay 暫時連不上：用 D1 存檔照常顯示文章頁", async () => {
  resetArticlesCache();
  const items = Array.from({ length: 4 }, (_, i) => makeItem(i + 1));
  let up = true;
  const original = globalThis.fetch;
  const relay = installRelay(() => items);
  const relayFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!up) throw new Error("network down");
    return relayFetch(input, init);
  };
  try {
    const env = makeEnv();
    await get(env, "/articles/");
    up = false;
    resetArticlesCache();
    const resp = await get(env, `/articles/${encodeURIComponent(articleSlug(items[0]))}/`);
    assert.equal(resp.status, 200);
    assert.equal(countArticleCards(await (await get(env, "/articles/")).text()), 4);
  } finally {
    globalThis.fetch = original;
    relay.restore();
  }
});

test("首頁舊錨點 #relay-updates 有人分享過：導到 /articles/；wrangler 讓 worker 先處理新網址", () => {
  const app = readFileSync(path.join(GEO_ROOT, "app.js"), "utf8");
  assert.match(app, /relay-updates[\s\S]{0,400}location\.replace\(["']\/articles\/["']\)/);
  const wr = readFileSync(path.join(GEO_ROOT, "wrangler.jsonc"), "utf8");
  for (const p of ['"/articles"', '"/articles/*"', '"/sitemap.xml"', '"/llms.txt"']) {
    assert.ok(wr.includes(p) || wr.includes('"run_worker_first": ["/*"]'), `run_worker_first 要有 ${p}（或 "/*" 全包；wrangler 4 不准重複規則，總經理 1204）`);
  }
});
