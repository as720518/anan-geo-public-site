// ref-bind-1（2026-11-28）：推薦改帳號綁定（GEO 站）。測試替身沿用 geo-pay-1.test.js 的寫法。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handleAdminApi } from "../functions/api/admin.js";
import { onRequest as handlePayApi } from "../functions/api/pay.js";
import {
  ECPAY_LIVE_ACTION_URL,
  ECPAY_STAGE_TEST_CONFIG,
  computeCheckMacValue,
  getEcpayConfig,
  verifyCheckMacValue,
} from "../functions/lib/ecpay.js";
import { GEO_PAY_PLANS } from "../functions/lib/geo-pay.js";
import { GeoPointsHubClient } from "../functions/lib/points-hub-client.js";
import geoWorker from "../worker.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const HUB_ROOT = resolve(GEO_ROOT, "../anan-points-hub");
const { default: pointsHubWorker } = await import(`${HUB_ROOT}/src/worker.js`);
const hubSchemaSql = readFileSync(`${HUB_ROOT}/schema.sql`, "utf8");

/**
 * 以 Node 內建 node:sqlite 封裝相容 Cloudflare D1 的真實 SQLite 測試替身
 */
function createSqliteD1(sql) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(sql);

  const normalizeBindings = (args) =>
    args.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));

  function makeStatement(query, bindings = []) {
    return {
      _query: query,
      _bindings: bindings,
      bind(...args) {
        return makeStatement(query, normalizeBindings(args));
      },
      async first(colName) {
        const stmt = db.prepare(query);
        const row = stmt.get(...bindings);
        if (!row) return null;
        if (colName) return row[colName] ?? null;
        return { ...row };
      },
      async all() {
        const stmt = db.prepare(query);
        const rows = stmt.all(...bindings).map((r) => ({ ...r }));
        return { success: true, results: rows, meta: { changes: 0 } };
      },
      async run() {
        const stmt = db.prepare(query);
        const info = stmt.run(...bindings);
        return {
          success: true,
          meta: {
            changes: Number(info?.changes ?? 0),
            last_row_id: Number(info?.lastInsertRowid ?? 0),
          },
        };
      },
    };
  }

  return {
    raw: db,
    prepare(query) {
      return makeStatement(query);
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const s of statements) {
          const isSelect = /^\s*SELECT\b/i.test(s._query);
          if (isSelect) {
            const rows = db.prepare(s._query).all(...s._bindings).map((r) => ({ ...r }));
            results.push({ success: true, results: rows, meta: { changes: 0 } });
          } else {
            const info = db.prepare(s._query).run(...s._bindings);
            results.push({
              success: true,
              results: [],
              meta: {
                changes: Number(info?.changes ?? 0),
                last_row_id: Number(info?.lastInsertRowid ?? 0),
              },
            });
          }
        }
        db.exec("COMMIT");
        return results;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
    },
  };
}


const TEST_SECRET = "test-geo-points-hub-secret-20261127";
const TEST_ADMIN_PW = "geo-admin-test-pass-999";
const TEST_PARTNER_CODE = "geo-partner-test-code-888";
const NOW_SEC = 1795700000;
// geo-pay-1b：一般測試改用本機位址（只有本機＋GEO_PAY_STAGE_PUBLIC=1 才能用測試金鑰走完整流程）
const ORIGIN = "http://localhost:8787";
// geo-pay-1b：正式網域（H-1 的測試一律用這個打，確認正式站的行為）
const PROD_ORIGIN = "https://anangeo.com";
// 測試用的假「正式」金鑰（不是真的）：用來確認金鑰不會出現在任何回應裡
const FAKE_LIVE = { ECPAY_MERCHANT_ID: "9990001", ECPAY_HASH_KEY: "FakeLiveKey12345", ECPAY_HASH_IV: "FakeLiveIv543210" };

