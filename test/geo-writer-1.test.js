/**
 * geo-writer-1：GEO 雲端後台「官網貼文」分頁的「✨ 文章助手」
 *
 * 守門：
 * - 幫我出題：依五行輪替＋GEO 行業從心法庫出 3 題（題目＋提詞）
 * - 講一句話幫我寫：Workers AI 產出標題／分段摘要／標籤；AI 失敗或逾時退回模板
 * - 禁詞（優惠、折扣、限時、保證排名、外部老師名、微商黑話）一律擋下
 * - 只有站長能用（未登入 401、合夥人 403）；每日次數上限；記錄用量
 * - 前端：草稿只填進表單，不自動發布；勾 Threads 時摘要 ≤470 位元組提示
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handleAdminApi } from "../functions/api/admin.js";
import {
  pickWriterTopics,
  findWriterForbiddenTerms,
  stripWriterForbiddenTerms,
  buildTemplateDraft,
  generateWriterDraft,
  WRITER_ELEMENT_CYCLE,
} from "../functions/lib/geo-writer.js";
import { GEO_WRITER_TOPICS } from "../functions/lib/geo-writer-topics.js";
import geoWorker from "../worker.js";
import { fillPostForm, threadsHint, initGeoWriter } from "../admin/geo-writer.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TEST_ADMIN_PW = "geo-admin-test-pass-writer";
const TEST_PARTNER_CODE = "geo-partner-test-code-writer";
const ORIGIN = "https://anangeo.com";
const DAY_MS = 86400000;
// 用碼位組字，避免禁詞字面出現在原始碼
const W = (...cps) => String.fromCodePoint(...cps);
const BANNED = {
  youhui: W(0x512a, 0x60e0), // 優惠
  zhekou: W(0x6298, 0x6263), // 折扣
  xianshi: W(0x9650, 0x6642), // 限時
  baozheng: W(0x4fdd, 0x8b49, 0x6392, 0x540d), // 保證排名
  teacher: W(0x4f0a, 0x795e), // 外部老師名
  slang: W(0x641e, 0x9322), // 微商黑話
};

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
  return {
    GEO_ADMIN_PASSWORD: TEST_ADMIN_PW,
    PARTNER_ACCESS_CODE: TEST_PARTNER_CODE,
    DB: createSqliteD1(),
    ...extra,
  };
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

function assertNoBanned(text, label) {
  for (const [k, term] of Object.entries(BANNED)) {
    assert.ok(!String(text).includes(term), `${label} 不可含禁詞 ${k}`);
  }
}

// ───────── 1. 出題 ─────────

test("出題：一次 3 題，全是 GEO 題，三個不同五行，且今天的五行排第一", () => {
  const now = Date.UTC(2026, 10, 28, 4, 0, 0);
  const topics = pickWriterTopics({ now });
  assert.equal(topics.length, 3);
  const geoIds = new Set(GEO_WRITER_TOPICS.map((t) => t.id));
  for (const t of topics) {
    assert.ok(geoIds.has(t.id), `${t.id} 應為 GEO 題`);
    assert.ok(t.title && t.title.length > 4);
    assert.ok(Array.isArray(t.prompts) && t.prompts.length >= 3, "要附提詞");
    assert.ok(t.closing);
  }
  assert.equal(new Set(topics.map((t) => t.element)).size, 3, "三題要三個不同五行");
});

test("出題：五行逐日輪替（5 天一輪，每天的第一題換一個五行），換一批會換題", () => {
  const base = Date.UTC(2026, 10, 28, 4, 0, 0);
  const firsts = [];
  for (let i = 0; i < 5; i += 1) firsts.push(pickWriterTopics({ now: base + i * DAY_MS })[0].element);
  assert.equal(new Set(firsts).size, 5, `5 天應輪過金木水火土：${firsts.join("")}`);
  assert.deepEqual([...WRITER_ELEMENT_CYCLE].sort(), ["土", "木", "水", "火", "金"].sort());
  const a = pickWriterTopics({ now: base }).map((t) => t.id).join(",");
  const b = pickWriterTopics({ now: base, offset: 1 }).map((t) => t.id).join(",");
  assert.notEqual(a, b, "換一批要不一樣");
});

test("出題 API：站長 GET /api/admin/writer/topics 回 3 題", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "GET", "/api/admin/writer/topics", { cookie });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.ok, true);
  assert.equal(res.data.topics.length, 3);
  assert.ok(res.data.topics[0].prompts.length >= 3);
  assert.ok(res.data.today_element);
});

// ───────── 2. 寫貼文：AI 成功／失敗退回模板 ─────────

test("寫貼文：AI 成功時回 AI 版標題、分段摘要、標籤（不發布）", async () => {
  const calls = [];
  const env = makeEnv({
    AI: {
      async run(model, input) {
        calls.push({ model, input });
        return {
          response: JSON.stringify({
            title: "老闆問我：為什麼 AI 搜不到我的店",
            summary: "今天有位診所老闆跟我說，他在 AI 問附近推薦，結果完全沒有他。\n\n其實多半不是做得不好，是網站上的資訊 AI 讀不懂。\n\n有空可以先自己問問看，有疑問再留言給我。",
            tags: ["GEO 小常識", "實戰筆記"],
          }),
        };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/writer/draft", {
    cookie,
    body: { idea: "今天有診所老闆說 AI 問附近推薦都沒有他" },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.source, "ai");
  assert.ok(res.data.draft.title.includes("AI 搜不到"));
  assert.ok(res.data.draft.summary.includes("\n\n"), "摘要要分段");
  assert.ok(res.data.draft.tags.length >= 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "@cf/qwen/qwen3.8-27b");
  assert.equal(calls[0].input.chat_template_kwargs?.enable_thinking, false);
  assert.equal(res.data.published, false, "絕不自動發布");
});

test("寫貼文：AI 丟錯時退回簡單模板，照樣有標題／分段摘要／標籤", async () => {
  const env = makeEnv({
    AI: {
      async run() {
        throw new Error("boom");
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/writer/draft", {
    cookie,
    body: { idea: "很多老闆以為網站做好就會被 AI 推薦。其實 AI 要讀得懂你在做什麼才行。" },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.source, "template");
  assert.ok(res.data.draft.title.length > 0);
  assert.ok(res.data.draft.summary.includes("網站做好"));
  assert.ok(res.data.draft.summary.includes("\n\n"));
  assert.ok(res.data.draft.tags.length >= 1);
});

test("寫貼文：AI 逾時也退回模板（不卡住）", async () => {
  const env = makeEnv({
    GEO_WRITER_AI_TIMEOUT_MS: "60",
    AI: { run: () => new Promise(() => {}) },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const t0 = Date.now();
  const res = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "今天整理客戶問答" } });
  assert.equal(res.status, 200);
  assert.equal(res.data.source, "template");
  assert.ok(Date.now() - t0 < 3000);
});

test("寫貼文：沒有 AI 綁定也能用模板；帶題目時用題目當標題並接上收尾句", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const topic = GEO_WRITER_TOPICS[0];
  const res = await call(env, "POST", "/api/admin/writer/draft", {
    cookie,
    body: { idea: topic.prompts.join(""), topic_id: topic.id },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.source, "template");
  assert.equal(res.data.draft.title, topic.title);
  assert.ok(res.data.draft.summary.includes(topic.closing));
});

test("寫貼文：空白想法回 400", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "   " } });
  assert.equal(res.status, 400);
});

// ───────── 3. 禁詞 ─────────

test("禁詞：偵測優惠／折扣／限時／保證排名／外部老師名／微商黑話", () => {
  for (const term of Object.values(BANNED)) {
    assert.ok(findWriterForbiddenTerms(`這次${term}喔`).includes(term), term);
  }
  assert.deepEqual(findWriterForbiddenTerms("讓 AI 讀得懂你的網站"), [], "GEO 本業可以講 AI");
});

test("禁詞：AI 吐出禁詞時擋下改用模板，回應全文零禁詞並列出被擋的字", async () => {
  const env = makeEnv({
    AI: {
      async run() {
        return {
          response: JSON.stringify({
            title: `${BANNED.xianshi}${BANNED.youhui}！${BANNED.baozheng}`,
            summary: `跟著${BANNED.teacher}學${BANNED.slang}，現在${BANNED.zhekou}。\n\n快來。`,
            tags: [BANNED.youhui],
          }),
        };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/writer/draft", {
    cookie,
    body: { idea: "想分享 GEO 健檢怎麼看" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.source, "template");
  assertNoBanned(JSON.stringify(res.data.draft), "草稿");
  assert.ok(res.data.blocked_terms.length >= 3);
});

test("禁詞：阿男自己的想法裡有禁詞，草稿也會拿掉並提示", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/writer/draft", {
    cookie,
    body: { idea: `這個月健檢${BANNED.zhekou}，${BANNED.baozheng}。歡迎來問。` },
  });
  assert.equal(res.status, 200);
  assertNoBanned(JSON.stringify(res.data.draft), "草稿");
  assert.ok(res.data.blocked_terms.includes(BANNED.zhekou));
});

test("禁詞：模板本身與 GEO 題庫零禁詞", () => {
  assertNoBanned(JSON.stringify(GEO_WRITER_TOPICS), "題庫");
  const d = buildTemplateDraft({ idea: "測試一句話" });
  assertNoBanned(JSON.stringify(d), "模板");
});

// ───────── 4. 權限、次數上限、用量 ─────────

test("非站長：未登入 401、合夥人 403（出題與寫貼文都擋）", async () => {
  const env = makeEnv({ AI: { run: async () => ({ response: "{}" }) } });
  const t = await call(env, "GET", "/api/admin/writer/topics");
  assert.equal(t.status, 401);
  const d = await call(env, "POST", "/api/admin/writer/draft", { body: { idea: "hi" } });
  assert.equal(d.status, 401);
  const partner = await login(env, TEST_PARTNER_CODE, "partner");
  const p1 = await call(env, "GET", "/api/admin/writer/topics", { cookie: partner });
  assert.equal(p1.status, 403);
  const p2 = await call(env, "POST", "/api/admin/writer/draft", { cookie: partner, body: { idea: "hi" } });
  assert.equal(p2.status, 403);
});

test("每日上限：超過次數回 429，用量寫進資料庫", async () => {
  const env = makeEnv({ GEO_WRITER_DAILY_LIMIT: "2" });
  const cookie = await login(env, TEST_ADMIN_PW);
  const r1 = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "第一則" } });
  const r2 = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "第二則" } });
  const r3 = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "第三則" } });
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r2.data.usage.used, 2);
  assert.equal(r2.data.usage.limit, 2);
  assert.equal(r3.status, 429);
  assert.equal(r3.data.code, "DAILY_LIMIT");
  const rows = env.DB._db.prepare("SELECT kind, source FROM geo_writer_log ORDER BY id").all();
  assert.equal(rows.filter((r) => r.kind === "draft").length, 2);
  const usage = await call(env, "GET", "/api/admin/writer/topics", { cookie });
  assert.equal(usage.data.usage.used, 2, "出題不算次數，但會回報今天用量");
});

test("預設每日上限是 50 次", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const r = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "一句話" } });
  assert.equal(r.data.usage.limit, 50);
});

test("Threads：回應附摘要位元組數與是否 ≤470", async () => {
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const r = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "短短一句" } });
  assert.equal(typeof r.data.summary_bytes, "number");
  assert.equal(r.data.threads_ok, r.data.summary_bytes <= 470);
});

// ───────── 5. 前端：填入表單、不自動發布、Threads 提示 ─────────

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
    scrollIntoView() {},
    focus() {},
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    getAttribute() {
      return null;
    },
    ...extra,
  };
}

test("前端 fillPostForm：填入標題／摘要／標籤並觸發預覽，不送出表單", () => {
  let submitted = 0;
  const els = {
    form: fakeEl("post-create-form", {
      submit() {
        submitted += 1;
      },
      requestSubmit() {
        submitted += 1;
      },
    }),
    title: fakeEl("post-title"),
    summary: fakeEl("post-summary"),
    price: fakeEl("post-price"),
  };
  fillPostForm(els, { title: "標題A", summary: "第一段\n\n第二段", tags: ["GEO 小常識", "實戰筆記"] });
  assert.equal(els.title.value, "標題A");
  assert.equal(els.summary.value, "第一段\n\n第二段");
  assert.equal(els.price.value, "GEO 小常識・實戰筆記");
  assert.ok(els.summary.events.includes("input"), "要觸發 input 讓預覽更新");
  assert.equal(submitted, 0);

  els.price.value = "NT$3,800 起";
  fillPostForm(els, { title: "B", summary: "C", tags: ["X"] });
  assert.equal(els.price.value, "NT$3,800 起", "已填的價格不覆蓋");
});

test("前端：按「幫我寫成貼文」只呼叫草稿 API，填進表單，不呼叫發布 API", async () => {
  const ids = [
    "geo-writer",
    "gw-topics-btn",
    "gw-topics",
    "gw-idea",
    "gw-write-btn",
    "gw-status",
    "gw-usage",
    "post-create-form",
    "post-title",
    "post-summary",
    "post-price",
    "post-publish-threads",
    "post-threads-bytes",
  ];
  let submitted = 0;
  const map = Object.fromEntries(ids.map((id) => [id, fakeEl(id)]));
  map["post-create-form"].requestSubmit = () => (submitted += 1);
  map["post-create-form"].submit = () => (submitted += 1);
  const doc = { getElementById: (id) => map[id] || null, createElement: () => fakeEl("x") };
  const fetched = [];
  const fetchFn = async (url, opts = {}) => {
    fetched.push({ url, method: opts.method || "GET" });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        source: "ai",
        published: false,
        draft: { title: "草稿標題", summary: "段一\n\n段二", tags: ["實戰筆記"] },
        blocked_terms: [],
        usage: { used: 1, limit: 50 },
        summary_bytes: 18,
        threads_ok: true,
      }),
    };
  };
  initGeoWriter({ doc, fetchFn });
  map["gw-idea"].value = "今天幫診所查 AI 搜尋";
  await map["gw-write-btn"].fire("click");
  assert.deepEqual(
    fetched.map((f) => `${f.method} ${f.url}`),
    ["POST /api/admin/writer/draft"]
  );
  assert.equal(map["post-title"].value, "草稿標題");
  assert.equal(map["post-summary"].value, "段一\n\n段二");
  assert.equal(submitted, 0, "不可自動發布");
  assert.ok(!fetched.some((f) => f.url.includes("/promotions")));
});

test("前端 threadsHint：沒勾不提示；勾了且超過 470 位元組要警告", () => {
  assert.equal(threadsHint("短", false).show, false);
  const ok = threadsHint("短短的", true);
  assert.equal(ok.show, true);
  assert.equal(ok.ok, true);
  const long = threadsHint("字".repeat(200), true); // 600 bytes
  assert.equal(long.show, true);
  assert.equal(long.ok, false);
  assert.equal(long.bytes, 600);
  assert.match(long.text, /470/);
});

// ───────── 6. 接線 ─────────

test("接線：後台頁在發布表單上方有「✨ 文章助手」並載入 geo-writer.js；wrangler 有 AI 綁定", () => {
  const html = readFileSync(`${GEO_ROOT}admin/index.html`, "utf8");
  const gwIdx = html.indexOf('id="geo-writer"');
  const formIdx = html.indexOf('id="post-create-form"');
  assert.ok(gwIdx > 0 && gwIdx < formIdx, "文章助手要在表單上方");
  assert.ok(html.includes("✨ 文章助手"));
  assert.ok(html.includes("幫我出題"));
  assert.ok(html.includes("幫我寫成貼文"));
  assert.ok(html.includes('id="post-threads-bytes"'));
  assert.ok(/<script type="module" src="\/admin\/geo-writer\.js/.test(html));
  const wr = readFileSync(`${GEO_ROOT}wrangler.jsonc`, "utf8");
  assert.ok(/"ai"\s*:\s*\{\s*"binding"\s*:\s*"AI"/.test(wr));
  assertNoBanned(html.slice(gwIdx, formIdx), "文章助手區");
});

// ───────── 7. geo-writer-fix-1：判定書擋件與邊界回歸測試 ─────────

// 記憶清單＋copy_engine 對齊之全部外部老師／平台名與簡繁變體（皆採碼位，原始碼不留字面）
const ALL_EXTERNAL_TEACHER_TERMS = [
  ["t01", W(0x4f0a, 0x795e)],
  ["t02", W(0x5fae, 0x9818)],
  ["t03", W(0x5fae, 0x9886)],
  ["t04", W(0x5fae, 0x9818, 0x6642, 0x4ee3)],
  ["t05", W(0x5fae, 0x9886, 0x65f6, 0x4ee3)],
  ["t06", W(0x8303, 0x5152)],
  ["t07", W(0x8303, 0x513f)],
  ["t08", W(0x7bc4, 0x5152)],
  ["t09", W(0x7bc4, 0x513f)],
  ["t10", W(0x76e7, 0x5a01)],
  ["t11", W(0x5362, 0x5a01)],
  ["t12", W(0x7345, 0x5b50)],
  ["t13", W(0x72ee, 0x5b50)],
  ["t14", W(0x7345, 0x5b50, 0x8001, 0x5e2b)],
  ["t15", W(0x72ee, 0x5b50, 0x8001, 0x5e08)],
  ["t16", W(0x975c, 0x84ee)],
  ["t17", W(0x9759, 0x83b2)],
  ["t18", W(0x5fc3, 0x5546, 0x696d)],
  ["t19", W(0x5fc3, 0x5546, 0x4e1a)],
  ["t20", W(0x6d0b, 0x54e5)],
  ["t21", W(0x7834, 0x5c40)],
  ["t22", W(0x65cb, 0x5b50)],
];

const EXTRA_COMPLIANCE_TERMS = [
  ["c01", W(0x4eba, 0x5de5, 0x667a, 0x6167)],
  ["c02", W(0x4eba, 0x5de5, 0x667a, 0x80fd)],
];

const SAFE_COMPOUND_TERMS = [
  W(0x7345, 0x5b50, 0x6703),
  W(0x72ee, 0x5b50, 0x4f1a),
  W(0x7345, 0x5b50, 0x5ea7),
  W(0x72ee, 0x5b50, 0x5ea7),
];

test("geo-writer-fix-1 擋件 1：外部老師與平台名完整清單（含繁簡短詞與順手項）逐一偵測且完整剝除", () => {
  for (const [id, term] of [...ALL_EXTERNAL_TEACHER_TERMS, ...EXTRA_COMPLIANCE_TERMS]) {
    const sample = `今天學了${term}的心法`;
    const hits = findWriterForbiddenTerms(sample);
    assert.ok(hits.includes(term), `${id} 應被偵測`);
    const cleaned = stripWriterForbiddenTerms(sample);
    assert.equal(cleaned, "今天學了的心法", `${id} 剝除後不應殘留半截字詞`);
    assert.deepEqual(findWriterForbiddenTerms(cleaned), [], `${id} 剝除後應零命中`);
  }
  assert.deepEqual(findWriterForbiddenTerms(JSON.stringify(GEO_WRITER_TOPICS)), [], "GEO 題庫應零命中完整禁詞清單");
});

test("geo-writer-fix-1 擋件 1：AI 回傳繁簡短詞、簡體四字詞與順手項時一律擋下退回模板", async () => {
  const cases = [
    ["trad_short", W(0x7345, 0x5b50)],
    ["simp_short", W(0x72ee, 0x5b50)],
    ["simp_full", W(0x72ee, 0x5b50, 0x8001, 0x5e08)],
    ["trad_variant", W(0x7bc4, 0x5152)],
  ];
  for (const [label, term] of cases) {
    const res = await generateWriterDraft({
      idea: "今天幫在地店家檢查搜尋資料是否一致。",
      env: {
        AI: {
          async run() {
            return {
              response: JSON.stringify({
                title: `跟著${term}做內容`,
                summary: `用${term}的方法整理官網。\n\n歡迎留言聊聊。`,
                tags: [term, "實戰筆記"],
              }),
            };
          },
        },
      },
    });
    assert.equal(res.source, "template", `${label} 應退回模板而非放行 AI 草稿`);
    assert.equal(res.fallback_reason, "forbidden_terms", `${label} 退回原因應為 forbidden_terms`);
    assert.ok(res.blocked_terms.includes(term), `${label} 應列入 blocked_terms`);
    const dump = JSON.stringify(res.draft);
    assert.equal(dump.includes(term), false, `${label} 最終草稿不得殘留禁詞`);
    assert.deepEqual(findWriterForbiddenTerms(dump), [], `${label} 最終草稿應零命中`);
  }
});

test("geo-writer-fix-1 邊界：安全複合詞（獅子會／獅子座繁簡）不誤擋，但同句混雜禁詞仍擋下", () => {
  for (const safe of SAFE_COMPOUND_TERMS) {
    const sentence = `今天參加${safe}活動，遇到許多在地店家。`;
    assert.deepEqual(findWriterForbiddenTerms(sentence), [], `${safe} 不應被誤擋`);
    assert.equal(stripWriterForbiddenTerms(sentence), sentence, `${safe} 不應被誤刪`);
  }
  const mixed = `我在${SAFE_COMPOUND_TERMS[0]}聽到有人提${W(0x7345, 0x5b50, 0x8001, 0x5e2b)}的方法。`;
  const hits = findWriterForbiddenTerms(mixed);
  assert.ok(hits.includes(W(0x7345, 0x5b50, 0x8001, 0x5e2b)), "混雜句仍須抓出外部老師名");
  const stripped = stripWriterForbiddenTerms(mixed);
  assert.ok(stripped.includes(SAFE_COMPOUND_TERMS[0]), "剝除禁詞時應保留安全複合詞");
  assert.deepEqual(findWriterForbiddenTerms(stripped), [], "剝除後應零命中");
});

test("geo-writer-fix-1 邊界：格式變體（夾半形／全形空白、Tab、零寬字元、NFKC 相容字）一律擋下且保留中文標點", () => {
  const c1 = String.fromCodePoint(0x7345);
  const c2 = String.fromCodePoint(0x5b50);
  const tradShort = W(0x7345, 0x5b50);
  const variants = [
    `${c1} ${c2}`,
    `${c1}\u3000${c2}`,
    `${c1}\t${c2}`,
    `${c1}\u200b${c2}`,
    `${c1}\ufeff${c2}`,
    `${c1}\u00ad${c2}`,
  ];
  for (const v of variants) {
    const text = `別學${v}，把官網寫清楚最重要！`;
    const hits = findWriterForbiddenTerms(text);
    assert.ok(hits.includes(tradShort), `變體應被偵測`);
    const cleaned = stripWriterForbiddenTerms(text);
    assert.deepEqual(findWriterForbiddenTerms(cleaned), [], `變體剝除後應零命中`);
    assert.ok(cleaned.includes("，") && cleaned.includes("！"), "剝除過程不可破壞中文全形標點");
  }
  // NFKC 相容漢字（U+F933 與 U+76E7 等價）
  const compat = `${String.fromCodePoint(0xf933, 0x5a01)}`;
  assert.ok(findWriterForbiddenTerms(`別提${compat}`).includes(W(0x76e7, 0x5a01)), "NFKC 相容漢字變體應被偵測");
  assert.deepEqual(findWriterForbiddenTerms(stripWriterForbiddenTerms(`別提${compat}！`)), []);
});

test("geo-writer-fix-1 邊界：null／空值／缺欄位／非法型別／超長載荷／錯誤方法與全禁詞想法", async () => {
  assert.deepEqual(findWriterForbiddenTerms(null), []);
  assert.deepEqual(findWriterForbiddenTerms(undefined), []);
  assert.deepEqual(findWriterForbiddenTerms(""), []);
  assert.equal(stripWriterForbiddenTerms(null), "");
  assert.equal(stripWriterForbiddenTerms(undefined), "");

  // 整句只有禁詞時，模板不應重複兩段相同收尾句
  const onlyBanned = buildTemplateDraft({ idea: W(0x7345, 0x5b50) });
  const paras = onlyBanned.summary.split("\n\n");
  assert.ok(paras.length >= 2, "仍應維持至少兩段");
  assert.notEqual(paras[0], paras[1], "不可出現兩段一模一樣的收尾句");
  assert.deepEqual(findWriterForbiddenTerms(JSON.stringify(onlyBanned)), []);

  // AI 回傳 tags 含 null／物件／布林時，不得變成 "null" 或 "[object Obje"
  const cleanTagsRes = await generateWriterDraft({
    idea: "今天幫店家補上營業時間。",
    env: {
      AI: {
        async run() {
          return {
            response: JSON.stringify({
              title: "把營業時間寫清楚很重要",
              summary: "客人搜不到營業時間就很容易直接離開。\n\n把店休與時段寫清楚最踏實。",
              tags: [null, { bad: 1 }, true, "", "#實戰筆記"],
            }),
          };
        },
      },
    },
  });
  assert.equal(cleanTagsRes.source, "ai");
  assert.deepEqual(cleanTagsRes.draft.tags, ["實戰筆記"]);

  // HTTP 邊界：缺欄位、非法 JSON、超長 payload、不支援方法
  const env = makeEnv();
  const cookie = await login(env, TEST_ADMIN_PW);
  const badMethod1 = await call(env, "POST", "/api/admin/writer/topics", { cookie, body: {} });
  assert.equal(badMethod1.status, 405);
  const badMethod2 = await call(env, "GET", "/api/admin/writer/draft", { cookie });
  assert.equal(badMethod2.status, 405);
  const nullBody = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: null });
  assert.equal(nullBody.status, 400);
  const missingIdea = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: {} });
  assert.equal(missingIdea.status, 400);
  assert.equal(missingIdea.data.code, "MISSING_IDEA");
  const rawTooBig = await geoWorker.fetch(
    new Request(`${ORIGIN}/api/admin/writer/draft`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ idea: "長".repeat(7000) }),
    }),
    env
  );
  assert.equal(rawTooBig.status, 413);
});

test("geo-writer-fix-1 邊界：AI 逾時、中斷與畸形回傳皆安全退回模板", async () => {
  const badOutputs = [
    () => null,
    () => "",
    () => "not json at all",
    () => ({ choices: [] }),
    () => ({ title: 123, summary: null }),
    () => Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
  ];
  for (const fn of badOutputs) {
    const res = await generateWriterDraft({
      idea: "今天跟老闆對了官網常見問題。",
      env: { AI: { run: async () => fn() } },
    });
    assert.equal(res.source, "template");
    assert.ok(res.draft.title.length > 0);
    assert.ok(res.draft.summary.includes("\n\n"));
  }
});

test("geo-writer-fix-1 邊界：D1 寫入失敗時不可繞過每日上限（回 503 且不呼叫 AI）；僅 log 寫失敗不丟棄草稿", async () => {
  let aiCalls = 0;
  const brokenDb = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          throw new Error("D1 read error");
        },
        async run() {
          throw new Error("D1 write error");
        },
      };
    },
  };
  const env = makeEnv({
    DB: brokenDb,
    GEO_WRITER_DAILY_LIMIT: "2",
    AI: {
      async run() {
        aiCalls += 1;
        return {
          response: JSON.stringify({ title: "測試標題", summary: "段一\n\n段二", tags: ["實戰筆記"] }),
        };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const res = await call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: "測試 D1 故障" } });
  assert.equal(res.status, 503);
  assert.equal(res.data.code, "USAGE_STORE_ERROR");
  assert.equal(aiCalls, 0, "D1 用量寫入失敗時不可放行 AI 呼叫");

  // 僅 geo_writer_log 寫入失敗時，名額已扣、草稿仍正常回傳 200
  const baseDb = createSqliteD1();
  const logFailDb = {
    prepare(sql) {
      const stmt = baseDb.prepare(sql);
      if (sql.includes("INSERT INTO geo_writer_log")) {
        return {
          bind() {
            return this;
          },
          async run() {
            throw new Error("log insert failed");
          },
        };
      }
      return stmt;
    },
  };
  const envLogFail = makeEnv({ DB: logFailDb, GEO_WRITER_DAILY_LIMIT: "2" });
  const cookie2 = await login(envLogFail, TEST_ADMIN_PW);
  const rOk = await call(envLogFail, "POST", "/api/admin/writer/draft", { cookie: cookie2, body: { idea: "測試記錄表故障" } });
  assert.equal(rOk.status, 200);
  assert.equal(rOk.data.usage.used, 1);
});

test("geo-writer-fix-1 邊界：重複與併發請求（10 路併發，上限 2）嚴格守住每日上限，AI 最多呼叫 2 次", async () => {
  let aiCalls = 0;
  const env = makeEnv({
    GEO_WRITER_DAILY_LIMIT: "2",
    AI: {
      async run() {
        aiCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return {
          response: JSON.stringify({
            title: "併發測試標題",
            summary: "第一段說明。\n\n第二段收尾。",
            tags: ["實戰筆記"],
          }),
        };
      },
    },
  });
  const cookie = await login(env, TEST_ADMIN_PW);
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      call(env, "POST", "/api/admin/writer/draft", { cookie, body: { idea: `同時送出第 ${i} 則` } })
    )
  );
  const okCount = results.filter((r) => r.status === 200).length;
  const limitedCount = results.filter((r) => r.status === 429 && r.data?.code === "DAILY_LIMIT").length;
  assert.equal(okCount, 2, `併發應只放行 2 筆，實得 ${okCount}`);
  assert.equal(limitedCount, 8, `其餘 8 筆應回 429 DAILY_LIMIT，實得 ${limitedCount}`);
  assert.equal(aiCalls, 2, `AI 呼叫次數不可超過上限 2，實得 ${aiCalls}`);
  const dbCount = env.DB._db.prepare("SELECT count FROM geo_writer_usage").get()?.count;
  assert.equal(dbCount, 2, "資料庫用量應精準停在 2");
});
