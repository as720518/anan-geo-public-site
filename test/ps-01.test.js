/**
 * ps-01：錢包中立外觀＋回去的按鈕（計畫-points-shop.md 第 9 節 #1）
 * ① 頁面與訊息除了 GEO 品項外沒有 GEO 字樣
 * ② from 五種代號各到對的地方，亂填網址一律不跳
 * ③ 名片券兌換後出現「去名片套用」（接真的 points-hub，記憶體資料庫）
 *
 * 畫面行為：用小型模擬頁面直接執行 wallet/wallet.js，不是只比對字串。
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { onRequest as walletApi } from "../functions/api/wallet.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");
const HUB_ROOT = resolve(GEO_ROOT, "../anan-points-hub");

const UA_WEB = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
const UA_LINE = `${UA_WEB} Line/15.8.0`;
const LIFF_CARD = "https://liff.line.me/2012818374-2qQkocoO/c/";

// ---------- 模擬頁面 ----------
class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this._text = "";
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this.children = []; this._text = String(v); }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type) {
    const ev = { preventDefault() {} };
    if (type === "click" && this.disabled) return;
    for (const fn of this.listeners[type] || []) fn(ev);
  }
  focus() {}
  scrollIntoView() {}
  all(pred, out = []) {
    for (const c of this.children) { if (pred(c)) out.push(c); c.all(pred, out); }
    return out;
  }
}

const ME_VIEW = {
  ok: true,
  account: { email_masked: "a***@example.com" },
  balance: { free_points: 185, paid_points: 0 },
  expiring: { lots: [], soon_points: 0, soon_days: 30 },
  referral: null, items: [], vouchers: [], ledger: [],
};

async function openWallet({ url = "https://anangeo.com/wallet/", ua = UA_WEB, historyLength = 1, liff, loggedIn = true, voucher } = {}) {
  const html = read("wallet/index.html");
  const byId = {};
  for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi)) {
    const node = new FakeNode(m[1]);
    node.hidden = /\shidden(\s|>|=)/.test(m[0]);
    byId[m[2]] = node;
  }
  const log = { assigned: [], back: 0, calls: [], timers: [], liffClosed: 0 };
  let session = loggedIn;
  const u = new URL(url);
  const location = { href: u.href, search: u.search, hash: u.hash, assign: (x) => log.assigned.push(String(x)), replace: (x) => log.assigned.push(String(x)) };
  const window = {
    location,
    history: { length: historyLength, back() { log.back += 1; } },
    navigator: { userAgent: ua },
    crypto: globalThis.crypto,
    listeners: {},
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
    ...(liff ? { liff: { isInClient: () => liff === true, closeWindow() { log.liffClosed += 1; } } } : {}),
  };
  const document = {
    visibilityState: "visible",
    getElementById: (id) => byId[id] || null,
    createElement: (t) => new FakeNode(t),
    createTextNode: (t) => { const n = new FakeNode("#text"); n._text = t; return n; },
    querySelectorAll: () => Object.values(byId).filter((n) => n.tagName === "BUTTON"),
  };
  const fetch = async (path, opts) => {
    log.calls.push([opts.method, path]);
    const json = (status, data) => ({ status, json: async () => data });
    if (path === "/api/wallet/me") return session ? json(200, ME_VIEW) : json(401, { ok: false });
    if (path === "/api/wallet/otp/request") return json(200, { ok: true });
    if (path === "/api/wallet/otp/verify") { session = true; return json(200, { ok: true }); }
    if (path === "/api/wallet/logout") { session = false; return json(200, { ok: true }); }
    if (path === "/api/wallet/voucher") return json(200, voucher);
    return json(404, {});
  };
  const ctx = vm.createContext({
    window, document, location, navigator: window.navigator, history: window.history, fetch, URL, URLSearchParams, console,
    setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return log.timers.length; },
    clearTimeout: (id) => { if (log.timers[id - 1]) log.timers[id - 1].fn = () => {}; },
  });
  vm.runInContext(read("wallet/wallet.js"), ctx);
  const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r)); };
  await settle();
  const need = (id) => { assert.ok(byId[id], `頁面缺 #${id}`); return byId[id]; };
  return {
    byId, log, window, document, settle, need,
    get label() { return need("btn-back").textContent; },
    async back() { need("btn-back").fire("click"); await settle(); },
    runTimers() { for (const t of log.timers.splice(0)) t.fn(); },
    async enter(code) { need("input-voucher").value = code; need("form-voucher").fire("submit"); await settle(); },
  };
}

// ---------- ① 中立外觀 ----------
test("PS01-1 錢包頁除了產品圖示外沒有 GEO 字樣；標題、分頁標題、圖示、共用一本點數都在", () => {
  const html = read("wallet/index.html");
  assert.match(html, /<title>阿男靈感點錢包<\/title>/);
  assert.match(html, /阿男靈感點錢包/);
  assert.match(html, /三個產品共用一本點數/);
  for (const p of ["song", "namecard", "geo"]) {
    assert.match(html, new RegExp(`<li[^>]*data-product="${p}"[^>]*>\\s*<svg`), `要有 ${p} 的線條圖示`);
  }
  // 3.1 指定的產品圖示標籤是唯一准許的 GEO
  const rest = html.replace(/<li[^>]*data-product="geo"[\s\S]*?<\/li>/, "");
  assert.equal(/GEO/.test(rest), false, "錢包頁不可再有 GEO 字樣");
  assert.equal(/回首頁/.test(html), false);
  assert.equal(/href="\/"/.test(html), false, "不可再連 GEO 首頁");

  // 分頁小圖示（<head> 的 icon 連結）被 geo-footer-1 的定版快照鎖住，交總經理裁定後再換
  const icon = /<span class="brand-name"><img src="(\/wallet\/[^"]+\.svg)"/.exec(html);
  assert.ok(icon, "頁首要用點數自己的圖示");
  assert.ok(existsSync(resolve(GEO_ROOT, `.${icon[1]}`)), `缺圖示檔 ${icon[1]}`);
});

test("PS01-2 前端文字：GEO 只剩『回到 GEO』這顆按鈕；後端訊息沒有 GEO", async () => {
  const js = read("wallet/wallet.js").replaceAll('"回到 GEO"', '""');
  assert.equal(/GEO/.test(js), false, "wallet.js 不可再有其他 GEO 字樣");

  const post = (headers) =>
    walletApi({
      request: new Request("https://anangeo.com/api/wallet/redeem", { method: "POST", headers, body: "{}" }),
      env: {}, pointsHub: null,
    });
  for (const headers of [
    { "content-type": "application/json", origin: "https://evil.example" },
    { "content-type": "application/json", "sec-fetch-site": "cross-site" },
  ]) {
    const resp = await post(headers);
    const data = await resp.json();
    assert.equal(resp.status, 403, "同站檢查不能變鬆");
    assert.equal(data.code, "CROSS_ORIGIN_BLOCKED");
    assert.equal(/GEO/.test(data.error), false, data.error);
    assert.match(data.error, /錢包/);
  }
  const api = read("functions/api/wallet.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.equal(/GEO/.test(api), false, "後端程式送出的文字不可有 GEO");
});

test("PS01-3 客服一行「有問題找阿男」：歌與音樂 LINE 來的帶音樂 LINE，其他帶 @954pwtpz；登入頁也看得到", async () => {
  for (const [from, id] of [["song", "@250ruauk"], ["music_line", "@250ruauk"], ["line_menu", "@954pwtpz"], ["", "@954pwtpz"]]) {
    const w = await openWallet({ url: `https://anangeo.com/wallet/?from=${from}`, loggedIn: false });
    assert.equal(w.need("contact-link").href, `https://line.me/R/ti/p/${id}`, from);
    assert.ok(w.need("contact-link").textContent.includes(id));
  }
  const html = read("wallet/index.html");
  assert.match(html, /有問題找阿男/);
  assert.ok(html.indexOf('id="contact-link"') > html.indexOf('id="btn-logout"'), "客服放在各畫面共用的頁尾");
});

// ---------- ② 回去的按鈕 ----------
test("PS01-4 五種 from：名片、兩個 LINE、歌、GEO、沒帶，按鈕文字與去處都對", async () => {
  const nc = await openWallet({ url: "https://anangeo.com/wallet/?from=namecard&card=xia-duo2" });
  assert.equal(nc.label, "回到名片");
  await nc.back();
  assert.deepEqual(nc.log.assigned, ["https://card.anangeo.com/c/xia-duo2"]);

  const ncLine = await openWallet({ url: "https://anangeo.com/wallet/?from=namecard&card=xia-duo2", ua: UA_LINE, historyLength: 4 });
  await ncLine.back();
  assert.deepEqual(ncLine.log.assigned, [`${LIFF_CARD}xia-duo2`], "LINE 裡走名片 LIFF");
  assert.equal(ncLine.log.back, 0);

  const ncLiff = await openWallet({ url: "https://anangeo.com/wallet/?from=namecard&card=xia-duo2", ua: UA_LINE, liff: true });
  await ncLiff.back();
  assert.deepEqual(ncLiff.log.assigned, [`${LIFF_CARD}xia-duo2`]);
  assert.equal(ncLiff.log.liffClosed, 0, "從名片來一律導回名片，不呼叫關閉");

  for (const [from, text, url] of [
    ["song", "回到我的歌", "https://www.cccnan.art/work/song/my/"],
    ["geo", "回到 GEO", "https://anangeo.com/"],
  ]) {
    const w = await openWallet({ url: `https://anangeo.com/wallet/?from=${from}`, historyLength: 5 });
    assert.equal(w.label, text);
    await w.back();
    assert.deepEqual(w.log.assigned, [url]);
    assert.equal(w.log.back, 0);
  }

  for (const from of ["line_menu", "music_line"]) {
    const w = await openWallet({ url: `https://anangeo.com/wallet/?from=${from}#voucher`, ua: UA_LINE });
    assert.equal(w.label, "完成，回到 LINE");
  }
  assert.equal((await openWallet()).label, "完成");
  assert.equal((await openWallet({ url: "https://anangeo.com/wallet/?from=footer#voucher" })).label, "完成", "不認得的代號當沒帶");
});

test("PS01-5 關得掉的三種情況：LIFF 關窗；有上一頁就退；沒有就顯示可以關掉這頁了", async () => {
  const liff = await openWallet({ url: "https://anangeo.com/wallet/?from=line_menu", ua: UA_LINE, liff: true, historyLength: 3 });
  await liff.back();
  assert.equal(liff.log.liffClosed, 1);
  assert.equal(liff.log.back, 0);

  for (const ua of [UA_LINE, UA_WEB]) {
    const hasPrev = await openWallet({ url: "https://anangeo.com/wallet/?from=line_menu", ua, historyLength: 2, liff: "outside" });
    await hasPrev.back();
    assert.equal(hasPrev.log.back, 1);
    assert.equal(hasPrev.log.liffClosed, 0, "isInClient 為假不呼叫關閉");
    assert.equal(hasPrev.need("close-panel").hidden, true);
    hasPrev.runTimers();
    assert.equal(hasPrev.need("close-panel").hidden, false, "退不動也要給說明，不能按了沒反應");

    const alone = await openWallet({ url: "https://anangeo.com/wallet/?from=line_menu", ua, historyLength: 1 });
    await alone.back();
    assert.equal(alone.log.back, 0);
    assert.equal(alone.need("close-panel").hidden, false);
    assert.match(read("wallet/index.html"), /<h2 id="close-title">可以關掉這頁了<\/h2>/);
    assert.equal(/右上角 ✕/.test(alone.need("close-text").textContent), ua === UA_LINE);
    alone.need("btn-close-dismiss").fire("click");
    assert.equal(alone.need("close-panel").hidden, true);
  }
});

test("PS01-6 亂填網址一律不跳：from／card／其他參數帶網址、程式碼、原型名稱都當沒帶", async () => {
  const evil = "https://evil.example/";
  const froms = [evil, "//evil.example", "javascript:alert(1)", "data:text/html,x", "__proto__", "constructor", "toString", "hasOwnProperty", "GEO", "geo ", "geo/../x", "geo\u0000", "%67eo", "namecard", "line_menu,geo"];
  const cards = ["", evil, "//evil.example", "../evil", "a/b", "a?x=1", "a#x", "a@evil.example", "ab", "-abc", "abc-", "a".repeat(25), "名片", "abc\n", "a%2fb", "%2e%2e", "abc.evil"];
  const urls = [
    ...froms.map((f) => `?from=${encodeURIComponent(f)}`),
    ...cards.map((c) => `?from=namecard&card=${encodeURIComponent(c)}`),
    `?from=${encodeURIComponent(evil)}&from=geo`,
    `?from=geo&from=${encodeURIComponent(evil)}`,
    `?from=namecard&card=abc&card=${encodeURIComponent(evil)}`,
    `?next=${encodeURIComponent(evil)}&url=${encodeURIComponent(evil)}&redirect=${encodeURIComponent(evil)}&return=${encodeURIComponent(evil)}`,
    "?from=%", "?from=namecard&card=%E0%A4%A",
  ];
  for (const ua of [UA_WEB, UA_LINE]) {
    for (const q of urls) {
      const w = await openWallet({ url: `https://anangeo.com/wallet/${q}`, ua });
      assert.equal(w.label, "完成", q);
      await w.back();
      assert.deepEqual(w.log.assigned, [], `${q} 不可以跳`);
      assert.equal(w.need("close-panel").hidden, false, q);
    }
  }
  // 正常代號旁邊夾帶別的網址參數，還是只去固定的地方
  const w = await openWallet({ url: `https://anangeo.com/wallet/?from=song&next=${encodeURIComponent(evil)}&card=${encodeURIComponent(evil)}` });
  await w.back();
  assert.deepEqual(w.log.assigned, ["https://www.cccnan.art/work/song/my/"]);
});

test("PS01-7 from 放記憶體：登入前後、登出後都不會掉；按鈕在所有畫面外面、固定在底部避開安全區；處理中不能按", async () => {
  const w = await openWallet({ url: "https://anangeo.com/wallet/?from=namecard&card=xia-duo2", loggedIn: false });
  assert.equal(w.need("view-login").hidden, false);
  assert.equal(w.label, "回到名片");
  w.window.location.search = "";
  w.window.location.href = "https://anangeo.com/wallet/";
  w.need("input-email").value = "a@example.com";
  w.need("form-email").fire("submit");
  assert.equal(w.need("btn-back").disabled, true, "處理中不能離開，避免把這次操作的識別鍵弄丟");
  await w.settle();
  assert.equal(w.need("btn-back").disabled, false);
  w.need("input-code").value = "123456";
  w.need("form-code").fire("submit");
  await w.settle();
  assert.equal(w.need("view-wallet").hidden, false);
  assert.equal(w.label, "回到名片");
  w.need("btn-logout").fire("click");
  await w.settle();
  assert.equal(w.need("view-login").hidden, false);
  await w.back();
  assert.deepEqual(w.log.assigned, ["https://card.anangeo.com/c/xia-duo2"]);

  const html = read("wallet/index.html");
  assert.ok(html.indexOf('id="btn-back"') > html.indexOf('id="btn-logout"'), "按鈕在 view 之外");
  const bar = /\.back-bar\s*\{[^}]*\}/.exec(html)?.[0] || "";
  assert.match(bar, /position:\s*fixed/);
  assert.match(bar, /bottom:\s*0/);
  assert.match(bar, /env\(safe-area-inset-bottom/);
  assert.equal(/href="#/.test(html), false, "頁內錨點會多一筆上一頁，退回會退不出去");
});

// ---------- ③ 名片券 ----------
async function realHubVoucher(voucherType) {
  const { redeemVoucherEntry } = await import(`${HUB_ROOT}/src/voucher_entry.js`);
  const { issueVoucher } = await import(`${HUB_ROOT}/src/vouchers.js`);
  const db = createD1(readFileSync(`${HUB_ROOT}/schema.sql`, "utf8"));
  const now = 1795700000;
  db.raw.prepare("INSERT INTO point_accounts (id, email_raw, email_norm, email_verified_at, ref_code, status, free_points, paid_points, created_at, updated_at) VALUES ('acct_ps01','ps01@example.com','ps01@example.com',?, 'PS01REF','active',0,0,?,?)").run(now, now, now);
  const issued = await issueVoucher(db, { voucherType, issuedFromAdmin: "anangeo_admin", issuedBy: "test", recipientNote: "ps-01", nowSec: now });
  assert.ok(issued.raw_code || issued.voucher?.raw_code, JSON.stringify(issued));
  const code = issued.raw_code || issued.voucher.raw_code;
  const pointsHub = { redeemVoucherEntry: ({ accountId, code: rawCode }) => redeemVoucherEntry(db, { accountId, rawCode, nowSec: now }) };
  return { code, hit: () => pointsHub.redeemVoucherEntry({ accountId: "acct_ps01", code }) };
}

function createD1(sql) {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec(sql);
  const st = (q, b = []) => ({
    q, b,
    bind: (...a) => st(q, a.map((v) => (v === undefined ? null : v))),
    first: async () => { const r = raw.prepare(q).get(...b); return r ? { ...r } : null; },
    all: async () => ({ success: true, results: raw.prepare(q).all(...b).map((r) => ({ ...r })) }),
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

const resultLinks = (w) => w.need("voucher-result").all((n) => n.tagName === "A");

test("PS01-8 名片券兌換後出現「去名片套用」按鈕並帶券號（帳本真的回應）；重送同一張也有", async () => {
  const hub = await realHubVoucher("namecard_pro_30d");
  for (const round of [1, 2]) {
    const res = await hub.hit();
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.next_step.kind, "namecard_pending");
    const w = await openWallet({ url: "https://anangeo.com/wallet/?from=namecard&card=xia-duo2", voucher: res });
    await w.enter(hub.code);
    const links = resultLinks(w);
    assert.equal(links.length, 1, `第 ${round} 次：按鈕要出現`);
    assert.match(links[0].textContent, /去名片套用/);
    const u = new URL(links[0].href);
    assert.equal(u.origin, "https://card.anangeo.com");
    assert.equal(u.searchParams.get("voucher"), hub.code);
  }
});

test("PS01-9 下一步連結仍只放行自家網址：相似網域、http、夾帶帳號、程式碼都不給按", async () => {
  const build = (url) => ({ ok: true, outcome: "pointer", type_name: "測試", next_step: { kind: "x", url, label: "去", message: "" } });
  for (const url of [
    "https://card.anangeo.com.evil.example/", "https://card.anangeo.com@evil.example/", "http://card.anangeo.com/",
    "https://xcard.anangeo.com/", "https://card.anangeo.com:8443/", "//card.anangeo.com/", "javascript:alert(1)//https://card.anangeo.com/",
    " https://evil.example/https://card.anangeo.com/", "https://line.me.evil.example/", "https://www.cccnan.art.evil.example/", "https://card.anangeo.com\\@evil.example/",
  ]) {
    const w = await openWallet({ voucher: build(url) });
    await w.enter("VIP-ABCD-2345");
    assert.equal(resultLinks(w).length, 0, url);
  }
  for (const url of ["https://card.anangeo.com/?voucher=VIP-ABCD-2345", "https://www.cccnan.art/work/song/", "https://line.me/R/x"]) {
    const w = await openWallet({ voucher: build(url) });
    await w.enter("VIP-ABCD-2345");
    assert.equal(resultLinks(w)[0]?.href, url);
  }
});
