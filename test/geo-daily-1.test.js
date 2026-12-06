/**
 * geo-daily-1（官網端）：每日自動文章上 anangeo.com 文章頁的配合改動
 *
 * - 文章正文的「## 小標」排成標題；「## 常見問題」裡的 Q：／A：做成 FAQPage 結構化資料
 * - 新文章第一次出現（48 小時內發布、存檔裡沒有）就通知搜尋引擎（IndexNow），同一篇只通知一次；INDEXNOW_AUTO="false" 可關
 * - 撤下（relay 刪掉）後：單篇 404、sitemap 拿掉
 * - 給每日內容流水線讀問題雷達題目的內部端點：要權杖、只回改寫後的題目與熱度，不回網址
 *
 * 全部用替身（relay、IndexNow 都是假 fetch）。
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readFileSync } from "node:fs";

import geoWorker from "../worker.js";
import { articleSlug, resetArticlesCache } from "../functions/lib/geo-articles.js";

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
    raw: db,
    prepare: (q) => makeStatement(q),
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

function makeAssets() {
  return {
    async fetch(input) {
      const url = new URL(typeof input === "string" ? input : input.url);
      let p = url.pathname;
      if (p.endsWith("/")) p += "index.html";
      try {
        const body = readFileSync(path.join(GEO_ROOT, decodeURIComponent(p)));
        const type = p.endsWith(".xml") ? "application/xml" : p.endsWith(".txt") ? "text/plain" : "text/html";
        return new Response(body, { status: 200, headers: { "content-type": type } });
      } catch {
        return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
      }
    },
  };
}

const DAILY_BODY = [
  "客人問 AI 的時候，你的店有沒有被提到，其實自己就能查。",
  "## 我自己怎麼做",
  "我同一句話問了 14 次，有 7/14 次提到店名。",
  "## 常見問題",
  "Q：要多久才看得到變化？\nA：我自己是上線第 4 天確認已收錄。",
  "Q：一定要有官網嗎？\nA：有一頁寫清楚的介紹就夠開始。",
  "Q：自己檢查要花多少時間？\nA：一天五分鐘。",
  "## 先從這裡開始",
  "想先知道你的網站在 AI 眼裡長什麼樣子，可以先到首頁做免費初檢。",
].join("\n\n");

function dailyItem(publishedAt) {
  return {
    id: "prm_dd11ee22ff334455",
    title: "客人問 ChatGPT 時，會不會推薦我的店",
    summary: DAILY_BODY,
    price_summary: "",
    image_url: null,
    threads_permalink: null,
    published_at: publishedAt,
    updated_at: publishedAt,
  };
}

function oldItem() {
  return {
    id: "prm_0a0b0c0d0e0f1111",
    title: "花錢做官網卻零詢問？補上這結構",
    summary: "第一段。\n\n第二段。",
    price_summary: "",
    published_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };
}

function installFetch(getList) {
  const original = globalThis.fetch;
  const calls = { indexnow: [] };
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    if (u.pathname === "/api/promotions") {
      const list = [...getList()].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
      return new Response(JSON.stringify({ count: list.length, promotions: list }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.hostname === "api.indexnow.org") {
      calls.indexnow.push(JSON.parse(String(init.body || "{}")));
      return new Response("", { status: 202 });
    }
    return new Response("{}", { status: 404 });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

async function get(env, pathname, headers = {}) {
  const waits = [];
  const resp = await geoWorker.fetch(new Request(`${ORIGIN}${pathname}`, { headers: { accept: "text/html", ...headers } }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return resp;
}

function jsonLdNodes(html) {
  const out = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const j = JSON.parse(m[1]);
    out.push(...(j["@graph"] || [j]));
  }
  return out;
}

const pathOf = (item) => `/articles/${encodeURIComponent(articleSlug(item))}/`;

test("GDS-1 每日文章頁：小標排成 h2、常見問題做成 FAQPage 結構化資料（3 問）", async () => {
  resetArticlesCache();
  const item = dailyItem(new Date().toISOString());
  const f = installFetch(() => [item, oldItem()]);
  try {
    const env = { ASSETS: makeAssets(), DB: createSqliteD1() };
    const resp = await get(env, pathOf(item));
    assert.equal(resp.status, 200);
    const html = await resp.text();
    assert.match(html, /<h2[^>]*>我自己怎麼做<\/h2>/);
    assert.match(html, /<h2[^>]*>常見問題<\/h2>/);
    assert.match(html, /<h3[^>]*>要多久才看得到變化？<\/h3>/);
    assert.doesNotMatch(html, /<p>## /, "## 不會原樣印出來");
    const faq = jsonLdNodes(html).find((n) => n["@type"] === "FAQPage");
    assert.ok(faq, "要有 FAQPage");
    assert.equal(faq.mainEntity.length, 3);
    assert.equal(faq.mainEntity[0]["@type"], "Question");
    assert.equal(faq.mainEntity[0].name, "要多久才看得到變化？");
    assert.equal(faq.mainEntity[0].acceptedAnswer.text, "我自己是上線第 4 天確認已收錄。");
    assert.equal(faq.mainEntity[2].acceptedAnswer.text, "一天五分鐘。", "文末收尾段不黏進最後一題答案");
    assert.ok(jsonLdNodes(html).some((n) => n["@type"] === "BlogPosting"), "原本的 BlogPosting 還在");
    const desc = html.match(/<meta name="description" content="([^"]*)">/)[1];
    assert.doesNotMatch(desc, /##/, "描述不帶 ## 記號");
    // 舊文章沒有常見問題 → 不放 FAQPage
    const old = await (await get(env, pathOf(oldItem()))).text();
    assert.ok(!jsonLdNodes(old).some((n) => n["@type"] === "FAQPage"));
  } finally {
    f.restore();
  }
});

test("GDS-2 新文章第一次出現就通知搜尋引擎（IndexNow），同一篇只通知一次；舊文章不通知；可以關", async () => {
  resetArticlesCache();
  const key = readdirSync(GEO_ROOT).find((n) => /^[0-9a-f]{32}\.txt$/.test(n)).slice(0, 32);
  let list = [oldItem()];
  const f = installFetch(() => list);
  try {
    const env = { ASSETS: makeAssets(), DB: createSqliteD1() };
    await get(env, "/articles/");
    assert.equal(f.calls.indexnow.length, 0, "11-01 的舊文第一次存檔不通知");
    const item = dailyItem(new Date().toISOString());
    list = [item, oldItem()];
    resetArticlesCache();
    await get(env, pathOf(item));
    assert.equal(f.calls.indexnow.length, 1, "新文章通知一次");
    const body = f.calls.indexnow[0];
    assert.equal(body.host, "anangeo.com");
    assert.equal(body.key, key);
    assert.equal(body.keyLocation, `https://anangeo.com/${key}.txt`);
    assert.ok(body.urlList.includes(`${ORIGIN}${pathOf(item)}`));
    assert.ok(body.urlList.includes(`${ORIGIN}/articles/`));
    resetArticlesCache();
    await get(env, "/sitemap.xml");
    assert.equal(f.calls.indexnow.length, 1, "已經存檔的不再通知");

    // 關掉
    resetArticlesCache();
    const f2 = { env: { ASSETS: makeAssets(), DB: createSqliteD1(), INDEXNOW_AUTO: "false" } };
    await get(f2.env, pathOf(item));
    assert.equal(f.calls.indexnow.length, 1, "INDEXNOW_AUTO=false 不通知");
  } finally {
    f.restore();
  }
});

test("GDS-3 撤下：relay 刪掉後，單篇 404、sitemap 拿掉", async () => {
  resetArticlesCache();
  const item = dailyItem(new Date().toISOString());
  let list = [item, oldItem()];
  const f = installFetch(() => list);
  try {
    const env = { ASSETS: makeAssets(), DB: createSqliteD1() };
    assert.equal((await get(env, pathOf(item))).status, 200);
    assert.match(await (await get(env, "/sitemap.xml")).text(), new RegExp(articleSlug(item).slice(-8)));
    list = [oldItem()];
    resetArticlesCache();
    assert.equal((await get(env, pathOf(item))).status, 404, "撤下後單篇 404");
    assert.doesNotMatch(await (await get(env, "/sitemap.xml")).text(), new RegExp(articleSlug(item).slice(-8)), "sitemap 拿掉");
  } finally {
    f.restore();
  }
});

test("GDS-4 內部端點 /api/internal/daily-topics：沒權杖 401、沒設定 503；只回改寫後題目與熱度（新→舊熱度高的先），不回網址", async () => {
  const db = createSqliteD1();
  db.raw.exec(
    "CREATE TABLE geo_radar_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, merge_key TEXT NOT NULL, cluster TEXT NOT NULL, industry TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, heat INTEGER NOT NULL DEFAULT 0, source_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', first_seen TEXT NOT NULL, last_seen TEXT NOT NULL)"
  );
  db.raw.exec("CREATE TABLE geo_radar_sources (id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL, url TEXT NOT NULL UNIQUE, site TEXT NOT NULL, heat INTEGER NOT NULL DEFAULT 1, posted_at TEXT, collected_at TEXT NOT NULL, via TEXT NOT NULL, keyword TEXT)");
  const now = new Date().toISOString();
  const ins = db.raw.prepare("INSERT INTO geo_radar_questions (merge_key, cluster, industry, title, summary, heat, source_count, status, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)");
  ins.run("a", "c", "餐飲", "官網做好了卻沒人來問", "剛做好官網兩個月", 12, "open", now, now);
  ins.run("b", "c", "美容", "Google 商家要怎麼設定", "地圖找不到", 40, "open", now, now);
  ins.run("c", "c", "餐飲", "已經處理過的", "x", 99, "done", now, now);
  ins.run("d", "c", "餐飲", "很舊的問題", "x", 80, "open", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
  db.raw.prepare("INSERT INTO geo_radar_sources (question_id, url, site, collected_at, via) VALUES (1, 'https://www.threads.net/@someone/post/1', 'threads', ?, 'manual')").run(now);

  const no = await get({ ASSETS: makeAssets(), DB: db }, "/api/internal/daily-topics", { authorization: "Bearer x" });
  assert.equal(no.status, 503, "沒設 DAILY_TOPICS_TOKEN 就不開");
  const env = { ASSETS: makeAssets(), DB: db, DAILY_TOPICS_TOKEN: "topics-secret" };
  assert.equal((await get(env, "/api/internal/daily-topics")).status, 401);
  assert.equal((await get(env, "/api/internal/daily-topics", { authorization: "Bearer wrong" })).status, 401);
  const ok = await get(env, "/api/internal/daily-topics", { authorization: "Bearer topics-secret" });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("x-robots-tag"), "noindex, nofollow");
  const data = await ok.json();
  assert.deepEqual(data.topics.map((t) => t.title), ["Google 商家要怎麼設定", "官網做好了卻沒人來問"], "只回 30 天內未處理的，熱度高的先");
  assert.deepEqual(Object.keys(data.topics[0]).sort(), ["heat", "id", "summary", "title"]);
  assert.doesNotMatch(JSON.stringify(data), /threads\.net|someone/, "不回來源網址、帳號");
});