function createTestEnv(extraEnv = {}, hubExtra = { REF_BIND_MODE: "account_v2" }) {
  const hubDb = createSqliteD1(hubSchemaSql);
  const hubEnv = {
    DB: hubDb,
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    TEST_NOW_SEC: NOW_SEC,
    EMAIL_SENDER: async (msg) => {
      sentOtps.push(msg);
      return { ok: true, id: "otp" };
    },
    ...hubExtra,
  };
  const hubCalls = [];
  const sentOtps = [];
  const pointsHubBinding = {
    async fetch(req) {
      hubCalls.push(new URL(req.url).pathname);
      return pointsHubWorker.fetch(req, hubEnv);
    },
  };
  const geoDb = createSqliteD1("SELECT 1;");
  const geoEnv = {
    DB: geoDb,
    GEO_ADMIN_PASSWORD: TEST_ADMIN_PW,
    PARTNER_ACCESS_CODE: TEST_PARTNER_CODE,
    POINTS_HUB: pointsHubBinding,
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    RESEND_API_KEY: "re_test_key",
    ADMIN_NOTIFY_EMAIL: "owner@example.com",
    // 自動測試用公開測試金鑰跑完整流程；線上沒有這個開關（見測試 ⑮ 的受限模式）
    GEO_PAY_STAGE_PUBLIC: "1",
    REF_BIND_MODE: "account_v2",
    TEST_NOW_SEC: NOW_SEC,
    ...extraEnv,
  };
  const hubClient = new GeoPointsHubClient({
    serviceBinding: pointsHubBinding,
    sharedSecret: TEST_SECRET,
    clock: () => NOW_SEC,
  });
  const mails = [];
  const fetchFn = async (url, init) => {
    mails.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
    return new Response(JSON.stringify({ id: `mail-${mails.length}` }), { status: 200 });
  };
  const ctx = (request, more = {}) => ({
    request,
    env: geoEnv,
    fetch: fetchFn,
    now: NOW_SEC * 1000,
    pointsHub: hubClient,
    ...more,
  });
  return { hubDb, hubEnv, geoDb, geoEnv, hubClient, hubCalls, mails, ctx, sentOtps };
}

function jsonPost(path, body, headers = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9", ...headers },
    body: JSON.stringify(body),
  });
}

async function loginCookie(geoEnv, password, mode = "admin", partnerName = "") {
  const resp = await handleAdminApi({
    request: jsonPost("/api/admin/login", { password, mode, ...(partnerName ? { partner_name: partnerName } : {}) }),
    env: geoEnv,
  });
  assert.equal(resp.status, 200);
  return (resp.headers.get("set-cookie") || "").split(";")[0];
}

