/**
 * geo-share-1（全站分享與推薦連結；檔名避開後台那支舊的 geo-share-1.test.js）
 * ① 連結只留乾淨路徑：?ref、utm、url、report、權杖、# 全拿掉；不帶別人的碼，也不動別人的歸屬
 * ② 查碼失敗（斷線、500、逾時）仍能分享乾淨連結
 * ③ 該有的頁都有；後台、付款、錢包、條款隱私、VIP 贈品頁沒有分享鍵
 * ④ 每一頁都記 ?ref=，存進 pay.js 會讀的 anangeo_ref_code_v1；舊文章網址轉址時 ?ref= 不掉
 * ⑤ /api/wallet/share 只看登入會話、不帶個資；錢包「我的推薦連結」查不到的數字不顯示
 *
 * 跑法：node --test test/geo-page-share-1.test.js（⑤ 要旁邊有 ../anan-points-hub）
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import geoWorker from "../worker.js";
import { articleSlug, resetArticlesCache } from "../functions/lib/geo-articles.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const HUB = resolve(ROOT, "../anan-points-hub");
const ORIGIN = "https://anangeo.com";
const read = (p) => readFileSync(resolve(ROOT, p), "utf8");

const GUIDES = ["ai-wrong-price-detective", "line-assistant-guide", "line-how-to-post", "llms-txt-and-schema-guide", "multi-platform-citation-matrix", "store-owner-lesson-1", "why-ai-misses-your-site"].map((g) => `guides/${g}/index.html`);
const SHARE_PAGES = ["index.html", "free-check/index.html", "all/index.html", "faq/index.html", "about/index.html", ...GUIDES];
const RECORD_ONLY = ["enterprise", "updates", "from-video", "from-card", "ai-instructions", "terms", "privacy", "data-deletion", "guides/store-owner-vip"].map((p) => `${p}/index.html`);

/* ---------- 只跑 share-panel.js 的小環境 ---------- */
function loadPanel(href, { fetch: reply, scripts = [], stored = {}, off = false, fastTimers = false } = {}) {
  const u = new URL(href);
  const store = new Map(Object.entries(stored));
  const log = { cookies: [], posts: [], gets: [] };
  const document = {
    readyState: "loading",
    addEventListener() {},
    currentScript: { getAttribute: (n) => (n === "data-share" && off ? "off" : null) },
    querySelector: (sel) => (scripts.some((s) => sel.includes(s)) ? {} : null),
    get cookie() { return ""; },
    set cookie(v) { log.cookies.push(v); },
  };
  const window = { location: { href: u.href, search: u.search, pathname: u.pathname }, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } };
  const fetch = async (path, opts = {}) => {
    if (opts.method === "POST") { log.posts.push({ path, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ({}) }; }
    log.gets.push(path);
    return reply(path);
  };
  vm.runInNewContext(read("share-panel.js"), {
    window, document, fetch, URL, URLSearchParams, AbortController, navigator: {},
    setTimeout: fastTimers ? (fn) => setTimeout(fn, 5) : setTimeout, clearTimeout,
  });
  return { api: window.AnanShare, store, log };
}
const json = (data, ok = true) => async () => ({ ok, json: async () => data });
const guest = json({ ok: true, logged_in: false });
const mine = json({ ok: true, logged_in: true, ready: true, ref_code: "ANMINE22" });
const DIRTY = "?ref=ANFRIEND&utm_source=line&utm_campaign=x&url=https%3A%2F%2Fshop.tw&report=abc&token=secret#live-check";

