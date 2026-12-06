/**
 * ps-02：錢包成功畫面（計畫-points-shop.md 第 9 節 #2、5.3 節）
 * ① 點數券、用點數換券、名片券都出全螢幕成功畫面與兩顆按鈕
 * ② 「還差一步」不寫成功；重送同一張不重播動畫
 * ③ 斷線再連不會多扣（沿用既有識別鍵）
 *
 * 直接執行 wallet/wallet.js（小型模擬頁面），後面接真的 GEO 站程式＋真的 points-hub（記憶體資料庫），
 * 斷線用「送到了但回應遺失」「根本沒送到」兩種方式模擬，再去資料庫數扣了幾次。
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
const SECRET = "test-ps-02-secret";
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
  scrollIntoView() {}
  all(pred, out = []) {
    for (const c of this.children) { if (pred(c)) out.push(c); c.all(pred, out); }
    return out;
  }
}

const isBtn = (n) => n.tagName === "BUTTON";
const isLink = (n) => n.tagName === "A";

async function setup({ query = "", free = 0, paid = 0, historyLength = 1 } = {}) {
  const db = createD1(SCHEMA);
  const mails = [];
  const hubEnv = { DB: db, POINTS_HUB_SHARED_SECRET: SECRET, TEST_NOW_SEC: NOW, EMAIL_SENDER: async (m) => { mails.push(m); return { ok: true, id: "m" }; } };
  const geoEnv = { POINTS_HUB: { fetch: (r) => hubWorker.fetch(r, hubEnv) }, POINTS_HUB_SHARED_SECRET: SECRET, TEST_NOW_SEC: NOW };
  let cookie = "";
  const server = async (method, path, body) => {
    const headers = new Headers({ Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) });
    if (method !== "GET") headers.set("Content-Type", "application/json");
    const resp = await geoWorker.fetch(new Request(ORIGIN + path, { method, headers, body: method === "GET" ? undefined : body }), geoEnv);
    const sc = resp.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    return { status: resp.status, data: await resp.json() };
  };
  const email = "ps02@example.com";
  await server("POST", "/api/wallet/otp/request", JSON.stringify({ email }));
  const ver = await server("POST", "/api/wallet/otp/verify", JSON.stringify({ email, otp_code: mails[0].otpCode }));
  assert.equal(ver.status, 200, JSON.stringify(ver.data));
  db.raw.prepare("UPDATE point_accounts SET free_points = free_points + ?, paid_points = paid_points + ?").run(free, paid);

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
    itemButton: (re) => need("items").all(isBtn).find((b) => re.test(b.textContent)),
    async exchange() {
      w.itemButton(/^用 15 點換/).fire("click");
      w.itemButton(/^確定/).fire("click");
      await settle();
    },
    async issue(voucherType, pointsAmount) {
      const r = await issueVoucher(db, { voucherType, pointsAmount, issuedFromAdmin: "anangeo_admin", issuedBy: "t", recipientNote: "ps-02", nowSec: NOW });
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

const labels = (w) => w.actions().map((n) => n.textContent);
const TWO = ["回到剛才的地方", "逛點數商店"];

// ============ ① 成功畫面 ============
test("PS02-1 用點數換券：全螢幕兌換成功、券號可複製、在哪裡用、扣哪一池剩多少、幾點幾分、兩顆按鈕", async () => {
  const w = await setup({ query: "?from=song" });
  assert.equal(w.panel().hidden, true, "還沒兌換時不出現");
  await w.exchange();
  assert.equal(w.open(), true, "換好要出全螢幕畫面");
  assert.equal(w.title(), "兌換成功");
  assert.match(w.need("done-name").textContent, /^歌詞多寫.*3 次/, "品名照帳本品項表");
  const code = w.db.raw.prepare("SELECT code_hash FROM vip_vouchers").get() && (await w.server("GET", "/api/wallet/me")).data.vouchers[0].code;
  assert.ok(w.lines().some((l) => l.includes("已生效") && l.includes(code)), w.text());
  assert.match(w.text(), /在哪裡用：.*確認歌詞/);
  assert.match(w.text(), /扣回饋點 15，還剩 15 點/);
  const tp = new Date((NOW + 8 * 3600) * 1000).toISOString();
  assert.ok(w.text().includes(`${tp.slice(5, 7)}/${tp.slice(8, 10)} ${tp.slice(11, 16)}，明細查得到`), `台北時間 ${tp}：${w.text()}`);
  assert.deepEqual(labels(w), TWO);
  assert.equal(w.played(), true);

  need(w, "done-lines").all(isBtn).find((b) => /複製/.test(b.textContent)).fire("click");
  await w.settle();
  assert.deepEqual(w.log.copied, [code]);

  w.action(/逛點數商店/).fire("click");
  assert.equal(w.open(), false);
  await w.exchange();
  w.action(/回到剛才的地方/).fire("click");
  assert.deepEqual(w.log.assigned, ["https://www.cccnan.art/work/song/my/"]);
});
function need(w, id) { return w.need(id); }

test("PS02-1b 回饋點不夠、混扣創作點：兩池各扣多少、各剩多少都寫清楚", async () => {
  const w = await setup({ free: -20, paid: 100 }); // 10 回饋＋100 創作
  await w.exchange();
  assert.match(w.text(), /扣回饋點 10、創作點 5，還剩回饋點 0、創作點 95/);
  assert.deepEqual(w.balance(), [0, 95]);
});

test("PS02-2 點數券：寫幾點放進哪一池；重送同一張寫「這張你已經兌過了」、不重播動畫、不多給點", async () => {
  for (const [type, pool] of [["grant_free_points", "回饋點"], ["grant_paid_points", "創作點"]]) {
    const w = await setup();
    const code = await w.issue(type, 120);
    await w.enter(code);
    assert.equal(w.title(), "兌換成功");
    assert.ok(w.text().includes(`120 點已放進${pool}`), w.text());
    assert.match(w.text(), /明細查得到/);
    assert.deepEqual(labels(w), TWO);
    assert.equal(w.played(), true);
    const after = w.balance();

    w.action(/逛點數商店/).fire("click");
    await w.enter(code);
    assert.equal(w.open(), true);
    assert.equal(w.title(), "這張你已經兌過了");
    assert.equal(w.played(), false, "重送不重播");
    assert.equal(/兌換成功/.test(w.text()), false);
    assert.equal(/已放進/.test(w.text()), false, "重送不可寫得像又入一次點");
    assert.deepEqual(w.balance(), after);
    assert.deepEqual(labels(w), TWO);
  }
});

test("PS02-3 名片券：出成功畫面、兩顆按鈕，另有「去名片套用」主按鈕；不謊稱明細查得到；重送不重播但按鈕還在", async () => {
  const w = await setup({ query: "?from=namecard&card=xia-duo2" });
  const code = await w.issue("namecard_pro_30d");
  await w.enter(code);
  assert.equal(w.title(), "兌換成功");
  assert.match(w.text(), /名片專業版 30 天/);
  assert.match(w.text(), /在哪裡用：/);
  assert.equal(/明細查得到/.test(w.text()), false, "名片券不會進點數明細");
  for (const t of TWO) w.action(new RegExp(t));
  const go = w.action(/去名片套用/);
  assert.equal(new URL(go.href).origin, "https://card.anangeo.com");
  assert.match(go.className, /btn-primary/);
  assert.equal(w.actions().filter((n) => /btn-primary/.test(n.className)).length, 1, "一頁一個主要動作");
  assert.equal(w.played(), true);
  w.action(/回到剛才的地方/).fire("click");
  assert.deepEqual(w.log.assigned, ["https://card.anangeo.com/c/xia-duo2"]);

  w.action(/逛點數商店/).fire("click");
  await w.enter(code);
  assert.equal(w.title(), "這張你已經兌過了");
  assert.equal(w.played(), false);
  w.action(/去名片套用/);
});

// ============ ② 還差一步 ============
test("PS02-4 還差一步的券：標題「這張券可以用」、主按鈕是下一步，畫面任何地方都不寫兌換成功、不播動畫、券沒被用掉", async () => {
  for (const [type, host] of [["song_590_free", "www.cccnan.art"], ["lyrics_3x", "www.cccnan.art"], ["geo_trial_14d", "line.me"]]) {
    const w = await setup();
    const code = await w.issue(type);
    for (const round of [1, 2]) {
      await w.enter(code);
      assert.equal(w.title(), "這張券可以用", `${type} 第 ${round} 次`);
      const everything = Object.values(w.byId).map((n) => n.textContent).join("\n");
      assert.equal(/兌換成功|換好了/.test(everything), false, type);
      assert.equal(/明細查得到/.test(w.text()), false);
      assert.equal(w.played(), false, type);
      const primary = w.actions().filter((n) => /btn-primary/.test(n.className));
      assert.equal(primary.length, 1);
      assert.equal(new URL(primary[0].href).host, host);
      for (const t of TWO) w.action(new RegExp(t));
      assert.equal(w.db.raw.prepare("SELECT status FROM vip_vouchers").get().status, "active");
      w.action(/逛點數商店/).fire("click");
    }
  }
});

// ============ ③ 斷線再連不多扣 ============
test("PS02-5 換券時送到了但回應遺失：寫還在確認請不要重按，自動用同一把識別鍵查一次，只扣一次、出成功畫面", async () => {
  const w = await setup();
  w.log.faults = [LOST];
  await w.exchange();
  assert.equal(w.open(), true);
  assert.equal(w.title(), "還在確認");
  assert.match(w.text(), /請不要重按/);
  assert.equal(w.actions().length, 0, "確認中沒有可以按的按鈕");
  assert.equal(w.need("btn-back").disabled, true);
  w.need("form-voucher").fire("submit");
  w.itemButton(/確定|換/)?.fire("click");
  await w.settle();
  assert.equal(w.log.posts.length, 1, "確認中不會再送別的");
  await w.runTimers();
  assert.equal(w.title(), "兌換成功");
  assert.equal(w.played(), true, "這是第一次看到結果");
  assert.equal(w.keys().length, 2);
  assert.equal(new Set(w.keys()).size, 1, "查的時候用同一把鍵");
  assert.equal(w.spends(), 1);
  assert.equal(w.coupons(), 1);
  assert.deepEqual(w.balance(), [15, 0]);
  assert.equal(w.need("btn-back").disabled, false);

  // 之後真的再換一張，要換新鍵
  w.action(/逛點數商店/).fire("click");
  await w.exchange();
  assert.equal(new Set(w.keys()).size, 2);
  assert.equal(w.spends(), 2);
});

test("PS02-5b 瀏覽器自己重送同一個請求：帳本只扣一次，本人第一次看到結果所以是兌換成功", async () => {
  const w = await setup();
  w.log.faults = [TWICE];
  await w.exchange();
  assert.equal(w.title(), "兌換成功");
  assert.equal(w.spends(), 1);
  assert.equal(w.coupons(), 1);
  assert.deepEqual(w.balance(), [15, 0]);
});

test("PS02-6 連兩次斷線：說不確定、可再確認；再確認、或回錢包再按同品項，都是同一把鍵，最後只扣一次", async () => {
  for (const [f1, f2] of [[LOST, DOWN], [DOWN, DOWN], [DOWN, LOST], [LOST, LOST]]) {
    for (const path of ["panel", "item"]) {
      const w = await setup();
      w.log.faults = [f1, f2];
      await w.exchange();
      await w.runTimers();
      assert.match(w.title(), /不確定/, `${f1},${f2}`);
      assert.equal(/兌換成功/.test(w.text()), false);
      assert.match(w.text(), /不會重複扣/);
      assert.equal(/再試一次/.test(w.text()), false, "不可一邊叫人別重按、一邊叫人再試");
      assert.equal(w.log.posts.length, 2, "只自動查一次，不會一直送");
      await w.runTimers();
      assert.equal(w.log.posts.length, 2);
      if (path === "panel") {
        w.action(/再確認一次/).fire("click");
        await w.settle();
      } else {
        w.action(/先回錢包/).fire("click");
        await w.settle();
        assert.equal(w.open(), false);
        await w.exchange();
      }
      assert.equal(w.title(), "兌換成功", `${f1},${f2},${path}`);
      assert.equal(new Set(w.keys()).size, 1);
      assert.equal(w.spends(), 1, `${f1},${f2},${path}`);
      assert.equal(w.coupons(), 1);
      assert.deepEqual(w.balance(), [15, 0]);
    }
  }
});

test("PS02-7 輸入券號時斷線：自動查一次，點數只入一次；查到已兌就說兌好了、不重播", async () => {
  const w = await setup();
  const code = await w.issue("grant_free_points", 120);
  w.log.faults = [LOST];
  await w.enter(code);
  assert.equal(w.title(), "還在確認");
  await w.runTimers();
  assert.deepEqual(w.balance(), [150, 0]);
  assert.equal(w.title(), "這張券已經兌好了");
  assert.equal(w.played(), false);

  const d = await setup();
  const code2 = await d.issue("grant_free_points", 120);
  d.log.faults = [DOWN];
  await d.enter(code2);
  await d.runTimers();
  assert.equal(d.title(), "兌換成功");
  assert.deepEqual(d.balance(), [150, 0]);

  const e = await setup();
  const code3 = await e.issue("grant_free_points", 120);
  e.log.faults = [LOST, DOWN];
  await e.enter(code3);
  await e.runTimers();
  assert.match(e.title(), /不確定/);
  assert.match(e.text(), /不會重複/);
  e.action(/再確認一次/).fire("click");
  await e.settle();
  assert.equal(e.title(), "這張券已經兌好了");
  assert.deepEqual(e.balance(), [150, 0]);
});

test("PS02-8 分不清有沒有扣到的回應，一律不換新鍵：帳本衝突、餘額不足（上一筆其實扣了）、網路登入頁、伺服器錯誤", async () => {
  const html200 = { status: 200, html: true };
  const html403 = { status: 403, html: true };
  const conflict = { status: 409, data: { ok: false, code: "CONCURRENT_CONFLICT", error: "x" } };
  const poor = { status: 409, data: { ok: false, code: "INSUFFICIENT_TOTAL_POINTS", error: "點數總餘額不足" } };
  const e500 = { status: 500, data: { ok: false, code: "X", error: "x" } };
  for (const [name, faults] of Object.entries({
    "衝突": [conflict], "200 網頁": [html200], "403 網頁": [html403], "500": [e500],
    "遺失後回餘額不足": [LOST, poor], "遺失後回衝突": [LOST, conflict], "遺失後 403 網頁": [LOST, html403],
  })) {
    const w = await setup();
    w.log.faults = [...faults];
    await w.exchange();
    await w.runTimers();
    if (w.open() && w.title() !== "兌換成功") w.action(/先回錢包/).fire("click");
    if (!w.spends() || w.title() !== "兌換成功") await w.exchange();
    assert.equal(new Set(w.keys()).size, 1, name);
    assert.equal(w.spends(), 1, name);
    assert.equal(w.coupons(), 1, name);
  }
  // 一開始就明確被拒：寫清楚沒扣、不出成功畫面
  const w = await setup();
  w.log.faults = [poor];
  await w.exchange();
  assert.equal(w.open(), false);
  assert.match(w.need("notice").textContent, /不足/);
  await w.exchange();
  assert.equal(new Set(w.keys()).size, 2);
});

test("PS02-9 點數已扣但券還沒發好（伺服器明說）：照實寫、再確認用同一把鍵補回同一張", async () => {
  const w = await setup();
  const pending = { status: 502, data: { ok: false, code: "VOUCHER_ISSUE_PENDING", error: "點數已扣，券稍後會出現在「我的券」。", points_spent: 15 } };
  w.log.faults = [pending, pending];
  await w.exchange();
  await w.runTimers();
  assert.equal(/兌換成功/.test(w.text()), false);
  assert.match(w.text(), /點數已扣/);
  w.action(/再確認一次/).fire("click");
  await w.settle();
  assert.equal(w.title(), "兌換成功");
  assert.equal(new Set(w.keys()).size, 1);
  assert.equal(w.spends(), 1);
});

test("PS02-10 換好之後讀不到錢包也照樣出成功畫面（不因此重送）；登出、離開頁面都收掉畫面並清掉券號", async () => {
  const w = await setup();
  w.log.meDown = true;
  await w.exchange();
  assert.equal(w.title(), "兌換成功");
  assert.match(w.text(), /扣 15 點，還剩 15 點/);
  assert.equal(w.log.posts.length, 1);
  const code = /VIP-[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(w.text())[0];
  w.log.meDown = false;
  for (const fn of w.winListeners.pagehide) fn();
  assert.equal(w.open(), false, "按上一頁回來不會再跳成功畫面");
  w.need("btn-logout").fire("click");
  await w.settle();
  assert.equal(w.text().includes(code), false, "登出後畫面裡不留券號");

  // 沒有上一頁：回到剛才的地方 → 可以關掉這頁了（成功畫面不會蓋在上面）
  const c = await setup({ historyLength: 1 });
  await c.exchange();
  c.action(/回到剛才的地方/).fire("click");
  assert.equal(c.need("close-panel").hidden, false);
  assert.equal(c.open(), false);
});

test("PS02-11 版面：標題 34px、打勾 0.6 秒且尊重減少動態、全螢幕可捲動並避開安全區、是對話框；不推播不寄信、無表情符號禁字", async () => {
  const html = read("wallet/index.html");
  const js = read("wallet/wallet.js");
  const tag = /<section id="done-panel"[^>]*>/.exec(html)?.[0] || "";
  assert.match(tag, /role="dialog"/);
  assert.match(tag, /aria-modal="true"/);
  assert.match(tag, /aria-labelledby="done-title"/);
  const css = /\.done-panel\s*\{[^}]*\}/.exec(html)?.[0] || "";
  assert.match(css, /position:\s*fixed/);
  assert.match(css, /inset:\s*0/);
  assert.match(css, /overflow-y:\s*auto/);
  assert.match(html, /\.done-panel h2\s*\{[^}]*font-size:\s*2\.125rem/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(html, /\.is-play[^{]*\{[^}]*animation:[^;}]*0?\.6s/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\)/);
  const part = /<section id="done-panel"[\s\S]*?<\/section>/.exec(html)[0];
  assert.equal(/\p{Extended_Pictographic}/u.test(part), false);
  const block = (js.match(/\/\/ ps-02\n[\s\S]*?\/\/ ps-02 end/g) || []).join("\n");
  assert.ok(block.length > 500);
  assert.equal(/\p{Extended_Pictographic}/u.test(block), false);
  assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時/.test(block + part), false);

  const w = await setup();
  await w.enter(await w.issue("namecard_pro_30d"));
  assert.ok(w.log.otherCalls.every((c) => c === "GET /me"), `成功後只重讀錢包：${w.log.otherCalls}`);
});
