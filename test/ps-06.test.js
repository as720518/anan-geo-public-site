/**
 * ps-06：明細與我換到的（計畫-points-shop.md 第 9 節 #6、5.4）
 * ① 每筆有時分、品項、扣哪一池、剩多少，可往前翻
 * ② 錢包兌換過的券（含名片待套用）都列出
 * ③ 看不到別人的資料
 *
 * 直接執行 wallet/wallet.js（小型模擬頁面），後面接真的 GEO 站程式＋真的 points-hub（記憶體資料庫）。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import geoWorker from "../worker.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const HUB_ROOT = resolve(GEO_ROOT, "../anan-points-hub");
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");
const { default: hubWorker } = await import(`${HUB_ROOT}/src/worker.js`);
const { issueVoucher } = await import(`${HUB_ROOT}/src/vouchers.js`);
const SCHEMA = readFileSync(`${HUB_ROOT}/schema.sql`, "utf8");
const ORIGIN = "https://anangeo.com";
const NOW = 1795700000;
const SECRET = "test-ps-06-secret";
const DOWN = "DOWN"; // 沒送到
const TWICE = "TWICE"; // 瀏覽器自己重送，帳本收到兩次
const LOST = "LOST"; // 送到、帳本也做了，但回應遺失

// ---------- 帳本（記憶體） ----------
function createD1(sql) {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec(sql);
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

// ---------- 模擬頁面 ----------
class FakeNode {
  constructor(tag) {
    Object.assign(this, { tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, className: "", hidden: false, disabled: false, value: "", _text: "" });
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this.children = []; this._text = String(v); }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "class") this.className = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type) {
    if (type === "click" && this.disabled) return;
    for (const fn of this.listeners[type] || []) fn({ preventDefault() {} });
  }
  focus() {}
  scrollIntoView() { this.scrolled = (this.scrolled || 0) + 1; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all(pred, out = []) {
    for (const c of this.children) { if (pred(c)) out.push(c); c.all(pred, out); }
    return out;
  }
}

const isBtn = (n) => n.tagName === "BUTTON";
const isLink = (n) => n.tagName === "A";

// points：開戶後直接設成這個餘額；mode：SHOP_MODE；tamper：改伺服器給畫面的資料；worker：換一份帳本程式
async function setup({ query = "", points = [185, 0], status = "active", mode = "on", tamper, worker = hubWorker, historyLength = 1 } = {}) {
  const db = createD1(SCHEMA);
  const mails = [];
  const hubEnv = { DB: db, POINTS_HUB_SHARED_SECRET: SECRET, TEST_NOW_SEC: NOW, EMAIL_SENDER: async (m) => { mails.push(m); return { ok: true, id: "m" }; } };
  const geoEnv = { POINTS_HUB: { fetch: (r) => worker.fetch(r, hubEnv) }, POINTS_HUB_SHARED_SECRET: SECRET, TEST_NOW_SEC: NOW, ...(mode === null ? {} : { SHOP_MODE: mode }) };
  let cookie = "";
  const server = async (method, path, body) => {
    const headers = new Headers({ Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) });
    if (method !== "GET") headers.set("Content-Type", "application/json");
    const resp = await geoWorker.fetch(new Request(ORIGIN + path, { method, headers, body: method === "GET" ? undefined : body }), geoEnv);
    const sc = resp.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    return { status: resp.status, data: await resp.json() };
  };
  const login = async (email) => {
    await server("POST", "/api/wallet/otp/request", JSON.stringify({ email }));
    return server("POST", "/api/wallet/otp/verify", JSON.stringify({ email, otp_code: mails.at(-1).otpCode }));
  };
  const ver = await login("ps06@example.com");
  assert.equal(ver.status, 200, JSON.stringify(ver.data));
  db.raw.prepare("UPDATE point_accounts SET free_points = ?, paid_points = ?, status = ?").run(...points, status);

  const html = read("wallet/index.html");
  const byId = {};
  for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi)) {
    const node = new FakeNode(m[1]);
    node.hidden = /\shidden(\s|>|=)/.test(m[0]);
    byId[m[2]] = node;
  }
  const log = { posts: [], assigned: [], back: 0, timers: [], copied: [], faults: [], otherCalls: [] };
  let inflight = 0;
  const fetch = async (path, opts) => {
    inflight += 1;
    try { return await fetchOnce(path, opts); } finally { inflight -= 1; }
  };
  const fetchOnce = async (path, opts) => {
    const route = path.replace("/api/wallet", "");
    if (opts.method === "POST" && (route === "/redeem" || route === "/voucher")) {
      log.posts.push({ route, body: JSON.parse(opts.body) });
      const fault = log.faults.shift();
      if (fault === DOWN) throw new TypeError("network");
      if (fault && typeof fault === "object") return { status: fault.status, json: async () => { if (fault.html) throw new SyntaxError("html"); return fault.data; } };
      if (fault === TWICE) await server(opts.method, path, opts.body);
      const r = await server(opts.method, path, opts.body);
      if (fault === LOST) throw new TypeError("network");
      return { status: r.status, json: async () => r.data };
    }
    log.otherCalls.push(`${opts.method} ${route}`);
    if (log.down && log.down.test(route)) throw new TypeError("network");
    if (log.hold && log.hold.test(route)) await new Promise((r) => { (log.held ||= []).push(r); inflight -= 1; }).then(() => { inflight += 1; });
    const r = await server(opts.method, path, opts.body);
    if (tamper && route === "/me" && r.status === 200) tamper(r.data);
    return { status: r.status, json: async () => r.data };
  };
  const u = new URL(`${ORIGIN}/wallet/${query}`);
  const location = { href: u.href, search: u.search, hash: u.hash, assign: (x) => log.assigned.push(String(x)) };
  const navigator = { userAgent: "Safari", clipboard: { writeText: async (t) => { log.copied.push(t); } } };
  const winListeners = {};
  const window = { location, navigator, crypto: globalThis.crypto, history: { length: historyLength, back() { log.back += 1; } }, addEventListener(t, fn) { (winListeners[t] ||= []).push(fn); } };
  const document = {
    getElementById: (id) => byId[id] || null,
    createElement: (t) => new FakeNode(t),
    createTextNode: (t) => { const n = new FakeNode("#text"); n._text = t; return n; },
    querySelectorAll: () => {
      const s = new Set();
      for (const n of Object.values(byId)) { if (isBtn(n)) s.add(n); n.all(isBtn).forEach((b) => s.add(b)); }
      return [...s];
    },
  };
  vm.runInContext(read("wallet/wallet.js"), vm.createContext({
    window, document, location, navigator, history: window.history, fetch, URL, URLSearchParams, console, Date,
    setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return log.timers.length; },
    clearTimeout: (id) => { if (log.timers[id - 1]) log.timers[id - 1].fn = () => {}; },
  }));
  // 等到沒有進行中的請求、而且連續 10 輪都安靜（固定輪數在整批一起跑時會等不夠）
  const settle = async () => { for (let quiet = 0; quiet < 10;) { await new Promise((r) => setImmediate(r)); quiet = inflight ? 0 : quiet + 1; } };
  await settle();
  const need = (id) => { assert.ok(byId[id], `頁面缺 #${id}`); return byId[id]; };
  const w = {
    db, log, login, byId, need, settle, server, winListeners,
    panel: () => need("done-panel"),
    open: () => need("done-panel").hidden === false,
    title: () => need("done-title").textContent,
    text: () => ["done-title", "done-name", "done-lines"].map((id) => need(id).textContent).join("\n"),
    lines: () => need("done-lines").children.map((c) => c.textContent),
    actions: () => need("done-actions").all((n) => isBtn(n) || isLink(n)),
    action: (re) => { const a = w.actions().find((n) => re.test(n.textContent)); assert.ok(a, `沒有按鈕 ${re}：${w.actions().map((n) => n.textContent)}`); return a; },
    played: () => /\bis-play\b/.test(need("done-panel").className),
    async runTimers() { for (const t of log.timers.splice(0)) t.fn(); await settle(); },
    async enter(code) { need("input-voucher").value = code; need("form-voucher").fire("submit"); await settle(); },
    cards: () => need("items").all((n) => /(^| )shop-card( |$)/.test(n.className)),
    card(re) { const c = w.cards().find((n) => re.test(n.textContent)); assert.ok(c, `沒有卡片 ${re}：${w.cards().map((n) => n.textContent)}`); return c; },
    controls: (c) => c.all((n) => isBtn(n) || isLink(n)),
    sheet: () => need("items").all((n) => n.tagName === "DIALOG")[0] || null,
    filter: (re) => { const b = need("shop-filters").all(isBtn).find((n) => re.test(n.textContent)); assert.ok(b, `沒有分類 ${re}`); return b; },
    async openSheet(re) { w.controls(w.card(re))[0].fire("click"); await settle(); assert.ok(w.sheet(), "要出確認卡"); return w.sheet(); },
    async confirm(re) { const s = await w.openSheet(re); s.all(isBtn).find((b) => /^確定/.test(b.textContent)).fire("click"); await settle(); },
    async issue(voucherType, pointsAmount) {
      const r = await issueVoucher(db, { voucherType, pointsAmount, issuedFromAdmin: "anangeo_admin", issuedBy: "t", recipientNote: "給隔壁王小明", nowSec: NOW });
      const code = r.raw_code || r.voucher?.raw_code;
      assert.ok(code, JSON.stringify(r));
      return code;
    },
    spends: () => Number(db.raw.prepare("SELECT COUNT(*) c FROM point_ledger WHERE tx_type='spend_redeem'").get().c),
    coupons: () => Number(db.raw.prepare("SELECT COUNT(*) c FROM vip_vouchers").get().c),
    balance: () => { const r = db.raw.prepare("SELECT free_points f, paid_points p FROM point_accounts").get(); return [r.f, r.p]; },
    keys: () => log.posts.filter((p) => p.route === "/redeem").map((p) => p.body.idempotency_key),
  };
  return w;
}

const text = (c) => c.textContent;

// ---------- 這張單用的 ----------
const { creditPoints } = await import(`${HUB_ROOT}/src/ledger.js`);
const { redeemVoucher } = await import(`${HUB_ROOT}/src/vouchers.js`);
const { redeemNamecardVoucher } = await import(`${HUB_ROOT}/src/namecard_voucher.js`);
const { REDEEM_ITEMS } = await import(`${HUB_ROOT}/src/catalog.js`);
const acct = (w, i = 0) => w.db.raw.prepare("SELECT id, email_norm FROM point_accounts ORDER BY created_at, rowid").all()[i];
let seq = 0;
async function credit(w, free, { paid = 0, note = "任務甲", at = NOW, id = acct(w).id } = {}) {
  seq += 1;
  const r = await creditPoints(w.db, { accountId: id, idempotencyKey: `g6:${seq}`, txType: "earn_quest", skuOrQuestCode: "segment_survey", deltaFree: free, deltaPaid: paid, callerService: "admin", note, nowSec: at });
  assert.equal(r.ok, true, JSON.stringify(r));
}
const items = (w, id) => w.need(id).children.filter((n) => n.tagName !== "P");
async function tab(w, name) { w.need(`tab-${name}`).fire("click"); await w.settle(); }
async function more(w, id) { assert.equal(w.need(id).hidden, false, `${id} 要看得到`); w.need(id).fire("click"); await w.settle(); }
async function kind(w, re) { const b = w.need("ledger-filters").all(isBtn).find((n) => re.test(n.textContent)); assert.ok(b, String(re)); b.fire("click"); await w.settle(); return w.need("ledger-filters").all(isBtn).find((n) => re.test(n.textContent)); }


// ============ ① 明細 ============
test("PS06-1 明細每筆：年月日時分（台北）、品項、加減、扣或進哪一池、之後兩池各剩多少", async () => {
  const w = await setup({ points: [10, 100] });
  await w.confirm(/歌詞多寫/);
  w.action(/逛點數商店/).fire("click");
  await tab(w, "ledger");
  const rows = items(w, "ledger").map(text);
  const tw = new Date((NOW + 8 * 3600) * 1000).toISOString();
  const stamp = `${tw.slice(0, 4)}/${tw.slice(5, 7)}/${tw.slice(8, 10)} ${tw.slice(11, 16)}`;
  assert.equal(rows.length, 2);
  for (const part of [stamp, REDEEM_ITEMS.lyrics_3x.name, "−15", "扣回饋點 10、創作點 5", "剩回饋點 0、創作點 95"]) assert.ok(rows[0].includes(part), `${part}：${rows[0]}`);
  for (const part of [stamp, "+30", "進回饋點 30", "剩回饋點 30、創作點 0"]) assert.ok(rows[1].includes(part), `${part}：${rows[1]}`);
  assert.equal(/[a-z]{3,}_[a-z]|undefined|null|NaN/.test(rows.join()), false);
});

test("PS06-2 往前翻：先 20 筆，按「再看更早的」一直到最舊，不漏不重複；到底就沒有按鈕；連按只送一次", async () => {
  const w = await setup();
  for (let i = 1; i <= 44; i += 1) await credit(w, i, { note: `第 ${i} 筆` });
  await tab(w, "ledger");
  assert.equal(items(w, "ledger").length, 20);
  const n0 = w.log.otherCalls.length;
  const btn = w.need("ledger-more");
  btn.fire("click");
  for (const fn of btn.listeners.click) fn({ preventDefault() {} });
  await w.settle();
  assert.equal(w.log.otherCalls.length - n0, 1);
  assert.equal(items(w, "ledger").length, 40);
  await more(w, "ledger-more");
  const names = items(w, "ledger").map((li) => /第 \d+ 筆/.exec(text(li))?.[0]).filter(Boolean);
  assert.deepEqual(names, Array.from({ length: 44 }, (_, i) => `第 ${44 - i} 筆`));
  assert.equal(items(w, "ledger").length, 45, "加上第一次驗證信箱");
  assert.equal(btn.hidden, true);
});

test("PS06-3 分類：全部、拿到、用掉、到期；各自翻頁；空的有說明；快速換分類不會把舊的結果畫上來", async () => {
  const w = await setup({ points: [9000, 0] });
  for (let i = 0; i < 25; i += 1) await credit(w, 1);
  await w.confirm(/歌詞多寫/);
  w.action(/逛點數商店/).fire("click");
  await tab(w, "ledger");
  assert.deepEqual(w.need("ledger-filters").all(isBtn).map(text), ["全部", "拿到", "用掉", "到期"]);
  const b = await kind(w, /^用掉$/);
  assert.equal(b.getAttribute("aria-pressed"), "true");
  assert.equal(items(w, "ledger").length, 1);
  assert.equal(w.need("ledger-more").hidden, true);
  await kind(w, /^到期$/);
  assert.equal(items(w, "ledger").length, 0);
  assert.match(text(w.need("ledger-status")), /沒有/);
  await kind(w, /^拿到$/);
  assert.equal(items(w, "ledger").length, 20);
  await more(w, "ledger-more");
  assert.equal(items(w, "ledger").length, 26);
  assert.ok(items(w, "ledger").every((li) => /進回饋點/.test(text(li))));

  w.log.hold = /kind=spend/;
  await kind(w, /^用掉$/);
  w.log.hold = null;
  await kind(w, /^拿到$/);
  w.log.held.forEach((r) => r());
  await w.settle();
  assert.equal(items(w, "ledger").length, 20, "晚到的「用掉」不會蓋掉「拿到」");
});

test("PS06-4 讀不到時：留著已經看到的、寫原因、可以再試；帳本還沒更新就先顯示原本的 50 筆，不會空白", async () => {
  const w = await setup();
  for (let i = 1; i <= 30; i += 1) await credit(w, i);
  await tab(w, "ledger");
  w.log.down = /^\/(ledger|mine)/;
  await more(w, "ledger-more");
  assert.equal(items(w, "ledger").length, 20);
  assert.match(text(w.need("ledger-status")), /讀不到/);
  assert.match(text(w.need("ledger-more")), /再試一次/);
  w.log.down = null;
  await more(w, "ledger-more");
  assert.equal(items(w, "ledger").length, 31);

  const oldHub = await setup({ worker: { fetch: (r, env) => (/\/v1\/wallet\/(ledger|mine)$/.test(new URL(r.url).pathname) ? new Response('{"ok":false,"error":"NOT_FOUND"}', { status: 404 }) : hubWorker.fetch(r, env)) } });
  await oldHub.confirm(/歌詞多寫/);
  oldHub.action(/逛點數商店/).fire("click");
  await tab(oldHub, "ledger");
  assert.equal(items(oldHub, "ledger").length, 2);
  await tab(oldHub, "mine");
  assert.equal(items(oldHub, "vouchers").length, 1);
});

// ============ ② 我換到的 ============
test("PS06-5 點數換的、入點的、名片待套用、帶路用掉的都列出；名片待套用有去套用的按鈕；狀態寫白話", async () => {
  const w = await setup();
  await w.confirm(/歌詞多寫/);
  const enter = async (type, pts) => { w.need("btn-back"); const c = await w.issue(type, pts); await w.enter(c); return c; };
  await enter("grant_free_points", 120);
  const nc = await enter("namecard_pro_30d");
  const song = await enter("song_590_free");
  const u = await redeemVoucher(w.db, { rawCode: song, expectedTypes: ["song_590_free"], email: acct(w).email_norm, targetRef: "ORDER-77", channel: "music_web", nowSec: NOW + 5 });
  assert.equal(u.ok, true);
  await tab(w, "mine");
  const rows = items(w, "vouchers");
  const t = rows.map(text);
  assert.equal(rows.length, 4, t.join("\n"));
  const find = (re) => rows.find((r) => re.test(text(r)));
  assert.match(text(find(/歌詞多寫/)), /可以用.*VIP-.*前使用/s);
  assert.match(text(find(/歌詞多寫/)), /用 15 點換的/);
  assert.match(text(find(/120 點回饋點/)), /已放進錢包/);
  assert.match(text(find(/590/)), /已使用.*做歌頁/s);
  const pend = find(/名片專業版/);
  assert.match(text(pend), /待套用.*我有體驗券/s);
  assert.ok(text(pend).includes(`***-${nc.split("-")[1]}-****`) || /\*\*\*/.test(text(pend)), text(pend));
  const link = pend.all(isLink);
  assert.deepEqual(link.map((a) => [a.textContent, a.href, a.rel]), [["去名片套用", "https://card.anangeo.com/", "noopener"]]);
  assert.equal(/ORDER-77|王小明/.test(t.join()), false);
  assert.ok(rows.every((r) => /\d{4}\/\d\d\/\d\d \d\d:\d\d/.test(text(r))), "每張都有時分");

  const g = await redeemNamecardVoucher(w.db, { rawCode: nc, cardSlug: "wang-card", ownerRef: "owner_ref_0123456789", ownerName: "王小明", nowSec: NOW + 60 });
  assert.equal(g.ok, true, JSON.stringify(g));
  w.need("btn-refresh").fire("click");
  await w.settle();
  const done = items(w, "vouchers").find((r) => /名片專業版/.test(text(r)));
  assert.match(text(done), /已套用/);
  assert.equal(done.all(isLink).length, 0);
  assert.equal(/王小明|wang-card/.test(text(w.need("vouchers"))), false);
});