test("PS-1 乾淨連結：參數與錨點全部拿掉，只留這一頁的路徑", () => {
  const { api } = loadPanel(`${ORIGIN}/`, { fetch: guest });
  assert.equal(api.cleanPageUrl(`${ORIGIN}/${DIRTY}`), `${ORIGIN}/`);
  assert.equal(api.cleanPageUrl(`${ORIGIN}/all/${DIRTY}`), `${ORIGIN}/all/`);
  assert.equal(api.cleanPageUrl(`${ORIGIN}/faq/index.html${DIRTY}`), `${ORIGIN}/faq/`);
  assert.equal(api.cleanPageUrl(`http://127.0.0.1:8080/guides/line-how-to-post/${DIRTY}`), `${ORIGIN}/guides/line-how-to-post/`);
  assert.equal(api.withRef(`${ORIGIN}/faq/`, " anmine22 "), `${ORIGIN}/faq/?ref=ANMINE22`);
  for (const bad of ["", null, "AB", "<script>", "A B C D", "A".repeat(40)]) assert.equal(api.withRef(`${ORIGIN}/faq/`, bad), `${ORIGIN}/faq/`);
  assert.equal(api.lineShareUrl(`${ORIGIN}/faq/?ref=ANMINE22`), "https://social-plugins.line.me/lineit/share?url=https%3A%2F%2Fanangeo.com%2Ffaq%2F%3Fref%3DANMINE22");
});

test("PS-2 從別人的連結進來再分享：不帶別人的碼，也不蓋掉別人的歸屬", async () => {
  const a = loadPanel(`${ORIGIN}/faq/${DIRTY}`, { fetch: guest });
  const before = a.store.get("anangeo_ref_code_v1");
  assert.equal(JSON.parse(before).refCode, "ANFRIEND", "進來時記的是朋友的碼");
  const cookies = a.log.cookies.length;
  assert.deepEqual({ ...(await a.api.getLink()) }, { url: `${ORIGIN}/faq/`, ref: "", state: "guest" });

  const b = loadPanel(`${ORIGIN}/faq/${DIRTY}`, { fetch: mine });
  const link = await b.api.getLink();
  assert.equal(link.url, `${ORIGIN}/faq/?ref=ANMINE22`);
  assert.equal(link.url.includes("ANFRIEND"), false);
  assert.equal(JSON.parse(b.store.get("anangeo_ref_code_v1")).refCode, "ANFRIEND", "分享後歸屬還是朋友");
  assert.equal(a.store.get("anangeo_ref_code_v1"), before);
  assert.equal(a.log.cookies.length, cookies, "分享不寫 Cookie");
  assert.equal(b.log.posts.length, 1, "只有進站那次通報，分享不再送");
});

test("PS-3 查碼失敗（斷線、500、壞資料、逾時）仍給乾淨連結；碼還沒好也能分享", async () => {
  const cases = {
    斷線: async () => { throw new TypeError("network"); },
    五百: json({}, false),
    壞資料: async () => ({ ok: true, json: async () => { throw new SyntaxError("html"); } }),
    壞碼: json({ ok: true, logged_in: true, ref_code: "<img>" }),
    逾時: () => new Promise(() => {}),
  };
  for (const [name, reply] of Object.entries(cases)) {
    const { api } = loadPanel(`${ORIGIN}/about/`, { fetch: reply, fastTimers: name === "逾時" });
    const link = await api.getLink();
    assert.equal(link.url, `${ORIGIN}/about/`, name);
    assert.equal(link.state, name === "壞碼" ? "pending" : "failed", name);
  }
});

test("PS-10 同一頁開著：登出或換人後，每次都查當下是誰，不沿用前一個人的碼", async () => {
  let now = mine;
  const { api, log } = loadPanel(`${ORIGIN}/faq/`, { fetch: (p) => now(p) });
  const link = async () => ({ ...(await api.getLink()) });
  assert.equal((await link()).url, `${ORIGIN}/faq/?ref=ANMINE22`);
  now = guest;
  assert.deepEqual(await link(), { url: `${ORIGIN}/faq/`, ref: "", state: "guest" }, "登出後不可再帶碼");
  now = json({ ok: true, logged_in: true, ready: true, ref_code: "ANOTHER2" });
  assert.equal((await link()).url, `${ORIGIN}/faq/?ref=ANOTHER2`, "換人後帶新的人的碼");
  now = async () => { throw new TypeError("network"); };
  assert.equal((await link()).url, `${ORIGIN}/faq/`, "查不到就給乾淨連結，不拿舊碼頂替");

  now = mine;
  const before = log.gets.length;
  const both = await Promise.all([api.getLink(), api.getLink()]);
  assert.equal(log.gets.length, before + 1, "同時間只問一次");
  assert.deepEqual(both.map((r) => r.ref), ["ANMINE22", "ANMINE22"]);
});