/** 獨立實作（node:crypto）的 CheckMacValue，用來交叉驗證正式程式的算法。 */
function referenceMac(params, key, iv) {
  const keys = Object.keys(params).filter((k) => k !== "CheckMacValue").sort((a, b) => {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    return la < lb ? -1 : la > lb ? 1 : 0;
  });
  const raw = `HashKey=${key}&${keys.map((k) => `${k}=${params[k]}`).join("&")}&HashIV=${iv}`;
  const enc = encodeURIComponent(raw).replace(/%20/g, "+").replace(/~/g, "%7e").replace(/'/g, "%27").toLowerCase();
  return createHash("sha256").update(enc, "utf8").digest("hex").toUpperCase();
}

/** 模擬綠界 Server-to-Server 付款通知（預設用測試商店金鑰簽章）。 */
function ecpayCallback(fields, { key = ECPAY_STAGE_TEST_CONFIG.hashKey, iv = ECPAY_STAGE_TEST_CONFIG.hashIv, tamperMac = false, path = "/api/pay/ecpay-return", origin = ORIGIN, merchantId = ECPAY_STAGE_TEST_CONFIG.merchantId } = {}) {
  const params = {
    MerchantID: merchantId,
    PaymentDate: "2026/11/27 21:30:00",
    PaymentType: "Credit_CreditCard",
    PaymentTypeChargeFee: "76",
    RtnCode: "1",
    RtnMsg: "交易成功",
    SimulatePaid: "0",
    StoreID: "",
    TradeDate: "2026/11/27 21:29:00",
    TradeNo: "2611272129001234",
    CustomField1: "",
    CustomField2: "",
    CustomField3: "",
    CustomField4: "",
    ...fields,
  };
  params.CheckMacValue = tamperMac ? "0".repeat(64) : referenceMac(params, key, iv);
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

async function createPlanCheckout(t, body = {}) {
  const resp = await handlePayApi(
    t.ctx(jsonPost("/api/pay/checkout", {
      plan_id: "entry-audit",
      customer_name: "高雄林老闆",
      buyer_email: "boss@example.com",
      ...body,
    }))
  );
  const data = await resp.json();
  return { resp, data };
}

async function createInvoice(t, cookie, body = {}) {
  const resp = await handleAdminApi(
    t.ctx(jsonPost("/api/admin/pay/invoices", {
      customer_name: "台南陳老闆",
      item_name: "官網 AI 地基改造（健檢折抵後差額）",
      amount_twd: 14200,
      expires_days: 7,
      ...body,
    }, { Cookie: cookie }))
  );
  const data = await resp.json();
  return { resp, data };
}

const orderRow = (t, id) => t.geoDb.raw.prepare("SELECT * FROM geo_pay_orders WHERE id = ?").get(id);
const eventKinds = (t, id) => t.geoDb.raw.prepare("SELECT kind FROM geo_pay_events WHERE order_id = ? ORDER BY rowid").all(id).map((r) => r.kind);

// ============================================================================
// ref-bind-1（2026-11-28）：推薦改帳號綁定 — GEO 站這邊要做到的事
// 執行：node --test test/ref-bind-1.test.js
// ============================================================================

const hub = (t, method, path, body) => t.hubClient.requestJson(method, path, body);

async function hubAccount(t, email, { line = "", name = "" } = {}) {
  const r = await hub(t, "POST", "/v1/accounts/link-line", {
    email,
    line_provider: "geo_oa",
    line_user_id: line || `U${email.replace(/[^a-z0-9]/gi, "")}`,
    display_name: name,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const row = t.hubDb.raw.prepare("SELECT * FROM point_accounts WHERE id = ?").get(r.account.id);
  return row;
}

async function hubPartner(t, email, name) {
  const acct = await hubAccount(t, email);
  const r = await hub(t, "POST", "/v1/admin/partners", {
    account_id: acct.id,
    partner_status: "active",
    partner_display_name: name,
    partner_rate_bps: 1000,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return acct;
}

async function hubBind(t, referrer, referee) {
  const inv = await hub(t, "POST", "/v1/referrals/invite", { referee_account_id: referee.id, ref_code: referrer.ref_code });
  assert.equal(inv.ok, true, JSON.stringify(inv));
  const c = await hub(t, "POST", "/v1/referrals/consent", {
    referee_account_id: referee.id,
    action: "bind",
    screen_version: "ref-bind-consent-v1-20261128",
    account_session_verified: true,
  });
  assert.equal(c.bound, true, JSON.stringify(c));
}

async function payPlan(t, planId, amount, body = {}) {
  const co = await createPlanCheckout(t, { plan_id: planId, ...body });
  assert.equal(co.resp.status, 200, JSON.stringify(co.data));
  const r = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: co.data.params.MerchantTradeNo, TradeAmt: String(amount), ...(body.__cb || {}) })));
  assert.equal(await r.text(), "1|OK");
  return co.data.order_id;
}

async function walletCall(t, method, path, { body, cookie } = {}) {
  const h = new Headers();
  if (cookie) h.set("Cookie", cookie);
  if (method !== "GET") h.set("Origin", ORIGIN);
  const init = { method, headers: h };
  if (body !== undefined) {
    h.set("Content-Type", "application/json");
    init.body = JSON.stringify(body);
  }
  const resp = await geoWorker.fetch(new Request(`${ORIGIN}${path}`, init), t.geoEnv);
  let data = null;
  try {
    data = await resp.json();
  } catch {}
  return { status: resp.status, data };
}

async function loginWallet(t, email) {
  const req = await walletCall(t, "POST", "/api/wallet/otp/request", { body: { email } });
  assert.equal(req.status, 200, JSON.stringify(req.data));
  const otpCode = t.sentOtps[t.sentOtps.length - 1].otpCode;
  const h = new Headers({ Origin: ORIGIN, "Content-Type": "application/json" });
  const resp = await geoWorker.fetch(
    new Request(`${ORIGIN}/api/wallet/otp/verify`, { method: "POST", headers: h, body: JSON.stringify({ email, otp_code: otpCode }) }),
    t.geoEnv
  );
  assert.equal(resp.status, 200);
  return (resp.headers.get("set-cookie") || "").split(";")[0];
}

test("GRB1 訂單沒帶推薦碼，付款成功也會送 points-hub；有帳號綁定就自動帶出推薦人分潤（各方案各自的產品來源）", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "grb1.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "grb1.buyer@example.com");
  await hubBind(t, partner, buyer);

  const cases = [
    ["self-1p-month", 590, "geo_self_serve", 59],
    ["entry-audit", 3800, "geo_audit_3800", 380],
    ["semi-8x2", 14400, "geo_semi_managed", 1440],
    ["full-geo", 50400, "geo_full_managed", 5040],
  ];
  for (const [planId, amount, source, commission] of cases) {
    const orderId = await payPlan(t, planId, amount, { buyer_email: "grb1.buyer@example.com" });
    const row = orderRow(t, orderId);
    assert.equal(row.ref_code, null, "訂單沒有帶推薦碼");
    assert.equal(row.settle_status, "settled", `${planId}: ${row.settle_note}`);
    assert.match(row.settle_note, new RegExp(`夥伴分潤 NT\\$${commission.toLocaleString("en-US")}`));
    const comm = t.hubDb.raw.prepare("SELECT * FROM partner_commissions WHERE order_ref = ?").get(orderId);
    assert.ok(comm, `${planId} 應有分潤`);
    assert.equal(comm.order_source, source);
    assert.equal(comm.commission_twd, commission);
    assert.equal(comm.partner_account_id, partner.id);
    assert.equal(comm.status, "pending", "退款期內先掛著");
  }

  // 後台付款單（自由金額、沒填推薦碼）一樣帶出推薦人
  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const inv = await createInvoice(t, cookie, { buyer_email: "grb1.buyer@example.com", amount_twd: 14200 });
  assert.equal(inv.resp.status, 200, JSON.stringify(inv.data));
  const token = new URL(inv.data.pay_url).searchParams.get("t");
  const co = await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token })));
  const coData = await co.json();
  assert.equal(co.status, 200, JSON.stringify(coData));
  const cb = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: coData.params.MerchantTradeNo, TradeAmt: "14200" })));
  assert.equal(await cb.text(), "1|OK");
  const invComm = t.hubDb.raw.prepare("SELECT * FROM partner_commissions WHERE order_ref = ?").get(inv.data.invoice.id);
  assert.equal(invComm.order_source, "geo_invoice");
  assert.equal(invComm.commission_twd, 1420);

  // 沒有綁定任何推薦人的客人：照常付款成功，只是沒有人拿獎勵
  const lone = await payPlan(t, "entry-audit", 3800, { buyer_email: "grb1.lone@example.com" });
  assert.equal(orderRow(t, lone).status, "paid");
  assert.equal(orderRow(t, lone).settle_status, "settled");
  assert.match(orderRow(t, lone).settle_note, /已記錄/);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM partner_commissions").get().c, cases.length + 1);

  // 訂單帶了推薦碼但買家還沒確認綁定：只記成邀請，不直接分潤
  const partner2 = await hubPartner(t, "grb1.partner2@example.com", "林老師婚攝");
  const newbie = await payPlan(t, "entry-audit", 3800, { buyer_email: "grb1.newbie@example.com", ref_code: partner2.ref_code });
  assert.equal(orderRow(t, newbie).settle_status, "settled");
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM partner_commissions WHERE partner_account_id = ?").get(partner2.id).c, 0);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM referral_invites WHERE referrer_account_id = ?").get(partner2.id).c, 1);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM referrals WHERE referrer_account_id = ?").get(partner2.id).c, 0);
});