test("PS06-6 我換到的也能往前翻：24 張全部看得到；剛換完馬上出現；在哪一頁按重新整理就留在哪一頁", async () => {
  const w = await setup({ points: [9000, 0] });
  for (let i = 0; i < 23; i += 1) await w.enter(await w.issue("grant_free_points", 100 + i));
  await tab(w, "mine");
  assert.equal(items(w, "vouchers").length, 20);
  await more(w, "mine-more");
  assert.equal(items(w, "vouchers").length, 23);
  assert.equal(w.need("mine-more").hidden, true);
  await w.confirm(/歌詞多寫/);
  w.action(/回到剛才的地方/);
  assert.match(text(items(w, "vouchers")[0]), /歌詞多寫|回饋點/);
  await more(w, "mine-more");
  assert.equal(items(w, "vouchers").length, 24);
  assert.equal(w.need("view-wallet").getAttribute("data-tab"), "mine");
  assert.equal(w.spends(), 1, "翻頁與重讀不會扣點");
});

// ============ ③ 別人的資料 ============
test("PS06-7 伺服器：帳戶只認登入；網址塞帳戶、拿別人的翻頁記號都沒用；沒登入 401；只收 GET；只給畫面要的欄位", async () => {
  const w = await setup();
  const me = acct(w).id;
  await w.server("POST", "/api/wallet/logout", "{}");
  for (const p of ["ledger", "mine"]) assert.deepEqual([(await w.server("GET", `/api/wallet/${p}?account_id=${me}`)).status], [401]);
  // 另一個人：同一本帳
  const x = await setup();
  for (let i = 0; i < 30; i += 1) await credit(x, 3, { note: "我的秘密紀錄" });
  for (let i = 0; i < 22; i += 1) await x.enter(await x.issue("grant_free_points", 5));
  const mineId = acct(x).id;
  const l1 = (await x.server("GET", "/api/wallet/ledger")).data;
  const m1 = (await x.server("GET", "/api/wallet/mine")).data;
  assert.ok(l1.next_before && m1.next_before);
  assert.deepEqual(Object.keys(l1.rows[0]).sort(), ["balance_free_after", "balance_paid_after", "created_at", "delta_free", "delta_paid", "detail", "item", "kind"]);
  assert.deepEqual(Object.keys(m1.rows[0]).sort(), ["applied_at", "code", "code_hint", "exchanged_at", "expires_at", "how_to_use", "name", "points_spent", "source", "status"]);

  await x.server("POST", "/api/wallet/logout", "{}");
  const other = await x.login("someone.else@example.com");
  assert.equal(other.status, 200);
  const lo = (await x.server("GET", `/api/wallet/ledger?account_id=${mineId}&accountId=${mineId}`)).data;
  assert.equal(JSON.stringify(lo).includes("我的秘密紀錄"), false);
  assert.deepEqual((await x.server("GET", `/api/wallet/mine?account_id=${mineId}`)).data.rows, []);
  for (const [p, c] of [["ledger", l1.next_before], ["mine", m1.next_before]]) {
    const r = await x.server("GET", `/api/wallet/${p}?before=${c}&account_id=${mineId}`);
    assert.equal(r.status, 400, p);
    assert.equal("rows" in r.data, false);
  }
  for (const p of ["ledger", "mine"]) {
    assert.equal((await x.server("POST", `/api/wallet/${p}`, "{}")).status, 405);
    assert.equal((await x.server("GET", `/api/wallet/${p}?before=${encodeURIComponent("' OR 1=1")}`)).status, 400);
  }
  assert.equal((await x.server("GET", "/api/wallet/ledger?kind=xx")).status, 400);
});

