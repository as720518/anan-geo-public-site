/**
 * geo-radar-1：GEO 雲端後台「🔎 問題雷達」
 *
 * 守門：
 * - 去重：同一網址（去掉追蹤參數、www、m.、結尾斜線）只算一次；相似問題（同主題＋同行業）合併
 * - 改寫：存的是自己改寫的標題／摘要，不照抄來源長句（任何連續 10 字以上不可跟來源相同）
 * - 不存個人資料：不存帳號、Email、電話、原文；資料表沒有作者欄
 * - 草稿不自動發布：寫成解決文章只呼叫文章助手草稿 API；友善回覆只回草稿，不呼叫任何外部服務
 * - 無 API 權限時優雅降級：沒設權杖／Threads 403 → 回 search_available:false＋改用手動貼網址的提示，手動貼照常可用
 * - 每日搜尋次數控管：預設遠低於官方 2,200 次／24 小時；超過就停
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handleAdminApi } from "../functions/api/admin.js";
import {
  normalizeSourceUrl,
  rewriteQuestion,
  longestCommonRun,
  containsPersonalData,
  RADAR_DEFAULT_KEYWORDS,
  RADAR_DAILY_SEARCH_LIMIT,
  MAX_COPY_RUN,
} from "../functions/lib/geo-radar.js";
import geoWorker from "../worker.js";
import { initGeoRadar, buildArticleIdea } from "../admin/geo-radar.js";
import { initGeoWriter } from "../admin/geo-writer.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TEST_ADMIN_PW = "geo-admin-test-pass-radar";
const TEST_PARTNER_CODE = "geo-partner-test-code-radar";
const ORIGIN = "https://anangeo.com";
const W = (...cps) => String.fromCodePoint(...cps);
const BANNED = [W(0x512a, 0x60e0), W(0x6298, 0x6263), W(0x9650, 0x6642), W(0x4fdd, 0x8b49, 0x6392, 0x540d), W(0x4f0a, 0x795e), W(0x641e, 0x9322)];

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
        return { success: true, meta: { changes: Number(info?.changes ?? 0), last_row_id: Number(info?.lastInsertRowid ?? 0) } };
      },
    };
  }
  return {
    _db: db,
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

function makeEnv(extra = {}) {
  return { GEO_ADMIN_PASSWORD: TEST_ADMIN_PW, PARTNER_ACCESS_CODE: TEST_PARTNER_CODE, DB: createSqliteD1(), ...extra };
}

async function login(env, password, mode = "admin") {
  const resp = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, mode, ...(mode === "partner" ? { partner_name: "小夥伴" } : {}) }),
    }),
    env,
  });
  assert.equal(resp.status, 200);
  return (resp.headers.get("set-cookie") || "").split(";")[0];
}

async function call(env, method, path, { cookie, body } = {}) {
  const headers = new Headers({ Accept: "application/json" });
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const resp = await geoWorker.fetch(
    new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    env
  );
  let data = null;
  try {
    data = await resp.json();
  } catch {}
  return { status: resp.status, data };
}

/** 攔截 relay 呼叫（全域 fetch），記錄網址 */
function withRelayMock(handler) {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push(url);
    return handler(url, init);
  };
  return {
    calls,
    restore() {
      globalThis.fetch = orig;
    },
  };
}

const LONG_SOURCE =
  "我在台中開了一間小小的美甲工作室，去年花了三萬塊請人做官網，可是到現在每個月的詢問還是只有一兩個，" +
  "朋友說要做SEO才會有人看到，可是我完全不懂技術，也不知道SEO到底值不值得再花錢，有人可以給點建議嗎？" +
  "我的信箱是 nailshop.owner@example.com，電話 0912-345-678，IG @nail_owner_tc";

// ───────── 1. 去重 ─────────

