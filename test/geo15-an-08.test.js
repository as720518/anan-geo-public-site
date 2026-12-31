/**
 * geo15-an-08：anangeo.com 文章加作者框＋`/about/` 連結
 * 跑法：node --test --test-timeout=120000 test/geo15-an-08.test.js
 *
 * 驗收（原單）：
 * - 每篇文章頁面都看得到作者（作者框，不是只有 meta 小字）
 * - 作者框連到 `/about/`，且 `/about/` 本身回 200
 *
 * 守門：
 * - 作者框只出現一次、主詞是阿男，不使用「我們／它／AI／人工智慧／優惠／折扣／限時」
 * - BlogPosting 的 author 節點 url 指到 `/about/`，作者實體與頁面對得上
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

import geoWorker from "../worker.js";
import { articleSlug, resetArticlesCache } from "../functions/lib/geo-articles.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const ORIGIN = "https://anangeo.com";

/* ---------------- 測試替身：D1、靜態檔、relay ---------------- */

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

const ARTICLES = [
  {
    id: "prm_0001a1b2c3d4e5f6",
    title: "花錢做官網卻零詢問？補上這結構，舊站也能活過來",
    summary: "第 1 篇內文第一段，講老闆最常遇到的問題。\n\n第二段：怎麼做。",
    price_summary: "",
    image_url: null,
    threads_permalink: null,
    published_at: "2026-11-01T01:00:00.000Z",
    updated_at: "2026-11-01T02:00:00.000Z",
  },
  {
    id: "prm_0002a1b2c3d4e5f6",
    title: "Google 商家檔案沒人看？三個設定讓地圖排名回來",
    summary: "第 2 篇內文第一段。\n\n第二段：怎麼做。",
    price_summary: "在地商家",
    image_url: null,
    threads_permalink: null,
    published_at: "2026-11-02T01:00:00.000Z",
    updated_at: "2026-11-02T02:00:00.000Z",
  },
  {
    id: "prm_0003a1b2c3d4e5f6",
    title: "實戰案例：小吃店三週被 ChatGPT 推薦的過程",
    summary: "第 3 篇內文第一段。\n\n第二段：怎麼做。",
    price_summary: "",
    image_url: null,
    threads_permalink: null,
    published_at: "2026-11-03T01:00:00.000Z",
    updated_at: "2026-11-03T02:00:00.000Z",
  },
];

function installRelay(list) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    if (u.pathname === "/api/promotions") {
      return new Response(JSON.stringify({ tenant: "geo-26d78867", count: list.length, promotions: list }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("{}", { status: 404 });
  };
  return () => (globalThis.fetch = original);
}

function makeEnv() {
  return { ASSETS: makeAssets(), DB: createSqliteD1() };
}

async function get(env, pathname) {
  const waits = [];
  const resp = await geoWorker.fetch(new Request(`${ORIGIN}${pathname}`, { headers: { accept: "text/html" } }), env, {
    waitUntil: (p) => waits.push(p),
  });
  await Promise.all(waits);
  return resp;
}

/* ---------------- 解析小工具 ---------------- */

const strip = (s) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, "")
    .trim();

function authorBoxOf(html) {
  const m = /<aside[^>]*class="[^"]*article-author[^"]*"[\s\S]*?<\/aside>/.exec(html);
  return m ? m[0] : "";
}

function jsonLdOf(html) {
  const out = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) out.push(JSON.parse(m[1]));
  return out;
}

async function renderAll() {
  resetArticlesCache();
  const restore = installRelay(ARTICLES);
  const env = makeEnv();
  try {
    const pages = [];
    for (const item of ARTICLES) {
      const slug = articleSlug(item);
      const resp = await get(env, `/articles/${encodeURIComponent(slug)}/`);
      assert.equal(resp.status, 200, `${slug} 應 200`);
      pages.push({ item, slug, html: await resp.text() });
    }
    return { pages, env };
  } finally {
    restore();
  }
}

/* ---------------- 驗收 ---------------- */