test("PS-4 記推薦碼：規則同 home-landing.js，存進 pay.js 會讀的鍵；不合格的碼不蓋掉原本的", () => {
  assert.match(read("pay/pay.js"), /REF_STORAGE_KEY = "anangeo_ref_code_v1"/);
  const ok = loadPanel(`${ORIGIN}/guides/line-how-to-post/?ref=anfriend`, { fetch: guest });
  const rec = JSON.parse(ok.store.get("anangeo_ref_code_v1"));
  assert.equal(rec.refCode, "ANFRIEND");
  assert.ok(Number.isFinite(rec.savedAt));
  assert.deepEqual(ok.log.cookies, ["anangeo_ref=ANFRIEND; Path=/; Max-Age=2592000; SameSite=Lax"]);
  assert.equal(JSON.stringify(ok.log.posts), JSON.stringify([{ path: "/api/points/ref", body: { ref_code: "ANFRIEND" } }]));

  const home = loadPanel(`${ORIGIN}/?ref=ANFRIEND`, { fetch: guest, scripts: ["home-landing.js"] });
  assert.equal(JSON.parse(home.store.get("anangeo_ref_code_v1")).refCode, "ANFRIEND", "首頁原本只存舊鍵，付款頁讀不到");
  assert.equal(home.log.posts.length, 0, "已有程式會通報的頁不重複送");

  const off = loadPanel(`${ORIGIN}/enterprise/?ref=ANFRIEND`, { fetch: guest, off: true });
  assert.equal(JSON.parse(off.store.get("anangeo_ref_code_v1")).refCode, "ANFRIEND", "不放分享鍵的頁也記");

  for (const q of ["", "?ref=", "?ref=AB", "?ref=%3Cscript%3E"]) {
    const kept = loadPanel(`${ORIGIN}/faq/${q}`, { fetch: guest, stored: { anangeo_ref_code_v1: "原本的" } });
    assert.equal(kept.store.get("anangeo_ref_code_v1"), "原本的", q);
    assert.equal(kept.log.cookies.length + kept.log.posts.length, 0, q);
  }
});

test("PS-5 該有的頁都有分享；私人頁沒有", () => {
  for (const p of SHARE_PAGES) {
    const html = read(p);
    assert.match(html, /<script src="\/share-panel\.js" defer><\/script>/, p);
    assert.equal((html.match(/data-share-end/g) || []).length, GUIDES.includes(p) ? 1 : 0, `${p} 文末那一塊`);
  }
  for (const p of RECORD_ONLY) {
    const html = read(p);
    assert.match(html, /<script src="\/share-panel\.js" data-share="off" defer><\/script>/, p);
    assert.equal(/data-share-end/.test(html), false, p);
  }
  for (const p of ["admin/index.html", "pay/index.html", "wallet/index.html"]) assert.equal(/share-panel/.test(read(p)), false, p);
  const { api } = loadPanel(`${ORIGIN}/`, { fetch: guest });
  for (const p of ["/admin/", "/pay/", "/pay/?plan=a", "/wallet/", "/terms/", "/privacy/", "/data-deletion/", "/guides/store-owner-vip/", "/desk/x/"]) assert.equal(api.isPrivatePath(p.split("?")[0]), true, p);
  for (const p of ["/", "/free-check/", "/all/", "/faq/", "/about/", "/guides/line-how-to-post/", "/articles/", "/articles/payment-abc/"]) assert.equal(api.isPrivatePath(p), false, p);
});

