/**
 * ps-05：商店頁（計畫-points-shop.md 第 9 節 #5、5.1、5.2、第 6 節）
 * ① 改 catalog 一個名稱，畫面跟著變
 * ② 夠／不夠／即將開放／帶你去用四種卡正確（另有說明卡、凍結帳戶）
 * ③ 字級與按鈕的寫法（真瀏覽器的兩種尺寸截圖另附在交件夾）
 *
 * 直接執行 wallet/wallet.js（小型模擬頁面），後面接真的 GEO 站程式＋真的 points-hub（記憶體資料庫）。
 */

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
const SECRET = "test-ps-05-secret";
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
  const email = "ps05@example.com";
  await server("POST", "/api/wallet/otp/request", JSON.stringify({ email }));
  const ver = await server("POST", "/api/wallet/otp/verify", JSON.stringify({ email, otp_code: mails[0].otpCode }));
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
    if (log.meDown && route === "/me") throw new TypeError("network");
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
    db, log, byId, need, settle, server, winListeners,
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
      const r = await issueVoucher(db, { voucherType, pointsAmount, issuedFromAdmin: "anangeo_admin", issuedBy: "t", recipientNote: "ps-05", nowSec: NOW });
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

// ============ 轉送與開關 ============
test("PS05-1 SHOP_MODE=on 才轉送 shop，內容照帳本、不含隱藏項與網址；沒開或帳本還沒給就沒有 shop，舊畫面照舊", async () => {
  const w = await setup();
  const me = (await w.server("GET", "/api/wallet/me")).data;
  assert.deepEqual(me.shop.map((s) => s.sku_code), ["lyrics_3x", "geo_competitor_pk", "song_extend_1y", "geo_extra_5_posters", "geo_pain_bank_30", "geo_trial_14d", "song_instrumental", "order_discount_120"]);
  assert.equal(/https?:|account_id/.test(JSON.stringify(me.shop)), false);
  const trial = me.shop.find((s) => s.sku_code === "geo_trial_14d");
  assert.deepEqual([trial.cost, trial.short_by, trial.blocked_reason, trial.after_balance], [200, 15, "insufficient_points", null]);
  assert.deepEqual(me.shop[0].after_balance, { free_points: 170, paid_points: 0 });
  assert.equal(me.items.length, 2, "舊 items 照留");
  assert.equal(w.need("view-wallet").getAttribute("data-tab"), "shop");

  for (const mode of [null, "", "off", "ON ", "true"]) {
    const off = await setup({ mode });
    assert.equal("shop" in (await off.server("GET", "/api/wallet/me")).data, false, `SHOP_MODE=${mode}`);
    assert.equal(off.need("shop-bar").hidden, true);
    assert.equal(off.need("shop-tabs").hidden, true);
    assert.equal(/is-shop/.test(off.need("view-wallet").className), false);
    assert.ok(off.need("items").all(isBtn).some((b) => /^用 15 點換/.test(b.textContent)), "舊畫面照舊能換");
    assert.equal(off.cards().length, 0);
  }
  // 帳本還沒部署（沒有 shop）：當成沒開
  const oldHub = await setup({ worker: { async fetch(r, env) {
    const resp = await hubWorker.fetch(r, env);
    if (!new URL(r.url).pathname.endsWith("/v1/wallet/view")) return resp;
    const data = await resp.json(); delete data.shop;
    return new Response(JSON.stringify(data), { status: resp.status, headers: { "content-type": "application/json" } });
  } } });
  assert.equal("shop" in (await oldHub.server("GET", "/api/wallet/me")).data, false);
  assert.equal(oldHub.cards().length, 0);
  // 帳本就算多給隱藏項、網址或別的欄位，也不會轉送到畫面
  const leaky = await setup({ worker: { async fetch(r, env) {
    const resp = await hubWorker.fetch(r, env);
    if (!new URL(r.url).pathname.endsWith("/v1/wallet/view")) return resp;
    const data = await resp.json();
    data.shop[0].mode = "hidden"; data.shop[1].url = "https://evil.example/"; data.shop[1].account_id = "acct_x";
    return new Response(JSON.stringify(data), { status: resp.status, headers: { "content-type": "application/json" } });
  } } });
  const leakyShop = (await leaky.server("GET", "/api/wallet/me")).data.shop;
  assert.equal(leakyShop.length, 7);
  assert.equal(/evil|acct_x/.test(JSON.stringify(leakyShop)), false);
});