test("驗收 1：每篇文章頁面都有可見作者框（不是只有 meta 小字）", async () => {
  const { pages } = await renderAll();
  for (const { item, html } of pages) {
    const box = authorBoxOf(html);
    assert.ok(box, `文章「${item.title}」缺少作者框 <aside class="article-author">`);
    assert.equal((html.match(/class="[^"]*article-author"/g) || []).length, 1, `文章「${item.title}」作者框只能有一個`);
    const text = strip(box);
    assert.match(text, /阿男/, `文章「${item.title}」作者框要寫出作者阿男`);
    assert.ok(text.length >= 40, `文章「${item.title}」作者框介紹太短（${text.length} 字）`);
  }
});

test("驗收 2：作者框連到 /about/，且 /about/ 回 200", async () => {
  const { pages, env } = await renderAll();
  for (const { item, html } of pages) {
    const box = authorBoxOf(html);
    assert.match(box, /href="\/about\/"/, `文章「${item.title}」作者框要有 href="/about/" 連結`);
  }
  const resp = await get(env, "/about/");
  assert.equal(resp.status, 200, "/about/ 應回 200");
  assert.match(resp.headers.get("content-type"), /text\/html/, "/about/ 要是 HTML");
  const about = await resp.text();
  assert.match(about, /<link rel="canonical" href="https:\/\/anangeo\.com\/about\/">/, "/about/ canonical 要正確");
  assert.doesNotMatch(about, /張簡俊男/, "/about/ 不得出現本名");
  assert.match(strip(about), /關於阿男/, "/about/ 要寫出公開名稱阿男");
});

test("驗收 3：作者框對外文字守則（主詞阿男；不用我們／它／AI／人工智慧／優惠／折扣／限時）", async () => {
  const { pages } = await renderAll();
  for (const { item, html } of pages) {
    assert.ok(authorBoxOf(html), `文章「${item.title}」缺少作者框，文字守則無從檢查`);
    const text = strip(authorBoxOf(html));
    assert.equal(text.includes("我們"), false, `文章「${item.title}」作者框不應出現「我們」`);
    assert.equal(text.includes("它"), false, `文章「${item.title}」作者框不應出現「它」`);
    assert.equal(text.includes("人工智慧"), false, `文章「${item.title}」作者框不應出現「人工智慧」`);
    for (const w of ["優惠", "折扣", "限時"]) {
      assert.equal(text.includes(w), false, `文章「${item.title}」作者框不應出現「${w}」`);
    }
    assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/i.test(text), false, `文章「${item.title}」作者框不應出現獨立 AI 字樣`);
  }
});

test("驗收 4：BlogPosting 的 author 節點連到 /about/（作者實體與頁面對得上）", async () => {
  const { pages } = await renderAll();
  for (const { item, html } of pages) {
    const graph = jsonLdOf(html).flatMap((j) => j["@graph"] || [j]);
    const art = graph.find((n) => n["@type"] === "BlogPosting" || n["@type"] === "Article");
    assert.ok(art?.author, `文章「${item.title}」要有 BlogPosting author`);
    assert.equal(art.author.name, "阿男", `文章「${item.title}」author.name 要是阿男`);
    assert.equal(art.author.url, `${ORIGIN}/about/`, `文章「${item.title}」author.url 要指 /about/`);
  }
});

test("驗收 5（原單字面）：文章列表每一篇都能點進有作者框的文章頁", async () => {
  resetArticlesCache();
  const restore = installRelay(ARTICLES);
  const env = makeEnv();
  try {
    const resp = await get(env, "/articles/");
    assert.equal(resp.status, 200, "/articles/ 應 200");
    const html = await resp.text();
    const links = [...html.matchAll(/href="(\/articles\/[^"/]+\/)"/g)].map((m) => m[1]);
    const articleLinks = [...new Set(links.filter((h) => h !== "/articles/"))];
    assert.ok(articleLinks.length >= ARTICLES.length, `/articles/ 應列出 ${ARTICLES.length} 篇文章，實際 ${articleLinks.length}`);
    for (const href of articleLinks) {
      const page = await get(env, href);
      assert.equal(page.status, 200, `${href} 應 200`);
      assert.ok(authorBoxOf(await page.text()), `${href} 應有作者框`);
    }
  } finally {
    restore();
  }
});