test("PS-6 文章頁有分享與文末那一塊；舊網址轉址時 ?ref= 一起帶過去", async () => {
  resetArticlesCache();
  const item = { id: "prm_0001a1b2c3d4e5f6", title: "Google 商家檔案沒人看？", summary: "第一段。", published_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z" };
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const hit = new URL(typeof input === "string" ? input : input.url).pathname === "/api/promotions";
    return new Response(JSON.stringify(hit ? { promotions: [item] } : {}), { status: hit ? 200 : 404, headers: { "content-type": "application/json" } });
  };
  try {
    const get = (p) => geoWorker.fetch(new Request(ORIGIN + p, { headers: { accept: "text/html" } }), { ASSETS: { fetch: async () => new Response("", { status: 404 }) } }, { waitUntil() {} });
    const path = `/articles/${encodeURIComponent(articleSlug(item))}/`;
    const page = await (await get(path)).text();
    assert.match(page, /<script src="\/share-panel\.js" defer><\/script>/);
    assert.equal((page.match(/data-share-end/g) || []).length, 1);
    const list = await (await get("/articles/")).text();
    assert.match(list, /share-panel\.js/);
    assert.equal(/data-share-end/.test(list), false, "列表頁沒有文末那一塊");
    for (const old of [`/articles/${item.id}/`, `/articles/${encodeURIComponent("舊標題")}-${articleSlug(item).split("-").pop()}/`]) {
      const r = await get(`${old}?ref=ANFRIEND`);
      assert.equal(r.status, 301);
      assert.equal(r.headers.get("location"), `${ORIGIN}${path}?ref=ANFRIEND`);
    }
  } finally {
    globalThis.fetch = original;
    resetArticlesCache();
  }
});

/* ---------- 錢包：真的 GEO 站程式＋真的點數中心（記憶體資料庫） ---------- */
const SECRET = "test-geo-share-secret";
const NOW = 1798250000;

function createD1(sql) {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`PRAGMA foreign_keys = ON;${sql}`);
  const st = (q, b = []) => ({
    q, b,
    bind: (...a) => st(q, a.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v))),
    first: async (col) => { const r = raw.prepare(q).get(...b); return r ? (col ? r[col] ?? null : { ...r }) : null; },
    all: async () => ({ success: true, results: raw.prepare(q).all(...b).map((r) => ({ ...r })), meta: { changes: 0 } }),
    run: async () => ({ success: true, meta: { changes: Number(raw.prepare(q).run(...b).changes) } }),
  });
  return {
    raw, prepare: (q) => st(q),
    async batch(list) {
      raw.exec("BEGIN IMMEDIATE");
      try {
        const out = [];
        for (const s of list) out.push(/^\s*SELECT/i.test(s.q) ? await s.all() : { results: [], ...(await s.run()) });
        raw.exec("COMMIT");
        return out;
      } catch (e) { raw.exec("ROLLBACK"); throw e; }
    },
  };
}

async function walletSetup() {
  const { default: hub } = await import(`${HUB}/src/worker.js`);
  const db = createD1(readFileSync(`${HUB}/schema.sql`, "utf8"));
  const mails = [];
  const hubEnv = { DB: db, POINTS_HUB_SHARED_SECRET: SECRET, TEST_NOW_SEC: NOW, REF_BIND_MODE: "account_v2", EMAIL_SENDER: async (m) => { mails.push(m); return { ok: true, id: "m" }; } };
  const seen = [];
  const w = { db, override: null, seen };
  const env = { POINTS_HUB: { fetch: async (r) => { seen.push(new URL(r.url).pathname); return w.override?.(new URL(r.url)) || hub.fetch(r, hubEnv); } }, POINTS_HUB_SHARED_SECRET: SECRET, TEST_NOW_SEC: NOW, SHOP_MODE: "on" };
  w.call = async (method, path, { cookie = "", body } = {}) => {
    const headers = { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) };
    const r = await geoWorker.fetch(new Request(ORIGIN + path, { method, headers, body: body && JSON.stringify(body) }), env);
    return { status: r.status, data: await r.json(), cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
  };
  w.login = async (email) => {
    await w.call("POST", "/api/wallet/otp/request", { body: { email } });
    return (await w.call("POST", "/api/wallet/otp/verify", { body: { email, otp_code: mails.at(-1).otpCode } })).cookie;
  };
  w.account = (email) => ({ ...db.raw.prepare("SELECT id, ref_code FROM point_accounts WHERE email_norm = ?").get(email) });
  return w;
}
const hubTest = { skip: existsSync(`${HUB}/src/worker.js`) ? false : "旁邊沒有 anan-points-hub" };