test("去重：網址正規化（追蹤參數、#、www、m.、結尾斜線、threads.com）視為同一則", () => {
  const a = normalizeSourceUrl("https://www.dcard.tw/f/job/p/123456?utm_source=line&ref=abc#comment");
  const b = normalizeSourceUrl("https://m.dcard.tw/f/job/p/123456/");
  assert.ok(a && b);
  assert.equal(a.url, b.url);
  assert.equal(a.site, "dcard");
  const t1 = normalizeSourceUrl("https://www.threads.com/@someone/post/ABC123?xmt=1");
  const t2 = normalizeSourceUrl("https://threads.net/@someone/post/ABC123");
  assert.equal(t1.url, t2.url);
  assert.equal(t1.site, "threads");
  assert.equal(normalizeSourceUrl("https://www.ptt.cc/bbs/Marketing/M.1.A.html").site, "ptt");
  assert.equal(normalizeSourceUrl("https://www.mobile01.com/topicdetail.php?f=1&t=2").site, "mobile01");
  assert.equal(normalizeSourceUrl("javascript:alert(1)"), null);
  assert.equal(normalizeSourceUrl("不是網址"), null);
});

test("去重＋合併：同網址貼兩次只算一則；不同網址但相似問題合併成一題；不同主題分開", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const p1 = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.dcard.tw/f/job/p/111?utm_source=x", text: "我開咖啡店，Google 搜我的店名都搜不到，是哪裡沒做好？", heat: 5 },
  });
  assert.equal(p1.status, 200, JSON.stringify(p1.data));
  assert.equal(p1.data.duplicate, false);
  const p2 = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://m.dcard.tw/f/job/p/111/", text: "我開咖啡店，Google 搜我的店名都搜不到，是哪裡沒做好？", heat: 5 },
  });
  assert.equal(p2.status, 200);
  assert.equal(p2.data.duplicate, true, "同網址第二次要標成重複");
  const p3 = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.ptt.cc/bbs/Coffee/M.2.A.html", text: "咖啡廳老闆求救：在 Google 上找不到我們家，查店名也查不到", heat: 2 },
  });
  assert.equal(p3.data.merged, true, "相似問題要合併");
  assert.equal(p3.data.question.id, p1.data.question.id);
  const p4 = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.mobile01.com/topicdetail.php?f=9&t=9", text: "問 ChatGPT 推薦台中的牙醫診所，從來沒有出現我們診所，要怎麼辦", heat: 1 },
  });
  assert.notEqual(p4.data.question.id, p1.data.question.id, "不同主題要分開");

  const list = await call(env, "GET", "/api/admin/radar", { cookie });
  assert.equal(list.status, 200);
  assert.equal(list.data.questions.length, 2);
  const top = list.data.questions[0];
  assert.equal(top.id, p1.data.question.id, "熱度高的排前面");
  assert.equal(top.source_count, 2);
  assert.equal(top.sources.length, 2);
  assert.equal(top.heat, 6 + 3, "熱度＝各來源（1＋留言數）加總，重複的不重算");
});

// ───────── 2. 改寫不照抄 ─────────

test("改寫：規則版標題／摘要跟來源沒有任何連續 10 字以上相同，也不含個資", () => {
  const r = rewriteQuestion(LONG_SOURCE);
  assert.ok(r.title.length >= 8);
  assert.ok(r.summary.length >= 10);
  assert.equal(MAX_COPY_RUN, 10);
  assert.ok(longestCommonRun(r.title, LONG_SOURCE) < MAX_COPY_RUN, `標題抄太長：${r.title}`);
  assert.ok(longestCommonRun(r.summary, LONG_SOURCE) < MAX_COPY_RUN, `摘要抄太長：${r.summary}`);
  assert.equal(containsPersonalData(`${r.title}${r.summary}`), false);
  assert.equal(r.industry, "美容美髮");
  for (const t of BANNED) assert.ok(!`${r.title}${r.summary}`.includes(t));
});