test("PS06-8 帳本多給的欄位不會轉給畫面；畫面用純文字", async () => {
  const evil = { worker: { async fetch(r, env) {
    const resp = await hubWorker.fetch(r, env);
    if (!/\/v1\/wallet\/(ledger|mine)$/.test(new URL(r.url).pathname)) return resp;
    const row = { source: "entry", status: "pending_apply", name: "<img src=x onerror=1>", item: "<b>x</b>", account_id: "acct_x", owner_name: "王小明", url: "https://evil.example/", email: "a@b.c", exchanged_at: NOW, created_at: NOW, how_to_use: "" };
    return new Response(JSON.stringify({ ok: true, rows: [row, null, "x"], next_before: null, account_id: "acct_x" }), { status: 200, headers: { "content-type": "application/json" } });
  } } };
  const w = await setup(evil);
  for (const p of ["ledger", "mine"]) {
    const r = await w.server("GET", `/api/wallet/${p}`);
    assert.equal(/acct_x|王小明|evil|a@b\.c/.test(JSON.stringify(r.data)), false, p);
    assert.equal(r.data.rows.length, 1);
  }
  await tab(w, "mine");
  assert.ok(text(w.need("vouchers")).includes("<img src=x onerror=1>"), "當文字畫");
  assert.deepEqual(w.need("vouchers").all(isLink).map((a) => a.href), ["https://card.anangeo.com/"]);
  assert.equal(/innerHTML|insertAdjacentHTML|outerHTML/.test(read("wallet/wallet.js")), false);
});