test("PS-7 /api/wallet/share：沒登入回 200；登入只給自己的碼，網址帶別人帳號沒用，不帶個資", hubTest, async () => {
  const w = await walletSetup();
  const out = await w.call("GET", "/api/wallet/share");
  assert.equal(out.status, 200);
  assert.deepEqual(out.data, { ok: true, logged_in: false });
  assert.equal(w.seen.length, 0, "沒登入不問點數中心");

  const a = await w.login("sharea@example.com");
  await w.login("shareb@example.com");
  const [accA, accB] = [w.account("sharea@example.com"), w.account("shareb@example.com")];
  const r = await w.call("GET", `/api/wallet/share?account_id=${accB.id}`, { cookie: a });
  assert.deepEqual(r.data, { ok: true, logged_in: true, ready: true, ref_code: accA.ref_code });
  assert.notEqual(accA.ref_code, accB.ref_code);
  assert.equal((await w.call("POST", "/api/wallet/share", { cookie: a, body: {} })).status, 405);

  w.override = () => new Response("down", { status: 500 });
  const down = await w.call("GET", "/api/wallet/share", { cookie: a });
  assert.equal(down.status, 503);
  assert.equal(down.data.ref_code, undefined);
  w.override = (u) => (u.pathname === "/v1/accounts/summary" ? Response.json({ ok: true, account: { id: accB.id, ref_code: accB.ref_code } }) : null);
  const mixed = await w.call("GET", "/api/wallet/share", { cookie: a });
  assert.equal(mixed.status, 503, "點數中心回了別人的帳號就不給");
  assert.equal(JSON.stringify(mixed.data).includes(accB.ref_code), false);
});

test("PS-8 數字：查得到才給；點數中心擋下時幾位是 null；開放後只轉人數與點數，不帶朋友的名字", hubTest, async () => {
  const w = await walletSetup();
  const a = await w.login("sharea@example.com");
  const acc = w.account("sharea@example.com");
  const add = w.db.raw.prepare(`INSERT INTO point_ledger (id, account_id, idempotency_key, tx_type, sku_or_quest_code, pool_policy, delta_free, delta_paid, delta_paid_principal, balance_free_after, balance_paid_after, caller_service, external_ref_type, external_ref_id, note, created_at)
    VALUES (?, ?, ?, ?, ?, 'free_only', ?, 0, 0, 100, 0, 'geo_web', 't', ?, '', ?)`);
  const row = (n, type, sku, delta) => add.run(`l${n}`, acc.id, `k${n}`, type, sku, delta, `o${n}`, NOW - 100 + n);
  row(1, "earn_referral", "referral_paid_deal", 90);
  row(2, "earn_referral", "referral_paid_deal", 60);
  row(3, "clawback", "referral_paid_deal", -60);
  row(4, "clawback", "referral_points_expired", -10);
  const stats = async () => (await w.call("GET", "/api/wallet/share?stats=1", { cookie: a })).data;
  const now = await stats();
  assert.equal(now.referral_count, null, "點數中心現在不讓 geo_web 查人數，就不顯示");
  assert.equal(now.reward_points, 90, "入帳 150 減退款收回 60；到期的不算");
  assert.equal(now.reward_twd, null);
  for (let n = 5; n < 14; n += 1) row(n, "earn_quest", "x", 1);
  assert.equal((await stats()).reward_points, null, "流水超過一次看得到的筆數，算不準就不給");

  const items = [{ masked_name: "王小明", status: "bound" }];
  const reply = (body) => (u) => (u.pathname === "/v1/accounts/me/referrals" ? Response.json({ ok: true, items, ...body }) : null);
  w.override = reply({ account_id: acc.id, referral_count: 3, rewards: { kind: "points", points_total: 120 } });
  const open = await stats();
  assert.deepEqual([open.referral_count, open.reward_points, open.reward_twd], [3, 120, null]);
  assert.deepEqual(Object.keys(open).sort(), ["logged_in", "ok", "ready", "ref_code", "referral_count", "reward_points", "reward_twd"]);
  assert.equal(JSON.stringify(open).includes("王小明"), false);
  w.override = reply({ account_id: acc.id, referral_count: 3, rewards: { kind: "cash", total_twd: 590 } });
  const cash = await stats();
  assert.deepEqual([cash.reward_points, cash.reward_twd], [null, 590], "推廣大使照現有規則顯示分潤");
  w.override = reply({ account_id: "someone-else", referral_count: 99, rewards: { kind: "points", points_total: 999 } });
  assert.equal((await stats()).referral_count, null, "不是本人的資料不用");
});