test("GRB2 後台標記已退款 → 自動扣回分潤（重按不重複）；合夥人權限不能按", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "grb2.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "grb2.buyer@example.com");
  await hubBind(t, partner, buyer);
  const orderId = await payPlan(t, "self-1p-month", 590, { buyer_email: "grb2.buyer@example.com" });
  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);

  const partnerCookie = await loginCookie(t.geoEnv, TEST_PARTNER_CODE, "partner", "測試合夥人");
  const denied = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/orders/refund-mark", { order_id: orderId }, { Cookie: partnerCookie })));
  assert.equal(denied.status, 403);

  const r1 = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/orders/refund-mark", { order_id: orderId }, { Cookie: cookie })));
  const d1 = await r1.json();
  assert.equal(r1.status, 200, JSON.stringify(d1));
  assert.equal(d1.ok, true);
  assert.equal(d1.clawback.clawback_type, "partner_commission");
  const comm = t.hubDb.raw.prepare("SELECT status FROM partner_commissions WHERE order_ref = ?").get(orderId);
  assert.equal(comm.status, "clawed_back");
  assert.ok(orderRow(t, orderId).refunded_at > 0);
  assert.ok(eventKinds(t, orderId).includes("refund_marked"));

  const r2 = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/orders/refund-mark", { order_id: orderId }, { Cookie: cookie })));
  const d2 = await r2.json();
  assert.equal(r2.status, 200);
  assert.equal(d2.idempotent, true);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM partner_commissions").get().c, 1);

  // 沒付款的單不能標退款
  const co = await createPlanCheckout(t, { buyer_email: "grb2.other@example.com" });
  const r3 = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/orders/refund-mark", { order_id: co.data.order_id }, { Cookie: cookie })));
  assert.equal(r3.status, 409);
});