test("PS06-9 登出或登入過期就把明細與券清掉；登出後才回來的資料也不會畫上去", async () => {
  const w = await setup();
  await credit(w, 7, { note: "甲的紀錄" });
  await w.confirm(/歌詞多寫/);
  await tab(w, "ledger");
  assert.ok(items(w, "ledger").length > 0);
  await tab(w, "mine");
  assert.equal(items(w, "vouchers").length, 1);
  w.log.hold = /^\/ledger/;
  await tab(w, "ledger");
  await kind(w, /^拿到$/);
  w.need("btn-logout").fire("click");
  await w.settle();
  assert.equal(w.need("ledger").children.length + w.need("vouchers").children.length, 0);
  w.log.held.forEach((r) => r());
  await w.settle();
  assert.equal(w.need("ledger").children.length, 0);
  assert.equal(w.need("ledger-more").hidden, true);

  const e = await setup();
  for (let i = 0; i < 30; i += 1) await credit(e, 1, { note: "乙的紀錄" });
  await tab(e, "ledger");
  await e.server("POST", "/api/wallet/logout", "{}");
  await more(e, "ledger-more");
  assert.equal(e.need("view-login").hidden, false);
  assert.equal(e.need("ledger").children.length, 0);
});

// ============ 開關與版面 ============
test("PS06-10 沒打開商店開關：舊畫面照舊，不打新的路徑；打開時沒點分頁也不會先讀", async () => {
  const off = await setup({ mode: "off" });
  for (const id of ["ledger-filters", "ledger-more", "mine-more"]) assert.equal(off.need(id).hidden, true, id);
  assert.equal(off.need("ledger").children.length, 1);
  assert.notEqual(text(off.need("h-vouchers")), "我換到的");
  // 舊畫面兌完點數券按「看點數明細」也不會跑去新的路徑、不會把舊明細清掉
  await tab(off, "ledger");
  assert.equal(off.need("ledger").children.length, 1);
  assert.equal(off.log.otherCalls.some((c) => /ledger|mine/.test(c)), false);
  const on = await setup();
  assert.equal(on.log.otherCalls.some((c) => /ledger|mine/.test(c)), false);
  assert.equal(text(on.need("h-vouchers")), "我換到的");
});

test("PS06-11 版面：字 20px 起、用 rem；沒有表情符號與禁字；帳戶編號不出現在前端", async () => {
  const html = read("wallet/index.html");
  const js = read("wallet/wallet.js");
  const styles = /\/\* ps-06[\s\S]*?ps-06 end \*\//.exec(html)?.[0] || "";
  assert.ok(styles.length > 100);
  for (const m of styles.matchAll(/font-size:\s*([\d.]+)rem/g)) assert.ok(Number(m[1]) >= 1.25, m[0]);
  assert.equal(/font-size:\s*[\d.]+px/.test(styles), false);
  const block = (js.match(/\/\/ ps-06\n[\s\S]*?\/\/ ps-06 end/g) || []).join("\n");
  assert.ok(block.length > 1500);
  for (const part of [styles, block]) {
    assert.equal(/\p{Extended_Pictographic}/u.test(part), false);
    assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|永久/.test(part), false);
  }
  assert.equal(/account_id|localStorage|sessionStorage/.test(js), false);
  assert.match(html, /id="ledger-more"[^>]*>再看更早的</);
});