/* ---------- 錢包畫面 ---------- */
class Node {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), children: [], attrs: {}, on: {}, hidden: false, className: "", value: "", _text: "", classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get firstChild() { return this.children[0] || null; }
  appendChild(n) { this.children.push(n); return n; }
  removeChild(n) { this.children = this.children.filter((c) => c !== n); }
  insertBefore(n) { return this.appendChild(n); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, fn) { this.on[t] = fn; }
  querySelectorAll() { return []; }
  focus() {}
  scrollIntoView() { this.scrolled = true; }
  all(tag) { return this.children.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.all(tag)]); }
}

async function openWallet(share, { hash = "", observer = true, loggedOut = false } = {}) {
  const byId = {};
  for (const m of read("wallet/index.html").matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi)) byId[m[2]] = Object.assign(new Node(m[1]), { hidden: /\shidden(\s|>)/.test(m[0]) });
  const me = { ok: true, account: { email_masked: "a***@example.com" }, balance: { free_points: 0, paid_points: 0 }, expiring: { lots: [], total_points: 0 }, items: [], vouchers: [], ledger: [] };
  const calls = [];
  const copied = [];
  const session = { me: !loggedOut, share }; // 測試中途可以換成登出或別人
  const events = {};
  const u = new URL(`${ORIGIN}/wallet/${hash}`);
  const location = { href: u.href, search: "", hash: u.hash, assign() {} };
  const navigator = { userAgent: "x", clipboard: { writeText: async (t) => { copied.push(t); } } };
  const window = { location, navigator, history: { length: 1 }, addEventListener(t, fn) { (events[t] ||= []).push(fn); } };
  if (observer) window.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe() { setImmediate(() => this.cb([{ isIntersecting: true }])); } disconnect() {} };
  vm.runInNewContext(read("wallet/wallet.js"), {
    window, location, navigator, history: window.history, URL, URLSearchParams, Date, console, setTimeout: () => 0, clearTimeout() {},
    document: { getElementById: (id) => byId[id] || null, createElement: (t) => new Node(t), createTextNode: (t) => Object.assign(new Node("#text"), { _text: t }), querySelectorAll: () => [] },
    fetch: async (p) => {
      calls.push(p);
      const reply = (body, status = 200) => ({ status, json: async () => body });
      if (p.endsWith("/otp/verify")) session.me = true;
      if (p.endsWith("/me")) return session.me ? reply(me) : reply({ ok: false }, 401);
      if (p.includes("/share")) return reply(session.share, session.share.status || 200);
      return reply({ ok: true, rows: [] });
    },
  });
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
  await settle();
  const fire = (t) => (events[t] || []).forEach((fn) => fn({ type: t }));
  return { byId, copied, settle, session, fire, shareCalls: () => calls.filter((p) => p.includes("/share")).length, stats: byId["share-stats"], links: byId["share-links"] };
}