test("PS05-2 ①改 catalog 的名稱、說明、點數、順序、放法，畫面跟著變（帳本程式的臨時複本，前端一個字沒改）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ps05-hub-"));
  try {
    cpSync(`${HUB_ROOT}/src`, join(dir, "src"), { recursive: true });
    cpSync(`${HUB_ROOT}/package.json`, join(dir, "package.json"));
    const file = join(dir, "src/catalog.js");
    let src = readFileSync(file, "utf8");
    const swap = (a, b) => { assert.ok(src.includes(a), a); src = src.replace(a, b); };
    swap("name: '歌詞多寫／重寫 3 次額度',\n    cost: 15,", "name: '改歌詞加開三回',\n    cost: 17,");
    swap("plain_desc: '歌詞不滿意，再改 3 次。'", "plain_desc: '測試說明甲乙丙。'");
    swap("mode: 'soon'", "mode: 'hidden'");
    swap("sort: 80,", "sort: 1,");
    writeFileSync(file, src);
    const { default: worker } = await import(`${dir}/src/worker.js`);
    const w = await setup({ worker });
    const all = w.cards().map(text);
    assert.equal(all.length, 7, "改成隱藏的不出現");
    assert.match(all[0], /訂單點數折抵/, "順序照 sort");
    assert.equal(all.some((t) => t.includes("歌詞多寫")), false);
    const c = text(w.card(/改歌詞加開三回/));
    assert.match(c, /17 點/);
    assert.match(c, /測試說明甲乙丙/);
    assert.match(c, /換完剩 168 點/);
    const s = await w.openSheet(/改歌詞加開三回/);
    assert.match(text(s), /用 17 點換「改歌詞加開三回」/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ============ ② 四種卡 ============
test("PS05-3 夠：寫你有幾點、換完剩幾點，一顆兌換鈕；有創作點時兩池分開寫", async () => {
  const w = await setup();
  const c = w.card(/歌詞多寫/);
  assert.match(text(c), /15 點/);
  assert.match(text(c), /你有 185 點，換完剩 170 點/);
  assert.match(text(c), /在哪裡用：做歌「確認歌詞」那一頁/);
  assert.deepEqual(w.controls(c).map(text), ["用 15 點換"]);
  assert.equal(w.controls(c)[0].disabled, false);

  const mix = await setup({ points: [10, 100] });
  assert.match(text(mix.card(/歌詞多寫/)), /你有回饋點 10、創作點 100，換完剩回饋點 0、創作點 95/);
});

test("PS05-4 不夠：看得到還差幾點，沒有兌換鈕，按「看怎麼拿點」出推薦與任務說明，不賣點數；帶你去用的品項不夠也一樣", async () => {
  const w = await setup();
  const c = w.card(/14 天/);
  assert.match(text(c), /還差 15 點/);
  assert.equal(/換完剩/.test(text(c)), false);
  const bar = c.all((n) => n.tagName === "PROGRESS")[0];
  assert.deepEqual([Number(bar.value), Number(bar.max)], [185, 200]);
  assert.deepEqual(w.controls(c).map(text), ["看怎麼拿點"]);
  w.controls(c)[0].fire("click");
  await w.settle();
  assert.equal(w.need("earn-panel").open, true);
  w.need("btn-earn-close").fire("click");
  assert.equal(w.need("earn-panel").open, false);
  assert.equal(w.log.posts.length, 0);
  const panel = /<dialog id="earn-panel"[\s\S]*?<\/dialog>/.exec(read("wallet/index.html"))[0];
  assert.match(panel, /推薦/);
  assert.match(panel, /任務/);
  assert.equal(/買點|購買|加值|儲值|付款買/.test(panel), false);

  const poor = await setup({ points: [0, 0] });
  for (const re of [/歌詞多寫/, /延長保存/, /進階健檢比對/, /加開 5 張/, /30 題/, /14 天/]) {
    assert.deepEqual(poor.controls(poor.card(re)).map(text), ["看怎麼拿點"], String(re));
  }
  assert.match(text(poor.card(/加開 5 張/)), /還差 30 點/);
});

test("PS05-5 即將開放：一顆按不下去的鈕、沒有換完剩；說明卡：沒有任何按鈕、寫 1～120 點；把所有按得到的都按過也不會送出扣點", async () => {
  const w = await setup({ points: [9000, 9000] });
  const soon = w.card(/純伴奏/);
  assert.match(text(soon), /60 點/);
  const btn = w.controls(soon);
  assert.deepEqual(btn.map(text), ["即將開放"]);
  assert.equal(btn[0].disabled, true);
  assert.equal(/換完剩|還差/.test(text(soon)), false);

  const info = w.card(/訂單點數折抵/);
  assert.match(text(info), /1～120 點/);
  assert.match(text(info), /每張訂單最多折抵 120 點/);
  assert.equal(w.controls(info).length, 0, "說明卡沒有兌換鈕");
  assert.equal(/現在不能換|換完剩/.test(text(info)), false, "說明卡只講怎麼用");
  for (const c of [soon, info]) for (const b of w.controls(c)) b.fire("click");
  await w.settle();
  assert.equal(w.sheet(), null);
  assert.equal(w.log.posts.length, 0);
  // 處理中解除後，即將開放的鈕還是按不下去
  await w.confirm(/歌詞多寫/);
  assert.equal(w.controls(w.card(/純伴奏/))[0].disabled, true);
});

test("PS05-6 帶你去用：只有一個連結、寫去哪裡用幾點換，網址固定；帳本給的不是認得的代號就沒有連結，也不會在錢包扣點", async () => {
  const w = await setup();
  for (const [re, label, url] of [
    [/加開 5 張/, "去 GEO LINE 用 30 點換", /^https:\/\/line\.me\/R\/oaMessage\/%40954pwtpz\/\?/],
    [/30 題/, "去 GEO LINE 用 30 點換", /^https:\/\/line\.me\/R\/oaMessage\/%40954pwtpz\/\?/],
    [/延長保存/, "去做歌站用 30 點換", /^https:\/\/www\.cccnan\.art\/work\/song\/my\/$/],
    [/進階健檢比對/, "去 GEO 網站的健檢區用 20 點換", /^https:\/\/anangeo\.com\/#live-check$/],
  ]) {
    const c = w.card(re);
    const list = w.controls(c);
    assert.deepEqual(list.map(text), [label]);
    assert.equal(list[0].tagName, "A");
    assert.match(list[0].href, url);
    assert.equal(list[0].rel, "noopener");
    assert.match(text(c), /換完剩/);
  }
  assert.match(text(w.card(/加開 5 張/)), /要在 GEO LINE 選你的店/);
  assert.match(text(w.card(/30 題/)), /換過的店不能再換一次/);

  for (const bad of ["https://evil.example/", "javascript:alert(1)", "__proto__", "constructor", "toString", "", null, "geo_line "]) {
    const t = await setup({ tamper: (d) => { for (const s of d.shop) { s.go_target = bad; s.url = "https://evil.example/"; } } });
    const c = t.card(/加開 5 張/);
    assert.equal(t.controls(c).length, 0, String(bad));
  }
});

test("PS05-7 凍結的帳戶、不認得的放法或原因：都沒有可以按的兌換鈕（先看 blocked_reason，不看 affordable）", async () => {
  const f = await setup({ points: [9000, 0], status: "frozen" });
  for (const re of [/歌詞多寫/, /14 天/, /加開 5 張/]) {
    assert.equal(f.controls(f.card(re)).length, 0, String(re));
    assert.match(text(f.card(re)), /找阿男/);
  }
  const odd = await setup({ tamper: (d) => { d.shop[0].blocked_reason = "limit_reached"; d.shop[0].affordable = true; d.shop[1].mode = "hidden"; d.shop[2].mode = "whatever"; } });
  assert.equal(odd.controls(odd.card(/歌詞多寫/)).length, 0);
  assert.match(text(odd.card(/歌詞多寫/)), /現在不能換/);
  assert.equal(odd.cards().length, 6, "隱藏與不認得的放法不畫");
});

// ============ 確認卡 ============
test("PS05-8 確認卡：扣哪一池、換完剩、在哪裡用、期限、不能退；再想想不送出；確定換只送一次、價格不由畫面決定", async () => {
  const w = await setup({ points: [10, 100] });
  let s = await w.openSheet(/歌詞多寫/);
  assert.equal(s.open, true, "用原生對話框，後面按不到");
  const t = text(s);
  assert.match(t, /用 15 點換「歌詞多寫／重寫 3 次額度」/);
  assert.match(t, /扣：回饋點 10、創作點 5/);
  assert.match(t, /換完剩：回饋點 0、創作點 95/);
  assert.match(t, /在哪裡用：做歌「確認歌詞」那一頁/);
  const d = new Date((NOW + 90 * 86400 + 8 * 3600) * 1000).toISOString();
  assert.ok(t.includes(`${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)} 前用完`), t);
  assert.match(t, /不能退回點數、不能換現金、不能轉給別人/);
  assert.equal(/還有 1 張沒用/.test(t), false);
  assert.deepEqual(s.all(isBtn).map(text), ["再想想", "確定換"]);
  s.all(isBtn)[0].fire("click");
  await w.settle();
  assert.equal(w.sheet(), null);
  assert.equal(w.log.posts.length, 0);

  s = await w.openSheet(/歌詞多寫/);
  const yes = s.all(isBtn)[1];
  yes.fire("click");
  for (const fn of yes.listeners.click) fn({ preventDefault() {} }); // 連按
  assert.equal(w.need("btn-back").disabled, true);
  await w.settle();
  assert.equal(w.log.posts.length, 1);
  assert.deepEqual(Object.keys(w.log.posts[0].body).sort(), ["idempotency_key", "sku_code"]);
  assert.equal(w.title(), "兌換成功");
  assert.equal(w.sheet(), null, "成功畫面不會被確認卡蓋住");
  assert.deepEqual(w.balance(), [0, 95]);
  assert.equal(w.need("bar-paid").textContent, "95", "上方餘額跟著變");

  // 已有一張沒用的：先講，還是可以換
  w.action(/逛點數商店/).fire("click");
  s = await w.openSheet(/歌詞多寫/);
  assert.match(text(s), /你還有 1 張沒用，要再換一張嗎？/);
  s.all(isBtn).find((b) => /^確定/.test(b.textContent)).fire("click");
  await w.settle();
  assert.equal(w.spends(), 2);
  assert.equal(new Set(w.keys()).size, 2);
});

test("PS05-9 商店裡斷線一樣不會多扣：遺失、沒送到、瀏覽器重送、帳本衝突，同一把鍵只扣一次；確認卡會寫接著確認", async () => {
  const conflict = { status: 409, data: { ok: false, code: "CONCURRENT_CONFLICT", error: "x" } };
  for (const faults of [[LOST], [DOWN], [TWICE], [conflict], [LOST, conflict], [LOST, DOWN], [DOWN, LOST]]) {
    const w = await setup();
    w.log.faults = [...faults];
    await w.confirm(/歌詞多寫/);
    assert.equal(w.sheet(), null);
    await w.runTimers();
    if (w.title() !== "兌換成功") {
      w.action(/先回錢包/).fire("click");
      await w.settle();
      const s = await w.openSheet(/歌詞多寫/);
      assert.match(text(s), /上一筆還不確定/);
      s.all(isBtn).find((b) => /^確定/.test(b.textContent)).fire("click");
      await w.settle();
    }
    assert.equal(w.title(), "兌換成功", JSON.stringify(faults));
    assert.equal(new Set(w.keys()).size, 1);
    assert.equal(w.spends(), 1, JSON.stringify(faults));
    assert.equal(w.coupons(), 1);
    assert.deepEqual(w.balance(), [170, 0]);
  }
  // 明確被拒：確認卡收掉、寫原因、不扣
  const w = await setup();
  w.log.faults = [{ status: 400, data: { ok: false, code: "WALLET_SKU_NOT_ALLOWED", error: "這個項目還沒開放，沒有扣點" } }];
  await w.confirm(/歌詞多寫/);
  assert.equal(w.sheet(), null);
  assert.match(w.need("notice").textContent, /沒有扣點/);
  assert.equal(w.spends(), 0);
  // 登入過期：確認卡收掉，回登入頁
  const e = await setup();
  const s = await e.openSheet(/歌詞多寫/);
  await e.server("POST", "/api/wallet/logout", "{}");
  s.all(isBtn)[1].fire("click");
  await e.settle();
  assert.equal(e.sheet(), null);
  assert.equal(e.need("view-login").hidden, false);
  assert.equal(e.spends(), 0);
});

// ============ 分頁與分類 ============
test("PS05-10 餘額常駐上方、三個分頁、四個分類；小秘書有品項才出現；#voucher 進來直接到券號；登出後回到商店", async () => {
  const w = await setup({ query: "#voucher" });
  assert.equal(w.need("shop-bar").hidden, false);
  assert.equal(w.need("bar-free").textContent, "185");
  assert.equal(w.need("bar-paid").textContent, "0");
  assert.equal(w.need("bar-expiring").hidden, true, "沒有快到期就不佔位置");
  assert.equal(w.need("h-entry").textContent, "有券號？");
  assert.equal(w.need("voucher").scrolled, 1);
  const tab = () => w.need("view-wallet").getAttribute("data-tab");
  assert.equal(tab(), "shop");
  for (const [id, name] of [["tab-mine", "mine"], ["tab-ledger", "ledger"], ["tab-shop", "shop"]]) {
    w.need(id).fire("click");
    assert.equal(tab(), name);
    for (const other of ["tab-shop", "tab-mine", "tab-ledger"]) assert.equal(w.need(other).getAttribute("aria-pressed"), String(other === id));
  }
  w.need("bar-detail").fire("click");
  assert.equal(tab(), "ledger");
  w.need("tab-shop").fire("click");

  const names = () => w.need("shop-filters").all(isBtn).map(text);
  assert.deepEqual(names(), ["全部", "歌", "名片", "GEO"]);
  w.filter(/^歌$/).fire("click");
  assert.deepEqual(w.cards().length, 4);
  assert.equal(w.filter(/^歌$/).getAttribute("aria-pressed"), "true");
  w.filter(/^GEO$/).fire("click");
  assert.deepEqual(w.cards().length, 4);
  w.filter(/^名片$/).fire("click");
  assert.equal(w.cards().length, 0);
  assert.match(w.need("items").textContent, /還沒有/);
  w.filter(/^全部$/).fire("click");
  assert.equal(w.cards().length, 8);

  // 從「我換到的」按到成功畫面的「逛點數商店」會回商店
  w.filter(/^歌$/).fire("click");
  await w.confirm(/歌詞多寫/);
  w.need("tab-mine").fire("click");
  w.action(/逛點數商店/).fire("click");
  assert.equal(tab(), "shop");
  w.need("tab-mine").fire("click");
  w.need("btn-logout").fire("click");
  await w.settle();
  assert.equal(tab(), "shop");

  const s = await setup({ tamper: (d) => { d.shop[7].tab = "secretary"; d.expiring.soon_notice = { text: "即將到期 30 點（2027/01/10）" }; } });
  assert.deepEqual(s.need("shop-filters").all(isBtn).map(text), ["全部", "歌", "名片", "GEO", "小秘書"]);
  assert.equal(s.need("bar-expiring").hidden, false);
  assert.match(s.need("bar-expiring").textContent, /30 點.*2027\/01\/10/);
});

test("PS05-11 看不到別人的：shop 與餘額只照登入的人算；沒登入拿不到", async () => {
  const a = await setup({ points: [185, 0] });
  const b = await setup({ points: [20, 0] });
  assert.equal((await b.server("GET", "/api/wallet/me?account_id=acct_x")).data.shop[0].after_balance.free_points, 5);
  assert.equal((await a.server("GET", "/api/wallet/me")).data.shop[0].after_balance.free_points, 170);
  await a.server("POST", "/api/wallet/logout", "{}");
  const out = await a.server("GET", "/api/wallet/me");
  assert.equal(out.status, 401);
  assert.equal("shop" in out.data, false);
});

test("PS05-12 ③版面：字 20px 起、鈕 56px 起、餘額常駐上方、確認卡從底部升起並避開安全區、尊重減少動態；無表情符號與禁字；價格不寫死在前端", async () => {
  const html = read("wallet/index.html");
  const js = read("wallet/wallet.js");
  const css = (sel) => { const m = new RegExp(`${sel.replace(/[.#]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(html); assert.ok(m, `缺樣式 ${sel}`); return m[1]; };
  assert.match(css(".shop-bar"), /position:\s*sticky/);
  assert.match(css(".shop-bar"), /top:\s*0/);
  assert.match(css(".sheet"), /position:\s*fixed/);
  assert.match(css(".sheet"), /safe-area-inset-bottom/);
  for (const sel of [".shop-tabs button", ".shop-filters button"]) assert.match(css(sel), /min-height:\s*56px/);
  const styles = /\/\* ps-05[\s\S]*?ps-05 end \*\//.exec(html)?.[0] || "";
  assert.ok(styles.length > 500);
  for (const m of styles.matchAll(/font-size:\s*([\d.]+)rem/g)) assert.ok(Number(m[1]) >= 1.25, m[0]);
  assert.equal(/font-size:\s*[\d.]+px/.test(styles), false, "用 rem 才會跟著手機字級放大");
  assert.match(styles, /prefers-reduced-motion: reduce/);
  const block = (js.match(/\/\/ ps-05\n[\s\S]*?\/\/ ps-05 end/g) || []).join("\n");
  assert.ok(block.length > 1500);
  for (const part of [styles, block, /<dialog id="earn-panel"[\s\S]*?<\/dialog>/.exec(html)[0]]) {
    assert.equal(/\p{Extended_Pictographic}/u.test(part), false);
    assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|永久/.test(part), false);
  }
  assert.equal(/lyrics_3x|geo_trial|song_instrumental|歌詞多寫|純伴奏/.test(js), false, "品項與價格不寫死在前端");
  assert.match(read("wrangler.jsonc"), /"SHOP_MODE":\s*"on"/);
});