test("GRB3 錢包：綁定前先出現大字確認畫面；按「先不要」不綁；按「確認綁定」才綁；沒有 LINE 身分不能綁", async () => {
  const t = createTestEnv();
  const referrer = await hubAccount(t, "grb3.ref@example.com", { name: "小花" });

  // 只有 Email、沒有 LINE 的客人：看得到提示要先用 LINE，送確認也擋
  const cookieNoLine = await loginWallet(t, "grb3.noline@example.com");
  let inv = await walletCall(t, "POST", "/api/wallet/referral/invite", { cookie: cookieNoLine, body: { ref_code: referrer.ref_code } });
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  let me = await walletCall(t, "GET", "/api/wallet/me", { cookie: cookieNoLine });
  assert.equal(me.data.referral.state, "needs_line_login");
  let c = await walletCall(t, "POST", "/api/wallet/referral/consent", {
    cookie: cookieNoLine,
    body: { action: "bind", screen_version: me.data.referral.screen.version },
  });
  assert.equal(c.status, 403);
  assert.equal(c.data.code, "LINE_LOGIN_REQUIRED");

  // 有 LINE 身分的客人
  await hubAccount(t, "grb3.buyer@example.com", { line: "Ugrb3buyer" });
  const cookie = await loginWallet(t, "grb3.buyer@example.com");
  me = await walletCall(t, "GET", "/api/wallet/me", { cookie });
  assert.equal(me.data.referral.state, "none");
  inv = await walletCall(t, "POST", "/api/wallet/referral/invite", { cookie, body: { ref_code: referrer.ref_code } });
  assert.equal(inv.data.ok, true);
  me = await walletCall(t, "GET", "/api/wallet/me", { cookie });
  assert.equal(me.data.referral.state, "confirm_bind");
  assert.equal(
    me.data.referral.screen.text,
    "你是透過『小花』來的，確認後會跟他綁定 1 年，你在我們平台的消費他會得到獎勵，對你的價格不會有任何影響。"
  );

  // 先不要
  c = await walletCall(t, "POST", "/api/wallet/referral/consent", { cookie, body: { action: "decline", screen_version: me.data.referral.screen.version } });
  assert.equal(c.status, 200);
  assert.equal(c.data.bound, false);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM referrals").get().c, 0);

  // 再來一次，確認綁定
  await walletCall(t, "POST", "/api/wallet/referral/invite", { cookie, body: { ref_code: referrer.ref_code } });
  c = await walletCall(t, "POST", "/api/wallet/referral/consent", { cookie, body: { action: "bind", screen_version: "ref-bind-consent-v1-20261128" } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.bound, true);
  me = await walletCall(t, "GET", "/api/wallet/me", { cookie });
  assert.equal(me.data.referral.state, "bound");
  assert.equal(me.data.referral.binding.referrer_display_name, "小花");
  assert.ok(!JSON.stringify(me.data.referral).includes("grb3.ref@example.com"), "不外露推薦人信箱");
  const consents = t.hubDb.raw.prepare("SELECT action, screen_version FROM referral_consents ORDER BY rowid").all();
  assert.deepEqual(consents.map((x) => x.action), ["decline", "bind"]);

  // 沒登入不能用；兌給誰一律看會話，不收前端傳的帳戶
  const anon = await walletCall(t, "POST", "/api/wallet/referral/consent", { body: { action: "bind", screen_version: "x", referee_account_id: referrer.id } });
  assert.equal(anon.status, 401);
});

test("GRB4 後台夥伴分潤：看得到每位夥伴綁了誰、各產品成交與應付分潤；可審被標記的綁定、登錄領款驗證", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "grb4.partner@example.com", "沐光花店");
  const b1 = await hubAccount(t, "grb4.b1@example.com");
  const b2 = await hubAccount(t, "grb4.b2@example.com");
  await hubBind(t, partner, b1);
  await hubBind(t, partner, b2);
  await payPlan(t, "self-1p-month", 590, { buyer_email: "grb4.b1@example.com" });
  await payPlan(t, "entry-audit", 3800, { buyer_email: "grb4.b2@example.com" });
  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);

  const resp = await handleAdminApi(t.ctx(new Request(`${ORIGIN}/api/admin/points/bindings`, { headers: { Cookie: cookie } })));
  const data = await resp.json();
  assert.equal(resp.status, 200, JSON.stringify(data));
  const row = data.partners.find((p) => p.partner_account_id === partner.id);
  assert.equal(row.partner_display_name, "沐光花店");
  assert.equal(row.referees.length, 2);
  const bySource = Object.fromEntries(row.products.map((p) => [p.order_source, p]));
  assert.equal(bySource.geo_self_serve.product_label, "發文幫手自助版");
  assert.equal(bySource.geo_self_serve.pending_commission_twd, 59);
  assert.equal(bySource.geo_audit_3800.pending_commission_twd, 380);
  assert.equal(row.totals.pending_commission_twd, 439);
  assert.ok(!JSON.stringify(data).includes("grb4.b1@example.com"));

  // 合夥人權限看不到
  const partnerCookie = await loginCookie(t.geoEnv, TEST_PARTNER_CODE, "partner", "測試合夥人");
  const denied = await handleAdminApi(t.ctx(new Request(`${ORIGIN}/api/admin/points/bindings`, { headers: { Cookie: partnerCookie } })));
  assert.equal(denied.status, 403);

  // 登錄領款驗證
  const pf = await handleAdminApi(t.ctx(jsonPost("/api/admin/points/payout-profile", {
    partner_account_id: partner.id, legal_name: "王小明", bank_holder_name: "王小明",
    bank_code: "812", bank_account: "0012345678901", phone: "0912345678", phone_verified: true,
  }, { Cookie: cookie })));
  const pfData = await pf.json();
  assert.equal(pf.status, 200, JSON.stringify(pfData));
  assert.equal(pfData.profile.payout_verified, true);
  assert.ok(!JSON.stringify(pfData).includes("0012345678901"));

  // 審查被標記的綁定
  t.hubDb.raw.prepare("UPDATE referrals SET self_promo_flag = 'suspected', review_flag = 'burst_same_device' WHERE referee_account_id = ?").run(b2.id);
  const again = await (await handleAdminApi(t.ctx(new Request(`${ORIGIN}/api/admin/points/bindings`, { headers: { Cookie: cookie } })))).json();
  assert.equal(again.flagged.length, 1);
  const rv = await handleAdminApi(t.ctx(jsonPost("/api/admin/points/bindings/review", { referee_account_id: b2.id, decision: "cleared" }, { Cookie: cookie })));
  assert.equal(rv.status, 200);
  assert.equal(t.hubDb.raw.prepare("SELECT self_promo_flag FROM referrals WHERE referee_account_id = ?").get(b2.id).self_promo_flag, "cleared");
});