test("PS-9 錢包「我的推薦連結」：兩條連結可複製、可傳 LINE；查不到的數字不顯示", async () => {
  const base = { ok: true, logged_in: true, ready: true, ref_code: "ANMINE22" };
  const free = "https://free.anangeo.com/?ref=ANMINE22";
  const song = "https://song.cccnan.art/?ref=ANMINE22";
  const w = await openWallet({ ...base, referral_count: 2, reward_points: 1200, reward_twd: null }, { hash: "#share" });
  assert.deepEqual(w.links.all("P").filter((p) => p.className === "share-link-url").map((p) => p.textContent), [free, song], "看得到完整連結");
  for (const btn of w.links.all("BUTTON")) btn.on.click();
  assert.deepEqual(w.copied, [free, song]);
  assert.deepEqual(w.links.all("A").map((a) => new URL(a.href).searchParams.get("url")), [free, song]);
  assert.match(w.stats.textContent, /你介紹了2位.*拿到回饋點1,200點/);
  assert.equal(w.stats.hidden, false);
  assert.equal(w.byId.share.scrolled, true, "從面板按登入過來，會捲到這一塊");

  const none = await openWallet({ ...base, referral_count: null, reward_points: null, reward_twd: null });
  assert.equal(none.stats.hidden, true);
  assert.equal(none.stats.textContent, "");
  assert.equal(none.links.children.length, 2, "沒數字照樣有連結");
  const zero = await openWallet({ ...base, referral_count: 0, reward_points: null, reward_twd: null });
  assert.equal(zero.stats.textContent, "你介紹了0位");

  const pending = await openWallet({ ...base, ready: false, ref_code: null });
  assert.equal(pending.links.children.length, 0);
  assert.match(pending.byId["share-lead"].textContent, /準備中/);
  const down = await openWallet({ ok: false, status: 503 });
  assert.equal(down.links.children.length, 0);
  assert.match(down.byId["share-lead"].textContent, /讀不到/);
  assert.equal(down.byId["btn-share-load"].hidden, false, "給一顆再試一次");
  assert.equal(down.shareCalls(), 1);

  const old = await openWallet({ ...base, referral_count: null, reward_points: null, reward_twd: null }, { observer: false });
  assert.equal(old.shareCalls(), 0, "不知道滑到哪就先不讀");
  old.byId["btn-share-load"].on.click();
  await old.settle();
  assert.equal(old.links.children.length, 2);
  assert.equal(old.byId["btn-share-load"].hidden, true);
});

test("PS-11 從分享面板按登入過來：登入成功的提示不可把畫面拉走，要停在推薦連結", async () => {
  const base = { ok: true, logged_in: true, ready: true, ref_code: "ANMINE22" };
  const login = async (hash) => {
    const w = await openWallet(base, { hash, loggedOut: true });
    w.byId["input-code"].value = "123456";
    w.byId["form-code"].on.submit({ preventDefault() {} });
    w.byId.notice.scrolled = false; // 「登入中…」那一次不算
    await w.settle();
    assert.match(w.byId.notice.textContent, /登入成功/);
    return w;
  };
  const w = await login("#share");
  assert.equal(w.byId.share.scrolled, true);
  assert.equal(w.byId.notice.scrolled, false, "提示在上面，捲去看它就會讓客服鈕壓到複製鍵");
  assert.equal((await login("")).byId.notice.scrolled, true, "平常登入照舊捲到提示");
});

test("PS-12 錢包開著、在別的分頁登出或換人：回來時舊連結先停用再換掉", async () => {
  const base = { ok: true, logged_in: true, ready: true, ref_code: "ANMINE22" };
  const urls = (w) => w.links.all("P").filter((p) => p.className === "share-link-url").map((p) => p.textContent);
  const w = await openWallet(base);
  const back = () => { w.fire("blur"); w.fire("focus"); };
  const old = w.links.all("BUTTON");
  back();
  assert.ok(old.every((b) => b.disabled), "還沒確認是誰之前不能複製");
  await w.settle();
  assert.ok(old.every((b) => !b.disabled), "同一個人就恢復，不重畫");
  assert.equal(urls(w)[0], "https://free.anangeo.com/?ref=ANMINE22");

  w.session.share = { ...base, ref_code: "ANOTHER2" };
  back();
  await w.settle();
  assert.deepEqual(urls(w), ["https://free.anangeo.com/?ref=ANOTHER2", "https://song.cccnan.art/?ref=ANOTHER2"]);

  w.session.me = false;
  w.session.share = { ok: true, logged_in: false };
  back();
  await w.settle();
  assert.equal(w.links.children.length, 0);
  assert.equal(w.byId["view-login"].hidden, false, "登出了就回到登入畫面");
});