test("改寫：AI 照抄來源長句或夾帶個資時不採用，退回規則版", async () => {
  const env = makeEnv({
    AI: {
      async run() {
        return { response: JSON.stringify({ title: "美甲工作室的官網問題", summary: "去年花了三萬塊請人做官網，可是到現在每個月的詢問還是只有一兩個" }) };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.dcard.tw/f/job/p/999", text: LONG_SOURCE },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.rewrite_source, "rule");
  assert.ok(longestCommonRun(res.data.question.summary, LONG_SOURCE) < MAX_COPY_RUN);

  const env2 = makeEnv({
    AI: {
      async run() {
        return { response: JSON.stringify({ title: "小店做 SEO 值得嗎？", summary: "美甲店主想知道詢問少時，SEO 是否值得投入，聯絡 nailshop.owner@example.com" }) };
      },
    },
  });
  const cookie2 = await login(env2, TEST_ADMIN_PW);
  const res2 = await call(env2, "POST", "/api/admin/radar/paste", { cookie: cookie2, body: { url: "https://www.dcard.tw/f/job/p/998", text: LONG_SOURCE } });
  assert.equal(res2.data.rewrite_source, "rule", "AI 夾帶個資也不用");

  const env3 = makeEnv({
    AI: {
      async run() {
        return { response: JSON.stringify({ title: "小店請人做官網後詢問仍少，SEO 值得投入嗎？", summary: "有美甲店主說官網做好一年，來問的人還是很少，想知道花錢做 SEO 划不划算。" }) };
      },
    },
  });
  const cookie3 = await login(env3, TEST_ADMIN_PW);
  const res3 = await call(env3, "POST", "/api/admin/radar/paste", { cookie: cookie3, body: { url: "https://www.dcard.tw/f/job/p/997", text: LONG_SOURCE } });
  assert.equal(res3.data.rewrite_source, "ai", "好好改寫的 AI 版可以用");
});

// ───────── 3. 不存個資 ─────────

test("不存個資：資料庫只有改寫摘要、網址、熱度、日期；沒有帳號、Email、電話、原文", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.dcard.tw/f/job/p/555", text: LONG_SOURCE, heat: 3 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const db = env.DB._db;
  const dump = JSON.stringify([
    db.prepare("SELECT * FROM geo_radar_questions").all(),
    db.prepare("SELECT * FROM geo_radar_sources").all(),
  ]);
  for (const bad of ["nailshop.owner", "0912", "nail_owner_tc", "三萬塊請人做官網"]) {
    assert.ok(!dump.includes(bad), `資料庫不可存：${bad}`);
  }
  const cols = db.prepare("PRAGMA table_info(geo_radar_sources)").all().map((c) => c.name);
  for (const c of ["author", "username", "user_id", "raw_text", "text"]) assert.ok(!cols.includes(c), `不可有欄位 ${c}`);
  const qcols = db.prepare("PRAGMA table_info(geo_radar_questions)").all().map((c) => c.name);
  for (const c of ["author", "username", "raw_text"]) assert.ok(!qcols.includes(c));
});

test("手動貼：只給網址不給提問內容 → 400（我們不會去抓那個網站）；網址格式錯 → 400", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const orig = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (u) => {
    fetched.push(String(u));
    return new Response("{}");
  };
  try {
    const a = await call(env, "POST", "/api/admin/radar/paste", { cookie, body: { url: "https://www.dcard.tw/f/job/p/1" } });
    assert.equal(a.status, 400);
    assert.match(a.data.error, /貼上/);
    const b = await call(env, "POST", "/api/admin/radar/paste", { cookie, body: { url: "ftp://x", text: "官網沒人看怎麼辦" } });
    assert.equal(b.status, 400);
    const c = await call(env, "POST", "/api/admin/radar/paste", { cookie, body: { url: "https://www.dcard.tw/f/job/p/2", text: "官網沒人看怎麼辦，做了半年都沒流量" } });
    assert.equal(c.status, 200);
    assert.equal(fetched.length, 0, "手動貼網址不可去抓來源網站");
  } finally {
    globalThis.fetch = orig;
  }
});

// ───────── 4. 草稿不自動發布 ─────────

test("友善回覆：只回草稿（published:false、auto_post:false），不放連結、不推銷、零禁詞，也不呼叫任何外部服務", async () => {
  const env = makeEnv({ RELAY_ADMIN_TOKEN: "relay-test-token" });
  const cookie = await login(env, TEST_ADMIN_PW);
  const p = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.dcard.tw/f/job/p/321", text: "Google 商家的評論很少，地圖上都排很後面，要怎麼經營？" },
  });
  const mock = withRelayMock(() => new Response("{}"));
  try {
    const r = await call(env, "POST", "/api/admin/radar/reply", { cookie, body: { question_id: p.data.question.id } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.published, false);
    assert.equal(r.data.auto_post, false);
    assert.ok(r.data.reply.length >= 30);
    assert.ok(!/https?:|www\.|私訊|加賴|line|報價|價格|找我|聯絡我/i.test(r.data.reply), r.data.reply);
    for (const t of BANNED) assert.ok(!r.data.reply.includes(t));
    assert.equal(mock.calls.length, 0, "擬回覆不可呼叫 relay／Threads");
  } finally {
    mock.restore();
  }
});

test("友善回覆：AI 建議送東西換評論或只要好評（違反 Google 評論政策）→ 不用，退回模板", async () => {
  const env = makeEnv({
    AI: {
      async run() {
        return { response: JSON.stringify({ reply: "開店辛苦了！今天就能做兩件事：結帳時請熟客幫忙留個好評，再準備貼紙或額外小菜當作評價的小回饋，口碑會慢慢累積，加油！" }) };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const p = await call(env, "POST", "/api/admin/radar/paste", {
    cookie,
    body: { url: "https://www.dcard.tw/f/food/p/777", text: "早午餐店的 Google 商家評論很少，地圖上排很後面，大家怎麼經營評論？" },
  });
  const r = await call(env, "POST", "/api/admin/radar/reply", { cookie, body: { question_id: p.data.question.id } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.source, "template");
  assert.ok(!/好評|小菜|回饋/.test(r.data.reply), r.data.reply);
});

test("台灣用語：AI 回覆或改寫混入簡體字 → 不用，退回模板／規則版；模板與規則版本身零簡體", async () => {
  const env = makeEnv({
    AI: {
      async run(model, input) {
        const sys = input.messages[0].content;
        if (sys.includes("友善留言")) return { response: JSON.stringify({ reply: "理解評價少讓搜尋曝光受限。建議在顧客结账時口頭感謝，歡迎分享真實用餐感想，保持自然邀请，加油！" }) };
        return { response: JSON.stringify({ title: "店家网络曝光不足該怎麼辦？", summary: "有位老闆想知道为什么搜尋時找不到自己的店。" }) };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const p = await call(env, "POST", "/api/admin/radar/paste", { cookie, body: { url: "https://www.dcard.tw/f/food/p/778", text: "Google 商家評論很少，地圖排很後面怎麼辦" } });
  assert.equal(p.data.rewrite_source, "rule");
  const r = await call(env, "POST", "/api/admin/radar/reply", { cookie, body: { question_id: p.data.question.id } });
  assert.equal(r.data.source, "template");
  const { hasSimplifiedChars, buildReplyTemplate } = await import("../functions/lib/geo-radar.js");
  for (const c of ["ai_recommend", "google_business", "not_found", "seo_worth", "few_inquiries", "no_traffic", "other"]) {
    assert.equal(hasSimplifiedChars(buildReplyTemplate(c)), false, c);
  }
  assert.equal(hasSimplifiedChars(JSON.stringify(rewriteQuestion(LONG_SOURCE))), false);
});

test("前端：按「寫成解決文章」把問題帶進文章助手，只呼叫草稿 API，不呼叫發布 API、不送出表單", async () => {
  const ids = [
    "geo-radar", "gr-list", "gr-status", "gr-usage", "gr-search-btn", "gr-paste-url", "gr-paste-text", "gr-paste-heat", "gr-paste-btn",
    "gr-keywords", "gr-kw-input", "gr-kw-add", "gr-reply-box", "gr-reply-text", "gr-reply-copy",
    "geo-writer", "gw-topics-btn", "gw-topics", "gw-idea", "gw-write-btn", "gw-status", "gw-usage",
    "post-create-form", "post-title", "post-summary", "post-price", "post-publish-threads", "post-threads-bytes",
  ];
  let submitted = 0;
  const map = Object.fromEntries(ids.map((id) => [id, fakeEl(id)]));
  map["post-create-form"].requestSubmit = () => (submitted += 1);
  map["post-create-form"].submit = () => (submitted += 1);
  const doc = { getElementById: (id) => map[id] || null, querySelectorAll: () => [], createElement: () => fakeEl("x") };
  const fetched = [];
  const bodies = [];
  const fetchFn = async (url, opts = {}) => {
    fetched.push(`${opts.method || "GET"} ${url}`);
    if (opts.body) bodies.push(JSON.parse(opts.body));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        source: "ai",
        published: false,
        draft: { title: "Google 搜不到你的店？先看這三件事", summary: "段一\n\n段二", tags: ["GEO 小常識"] },
        blocked_terms: [],
        usage: { used: 1, limit: 50 },
        threads_ok: true,
      }),
    };
  };
  initGeoWriter({ doc, fetchFn });
  const radar = initGeoRadar({ doc, fetchFn, autoload: false });
  const q = { id: 7, title: "為什麼在 Google 搜自己的店名，卻找不到我？", summary: "咖啡廳經營者想知道為什麼搜尋時找不到自己的店。", industry: "咖啡廳" };
  await radar.writeArticle(q);
  assert.deepEqual(fetched, ["POST /api/admin/writer/draft"]);
  assert.ok(map["gw-idea"].value.includes(q.title), "問題要帶進文章助手");
  assert.equal(map["post-title"].value, "Google 搜不到你的店？先看這三件事");
  assert.equal(submitted, 0, "不可自動發布");
  assert.ok(!fetched.some((f) => f.includes("/promotions")));
  assert.equal(bodies[0].topic_id, undefined, "雷達帶進來的不套用之前選的出題");
  const idea = buildArticleIdea(q);
  assert.ok(Array.from(idea).length <= 1000);
});

// ───────── 5. 無 API 權限時優雅降級 ─────────

test("降級：沒設 RELAY_ADMIN_TOKEN → 搜尋回 search_available:false＋改用手動貼網址；不打任何外部網址", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const mock = withRelayMock(() => new Response("{}"));
  try {
    const r = await call(env, "POST", "/api/admin/radar/search", { cookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ok, true);
    assert.equal(r.data.search_available, false);
    assert.equal(r.data.reason, "not_configured");
    assert.match(r.data.hint, /手動貼網址/);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("降級：Threads 回沒權限（relay NO_PERMISSION）→ 第一個關鍵字就停，回 no_permission，雷達頁照常顯示", async () => {
  const env = makeEnv({ RELAY_ADMIN_TOKEN: "relay-test-token" });
  const cookie = await login(env, TEST_ADMIN_PW);
  const mock = withRelayMock((url) => {
    if (url.includes("/api/admin/threads/keyword-search")) {
      return Response.json({ ok: false, available: false, code: "NO_PERMISSION", error: "Application does not have permission" });
    }
    return new Response("not mocked", { status: 404 });
  });
  try {
    const r = await call(env, "POST", "/api/admin/radar/search", { cookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.search_available, false);
    assert.equal(r.data.reason, "no_permission");
    assert.match(r.data.hint, /手動貼網址/);
    assert.equal(mock.calls.filter((u) => u.includes("keyword-search")).length, 1, "沒權限就停，不逐個關鍵字重試");
    const page = await call(env, "GET", "/api/admin/radar", { cookie });
    assert.equal(page.status, 200);
    assert.equal(page.data.search_status.available, false);
    assert.equal(page.data.search_status.reason, "no_permission");
  } finally {
    mock.restore();
  }
});

test("降級：relay 連不上（丟錯）→ 不當掉，回 relay_error", async () => {
  const env = makeEnv({ RELAY_ADMIN_TOKEN: "relay-test-token" });
  const cookie = await login(env, TEST_ADMIN_PW);
  const mock = withRelayMock(() => {
    throw new Error("network down");
  });
  try {
    const r = await call(env, "POST", "/api/admin/radar/search", { cookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.search_available, false);
    assert.equal(r.data.reason, "relay_error");
  } finally {
    mock.restore();
  }
});

// ───────── 6. 搜尋成功＋每日限額 ─────────

test("搜尋成功：結果改寫後存起來（不存帳號／原文），同一則 permalink 去重；每日次數用完就停", async () => {
  const env = makeEnv({ RELAY_ADMIN_TOKEN: "relay-test-token", GEO_RADAR_DAILY_SEARCH_LIMIT: "2" });
  const cookie = await login(env, TEST_ADMIN_PW);
  const item = (id, text) => ({ id, text, permalink: `https://www.threads.com/@someone/post/${id}`, timestamp: new Date().toISOString(), has_replies: true });
  const mock = withRelayMock((url) => {
    if (url.includes("/api/admin/threads/keyword-search")) {
      return Response.json({
        ok: true,
        available: true,
        items: [
          item("P1", "有人知道官網沒人看怎麼辦嗎 我的民宿網站一個月才幾十人 @friend_a"),
          item("P1", "有人知道官網沒人看怎麼辦嗎 我的民宿網站一個月才幾十人 @friend_a"),
          item("P2", "請問 ChatGPT 推薦餐廳的時候是怎麼挑的？我的餐廳都沒被推薦"),
        ],
      });
    }
    return new Response("not mocked", { status: 404 });
  });
  try {
    const r = await call(env, "POST", "/api/admin/radar/search", { cookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.search_available, true);
    assert.equal(r.data.searched, 2, "限額 2 次，只搜 2 個關鍵字");
    assert.equal(r.data.limited, true);
    assert.equal(mock.calls.length, 2);
    const db = env.DB._db;
    const srcCount = db.prepare("SELECT COUNT(*) AS n FROM geo_radar_sources").get().n;
    assert.equal(srcCount, 2, "同一 permalink 只存一次（兩次搜尋都回 P1、P2）");
    const dump = JSON.stringify(db.prepare("SELECT * FROM geo_radar_sources").all()) + JSON.stringify(db.prepare("SELECT * FROM geo_radar_questions").all());
    assert.ok(!dump.includes("friend_a"));
    assert.ok(!dump.includes("一個月才幾十人"));

    const again = await call(env, "POST", "/api/admin/radar/search", { cookie, body: {} });
    assert.equal(again.data.searched, 0);
    assert.equal(again.data.limited, true);
    assert.equal(mock.calls.length, 2, "今天額度用完不再呼叫");
  } finally {
    mock.restore();
  }
});

test("限額：預設每日搜尋上限遠低於官方 2,200 次／24 小時；設太大也會被壓在 2,000 以內", async () => {
  assert.ok(RADAR_DAILY_SEARCH_LIMIT > 0 && RADAR_DAILY_SEARCH_LIMIT <= 100);
  const env = makeEnv({ GEO_RADAR_DAILY_SEARCH_LIMIT: "999999" });
  const cookie = await login(env, TEST_ADMIN_PW);
  const r = await call(env, "GET", "/api/admin/radar", { cookie });
  assert.ok(r.data.usage.limit <= 2000);
});

// ───────── 7. 關鍵字、權限、排程、接線 ─────────

test("關鍵字：預設有 6 個；可增刪；禁詞與太長的拒絕", async () => {
  for (const k of ["官網沒人看", "Google 搜不到我的店", "SEO 有用嗎", "ChatGPT 推薦店家", "Google 商家", "網站詢問很少"]) {
    assert.ok(RADAR_DEFAULT_KEYWORDS.includes(k), k);
  }
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  let r = await call(env, "GET", "/api/admin/radar", { cookie });
  assert.equal(r.data.keywords.length, 6);
  r = await call(env, "POST", "/api/admin/radar/keywords", { cookie, body: { action: "add", keyword: "AI 搜尋優化" } });
  assert.equal(r.status, 200);
  assert.ok(r.data.keywords.includes("AI 搜尋優化"));
  r = await call(env, "POST", "/api/admin/radar/keywords", { cookie, body: { action: "remove", keyword: "SEO 有用嗎" } });
  assert.ok(!r.data.keywords.includes("SEO 有用嗎"));
  r = await call(env, "POST", "/api/admin/radar/keywords", { cookie, body: { action: "add", keyword: BANNED[0] } });
  assert.equal(r.status, 400);
  r = await call(env, "POST", "/api/admin/radar/keywords", { cookie, body: { action: "add", keyword: "字".repeat(31) } });
  assert.equal(r.status, 400);
  r = await call(env, "GET", "/api/admin/radar", { cookie });
  assert.equal(r.data.keywords.length, 6, "刪掉的不會被自動加回");
});

test("權限：未登入 401、合夥人 403", async () => {
  const env = makeEnv();
  const r1 = await call(env, "GET", "/api/admin/radar");
  assert.equal(r1.status, 401);
  const pc = await login(env, TEST_PARTNER_CODE, "partner");
  const r2 = await call(env, "GET", "/api/admin/radar", { cookie: pc });
  assert.equal(r2.status, 403);
});

test("本週清單：超過 7 天沒新來源的題目不列；可標已處理後從本週清單消失", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const p = await call(env, "POST", "/api/admin/radar/paste", { cookie, body: { url: "https://www.dcard.tw/f/job/p/42", text: "網站詢問很少，表單都沒人填" } });
  const old = await call(env, "POST", "/api/admin/radar/paste", { cookie, body: { url: "https://www.dcard.tw/f/job/p/43", text: "官網沒人看，流量很低" } });
  env.DB._db.prepare("UPDATE geo_radar_questions SET last_seen = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(old.data.question.id);
  let r = await call(env, "GET", "/api/admin/radar", { cookie });
  assert.deepEqual(r.data.questions.map((q) => q.id), [p.data.question.id]);
  const s = await call(env, "POST", "/api/admin/radar/status", { cookie, body: { question_id: p.data.question.id, status: "done" } });
  assert.equal(s.status, 200);
  r = await call(env, "GET", "/api/admin/radar", { cookie });
  assert.equal(r.data.questions.length, 0);
});

test("排程：worker 有 scheduled()，沒設權杖時安靜降級不丟錯；wrangler 有每日 cron", async () => {
  assert.equal(typeof geoWorker.scheduled, "function");
  const env = makeEnv();
  await geoWorker.scheduled({ scheduledTime: Date.now() }, env, { waitUntil() {} });
  const wr = readFileSync(`${GEO_ROOT}wrangler.jsonc`, "utf8");
  assert.ok(/"triggers"\s*:\s*\{\s*"crons"\s*:\s*\[\s*"[^"]+"/.test(wr), "要有 cron");
});

test("接線：官網貼文分頁在文章助手上方有「🔎 問題雷達」，載入 geo-radar.js，寫明不會自動留言、不爬違反條款的網站", () => {
  const html = readFileSync(`${GEO_ROOT}admin/index.html`, "utf8");
  const grIdx = html.indexOf('id="geo-radar"');
  const gwIdx = html.indexOf('id="geo-writer"');
  const postsIdx = html.indexOf('data-tab-panel="posts"');
  assert.ok(postsIdx > 0 && grIdx > postsIdx && grIdx < gwIdx, "問題雷達要在官網貼文分頁、文章助手上方");
  assert.ok(html.includes("🔎 問題雷達"));
  assert.ok(html.includes("不會自動"));
  assert.ok(/<script type="module" src="\/admin\/geo-radar\.js/.test(html));
  for (const t of BANNED) assert.ok(!html.slice(grIdx, gwIdx).includes(t));
});

function fakeEl(id, extra = {}) {
  const listeners = {};
  return {
    id,
    value: "",
    checked: false,
    hidden: true,
    disabled: false,
    textContent: "",
    innerHTML: "",
    dataset: {},
    events: [],
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    dispatchEvent(evt) {
      this.events.push(evt.type);
      for (const fn of listeners[evt.type] || []) fn(evt);
      return true;
    },
    async fire(type, target) {
      for (const fn of listeners[type] || []) await fn({ type, target: target || this, preventDefault() {} });
    },
    async click() {
      await this.fire("click");
    },
    scrollIntoView() {},
    focus() {},
    select() {},
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    ...extra,
  };
}