test("GRB5 後台與錢包頁面：有夥伴綁定區塊、綁定確認大字畫面與「即將到期」提示；不出現禁字", () => {
  const adminHtml = readFileSync(`${GEO_ROOT}/admin/index.html`, "utf8");
  const adminJs = readFileSync(`${GEO_ROOT}/admin/admin.js`, "utf8");
  const walletHtml = readFileSync(`${GEO_ROOT}/wallet/index.html`, "utf8");
  const walletJs = readFileSync(`${GEO_ROOT}/wallet/wallet.js`, "utf8");
  assert.match(adminHtml, /id="admin-ref-bindings"/);
  assert.match(adminHtml, /每位夥伴綁了誰/);
  assert.match(adminJs, /\/api\/admin\/points\/bindings/);
  assert.match(adminJs, /orders\/refund-mark/);
  assert.match(walletHtml, /id="wallet-referral-card"/);
  assert.match(walletHtml, /id="wallet-expiring-notice"/);
  assert.match(walletJs, /"\/referral\/consent"/);
  assert.equal(/localStorage|sessionStorage/.test(walletJs), false, "錢包頁不使用瀏覽器儲存區");
  assert.match(walletJs, /soon_notice/);
  const css = readFileSync(`${GEO_ROOT}/wallet/index.html`, "utf8") + walletJs;
  assert.match(css, /referral-consent-text/);
  for (const banned of ["優惠", "折扣", "限時"]) {
    const added = (walletJs.match(/\/\/ ref-bind-1[\s\S]*?\/\/ ref-bind-1 end/g) || []).join("\n");
    assert.ok(!added.includes(banned), `新增的錢包文案不可出現「${banned}」`);
  }
});

test("GRB6 在站上點過推薦連結（Cookie）再登入錢包：自動出現確認畫面；按過「先不要」就清掉 Cookie，不會一直問", async () => {
  const t = createTestEnv();
  const referrer = await hubAccount(t, "grb6.ref@example.com", { name: "阿明" });
  await hubAccount(t, "grb6.buyer@example.com", { line: "Ugrb6buyer" });
  const session = await loginWallet(t, "grb6.buyer@example.com");
  const withRef = `${session}; anangeo_ref=${referrer.ref_code}`;

  const me = await walletCall(t, "GET", "/api/wallet/me", { cookie: withRef });
  assert.equal(me.data.referral.state, "confirm_bind");
  assert.match(me.data.referral.screen.text, /阿明/);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM referrals").get().c, 0, "只看到畫面不會綁");

  const h = new Headers({ Origin: ORIGIN, "Content-Type": "application/json", Cookie: withRef });
  const resp = await geoWorker.fetch(
    new Request(`${ORIGIN}/api/wallet/referral/consent`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({ action: "decline", screen_version: me.data.referral.screen.version }),
    }),
    t.geoEnv
  );
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get("set-cookie") || "", /anangeo_ref=;.*Max-Age=0/);
  const after = await walletCall(t, "GET", "/api/wallet/me", { cookie: session });
  assert.equal(after.data.referral.state, "none");

  // 自己的推薦碼、亂填的推薦碼：錢包照常打開，不出現確認畫面
  const self = t.hubDb.raw.prepare("SELECT ref_code FROM point_accounts WHERE email_norm = 'grb6.buyer@example.com'").get();
  for (const code of [self.ref_code, "ZZZZ9999", "<script>"]) {
    const r = await walletCall(t, "GET", "/api/wallet/me", { cookie: `${session}; anangeo_ref=${encodeURIComponent(code)}` });
    assert.equal(r.status, 200);
    assert.equal(r.data.referral.state, "none");
  }
});

test("GRB7 每日排程：借用 GEO 站的排程叫帳本放行過退款期的獎勵、清到期點數、寄提醒；沒開新模式不會叫", async () => {
  const { runRefBindDailyJobs } = await import("../functions/lib/ref-bind-cron.js");
  const t = createTestEnv();
  const partner = await hubPartner(t, "grb7.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "grb7.buyer@example.com");
  await hubBind(t, partner, buyer);
  const orderId = await payPlan(t, "self-1p-month", 590, { buyer_email: "grb7.buyer@example.com" });
  assert.equal(t.hubDb.raw.prepare("SELECT status FROM partner_commissions WHERE order_ref = ?").get(orderId).status, "pending");

  // 8 天後跑排程
  const later = NOW_SEC + 8 * 86400;
  t.hubEnv.TEST_NOW_SEC = later;
  t.geoEnv.TEST_NOW_SEC = later;
  const before = t.hubCalls.length;
  const res = await runRefBindDailyJobs({ env: t.geoEnv });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.steps.release_matured.commissions_payable, 1);
  assert.deepEqual(t.hubCalls.slice(before), [
    "/v1/admin/referrals/release-matured",
    "/v1/admin/points/expire-sweep",
    "/v1/admin/reminders/run",
  ]);
  assert.equal(t.hubDb.raw.prepare("SELECT status FROM partner_commissions WHERE order_ref = ?").get(orderId).status, "payable");
  // 重跑不會重複
  const again = await runRefBindDailyJobs({ env: t.geoEnv });
  assert.equal(again.steps.release_matured.commissions_payable, 0);

  // 帳本連不上：回報失敗、不丟例外
  const down = await runRefBindDailyJobs({ env: t.geoEnv, pointsHub: { requestJson: async () => { throw new Error("down"); } } });
  assert.equal(down.ok, false);
  assert.equal(down.steps.reminders.code, "HUB_UNREACHABLE");

  const workerSrc = readFileSync(`${GEO_ROOT}/worker.js`, "utf8");
  assert.match(workerSrc, /isRefBindV2\(env\)\s*\?\s*runRefBindDailyJobs/);
});
