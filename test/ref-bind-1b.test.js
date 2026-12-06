// ref-bind-1b（2026-11-28）：已退款的訂單不可以再結算推薦獎勵（修 DeepSeek 判定 M1）。測試替身沿用 ref-bind-1.test.js。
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
  const net = { down: false, loseSettleResponse: false };
  const sentOtps = [];
  const pointsHubBinding = {
    async fetch(req) {
      const pathname = new URL(req.url).pathname;
      hubCalls.push(pathname);
      // ref-bind-1b：模擬帳本連不上，或帳本其實處理了但回應在半路掉了
      if (net.down) throw new Error("hub down");
      const res = await pointsHubWorker.fetch(req, hubEnv);
      if (net.loseSettleResponse && pathname === "/v1/referrals/settle-order") {
        return new Response(JSON.stringify({ ok: false, code: "UPSTREAM_TIMEOUT" }), { status: 504 });
      }
      return res;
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
  return { hubDb, hubEnv, geoDb, geoEnv, hubClient, hubCalls, mails, ctx, sentOtps, net };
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

// ============================================================================
// ref-bind-1b：已退款訂單不可再結算
// 執行：node --test test/ref-bind-1b.test.js
// ============================================================================

const adminPost = async (t, cookie, path, body) => {
  const resp = await handleAdminApi(t.ctx(jsonPost(path, body, { Cookie: cookie })));
  return { status: resp.status, data: await resp.json() };
};
const hubCommission = (t, orderId) => t.hubDb.raw.prepare("SELECT * FROM partner_commissions WHERE order_ref = ?").get(orderId);
const hubOrder = (t, orderId) => t.hubDb.raw.prepare("SELECT * FROM referral_orders WHERE order_ref = ?").get(orderId);
const hubFreePoints = (t, id) => Number(t.hubDb.raw.prepare("SELECT free_points FROM point_accounts WHERE id = ?").get(id).free_points);

/** 結帳後送綠界付款通知；回傳訂單編號、通知回應文字、可重送同一則通知的函式 */
async function checkoutAndNotify(t, body = {}) {
  const co = await createPlanCheckout(t, body);
  assert.equal(co.resp.status, 200, JSON.stringify(co.data));
  const send = async () => {
    const r = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: co.data.params.MerchantTradeNo, TradeAmt: "3800" })));
    return r.text();
  };
  return { orderId: co.data.order_id, first: await send(), resend: send };
}

async function releaseAfterDays(t, days) {
  const { buildSignedHeaders } = await import(`${HUB_ROOT}/src/auth.js`);
  const nowSec = NOW_SEC + days * 86400;
  const env = { ...t.hubEnv, TEST_NOW_SEC: nowSec };
  const pathname = "/v1/admin/referrals/release-matured";
  const res = await pointsHubWorker.fetch(
    new Request(`https://points-internal.cccnan.art${pathname}`, {
      method: "POST",
      headers: await buildSignedHeaders({ caller: "geo_web", timestamp: nowSec, method: "POST", pathname, rawBody: "{}", secret: TEST_SECRET }),
      body: "{}",
    }),
    env
  );
  const data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  return data;
}

test("G1B-1 夥伴：帳本掛掉→付款回呼→標記退款→按「補結算」：擋下，不得產生分潤", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "g1b1.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "g1b1.buyer@example.com");
  await hubBind(t, partner, buyer);

  t.net.down = true;
  const pay = await checkoutAndNotify(t, { buyer_email: "g1b1.buyer@example.com" });
  assert.equal(pay.first, "0|Retry Later");
  assert.equal(orderRow(t, pay.orderId).settle_status, "failed");
  t.net.down = false;

  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const rm = await adminPost(t, cookie, "/api/admin/pay/orders/refund-mark", { order_id: pay.orderId });
  assert.equal(rm.status, 200, JSON.stringify(rm.data));
  assert.ok(orderRow(t, pay.orderId).refunded_at > 0);
  assert.equal(orderRow(t, pay.orderId).settle_status, "cancelled_refunded", "退款後結算狀態要改成不可再結算");
  assert.equal(rm.data.order.settle_status, "cancelled_refunded");

  const retry = await adminPost(t, cookie, "/api/admin/pay/orders/settle-retry", { order_id: pay.orderId });
  assert.equal(retry.status, 409, JSON.stringify(retry.data));
  assert.equal(retry.data.code ?? retry.data.error, "ORDER_REFUNDED");
  assert.equal(hubCommission(t, pay.orderId), undefined, "已退款的訂單不得產生夥伴分潤");
  assert.equal(orderRow(t, pay.orderId).settle_status, "cancelled_refunded");
  assert.ok(!eventKinds(t, pay.orderId).includes("settled"));
});

test("G1B-2 一般推薦人：帳本掛掉→付款回呼→標記退款→綠界重送通知：回 1|OK 但不結算，7 天後不得發 120 點", async () => {
  const t = createTestEnv();
  const referrer = await hubAccount(t, "g1b2.ref@example.com");
  const buyer = await hubAccount(t, "g1b2.buyer@example.com");
  await hubBind(t, referrer, buyer);

  t.net.down = true;
  const pay = await checkoutAndNotify(t, { buyer_email: "g1b2.buyer@example.com" });
  assert.equal(pay.first, "0|Retry Later");
  t.net.down = false;

  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const rm = await adminPost(t, cookie, "/api/admin/pay/orders/refund-mark", { order_id: pay.orderId });
  assert.equal(rm.status, 200, JSON.stringify(rm.data));

  const before = t.hubCalls.length;
  assert.equal(await pay.resend(), "1|OK", "已退款的單不用再請綠界重送");
  assert.ok(!t.hubCalls.slice(before).includes("/v1/referrals/settle-order"), "已退款不可以再送帳本結算");
  const ro = hubOrder(t, pay.orderId);
  assert.ok(!ro || ro.status === "refunded", "帳本不可以留下會入帳的訂單");

  const rel = await releaseAfterDays(t, 8);
  assert.equal(rel.points_grants.length, 0);
  assert.equal(hubFreePoints(t, referrer.id), 0, "已退款訂單不得在 7 天後發 120 點");
});

test("G1B-3 修正前就已經「退款但結算狀態還是失敗」的舊資料：重送通知與補結算都不結算，狀態自動改正", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "g1b3.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "g1b3.buyer@example.com");
  await hubBind(t, partner, buyer);
  t.net.down = true;
  const pay = await checkoutAndNotify(t, { buyer_email: "g1b3.buyer@example.com" });
  t.net.down = false;
  // 模擬舊版 refund-mark 留下的資料：只寫 refunded_at，settle_status 還是 failed
  t.geoDb.raw.prepare("UPDATE geo_pay_orders SET refunded_at = ?, refund_note = '舊版標記' WHERE id = ?").run(NOW_SEC, pay.orderId);
  assert.equal(orderRow(t, pay.orderId).settle_status, "failed");

  assert.equal(await pay.resend(), "1|OK");
  assert.equal(hubCommission(t, pay.orderId), undefined);
  assert.equal(orderRow(t, pay.orderId).settle_status, "cancelled_refunded");

  // 舊版標記退款時沒通報帳本：收尾時要補通報，帳本才會記得這筆已退款
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS c FROM referral_order_refunds WHERE order_ref = ?").get(pay.orderId).c, 1);

  t.geoDb.raw.prepare("UPDATE geo_pay_orders SET settle_status = 'failed' WHERE id = ?").run(pay.orderId);
  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const retry = await adminPost(t, cookie, "/api/admin/pay/orders/settle-retry", { order_id: pay.orderId });
  assert.equal(retry.status, 409);
  assert.equal(hubCommission(t, pay.orderId), undefined);

  // 帳本連不上時：重送通知請綠界晚點再送、補結算請站長再按；兩者都不結算，狀態不亂改
  t.geoDb.raw.prepare("UPDATE geo_pay_orders SET settle_status = 'failed' WHERE id = ?").run(pay.orderId);
  t.net.down = true;
  assert.equal(await pay.resend(), "0|Retry Later");
  const retryDown = await adminPost(t, cookie, "/api/admin/pay/orders/settle-retry", { order_id: pay.orderId });
  assert.equal(retryDown.status, 502);
  assert.equal(orderRow(t, pay.orderId).settle_status, "failed");
  t.net.down = false;
  assert.equal(await pay.resend(), "1|OK");
  assert.equal(orderRow(t, pay.orderId).settle_status, "cancelled_refunded");
  assert.equal(hubCommission(t, pay.orderId), undefined);
  assert.ok(!t.hubCalls.includes("/v1/referrals/settle-order") || t.hubCalls.filter((p) => p === "/v1/referrals/settle-order").length === 1, "只有付款當下那一次嘗試結算");
});

test("G1B-4 帳本其實結算了但回應掉了（GEO 顯示結算失敗）→ 標記退款要把帳本那筆分潤沖銷", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "g1b4.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "g1b4.buyer@example.com");
  await hubBind(t, partner, buyer);
  t.net.loseSettleResponse = true;
  const pay = await checkoutAndNotify(t, { buyer_email: "g1b4.buyer@example.com" });
  t.net.loseSettleResponse = false;
  assert.equal(orderRow(t, pay.orderId).settle_status, "failed");
  assert.equal(hubCommission(t, pay.orderId).status, "pending", "前提：帳本其實已經建了分潤");

  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const rm = await adminPost(t, cookie, "/api/admin/pay/orders/refund-mark", { order_id: pay.orderId });
  assert.equal(rm.status, 200, JSON.stringify(rm.data));
  assert.equal(rm.data.clawback.clawback_type, "partner_commission");
  assert.equal(hubCommission(t, pay.orderId).status, "clawed_back");
  assert.equal(orderRow(t, pay.orderId).settle_status, "cancelled_refunded");
  const rel = await releaseAfterDays(t, 8);
  assert.equal(rel.commissions_payable, 0);
});

test("G1B-5 結算失敗的單標記退款時帳本連不上 → 不標記、請站長再按一次；帳本恢復後標記成功，之後任何來源再送這筆都不結算", async () => {
  const t = createTestEnv();
  const partner = await hubPartner(t, "g1b5.partner@example.com", "沐光花店");
  const buyer = await hubAccount(t, "g1b5.buyer@example.com");
  await hubBind(t, partner, buyer);
  t.net.down = true;
  const pay = await checkoutAndNotify(t, { buyer_email: "g1b5.buyer@example.com" });
  const cookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const fail1 = await adminPost(t, cookie, "/api/admin/pay/orders/refund-mark", { order_id: pay.orderId });
  assert.equal(fail1.status, 502);
  assert.equal(orderRow(t, pay.orderId).refunded_at, null);
  t.net.down = false;

  const rm = await adminPost(t, cookie, "/api/admin/pay/orders/refund-mark", { order_id: pay.orderId });
  assert.equal(rm.status, 200, JSON.stringify(rm.data));
  // 帳本端也記得這筆已退款：就算有人繞過 GEO 直接再送結算，也不發
  const direct = await hub(t, "POST", "/v1/referrals/settle-order", {
    buyer_email: "g1b5.buyer@example.com",
    order_source: "geo_audit_3800",
    order_ref: pay.orderId,
    gross_cash_twd: 3800,
    direct_cost_twd: 0,
    idempotency_key: `geo-pay:geo_audit_3800:${pay.orderId}`,
  });
  assert.equal(direct.ok, true, JSON.stringify(direct));
  assert.equal(direct.settled, false);
  assert.equal(direct.reason, "ORDER_REFUNDED");
  assert.equal(hubCommission(t, pay.orderId), undefined);

  // 沒有推薦可結算的單（沒留信箱）：標記退款不需要帳本，帳本掛掉也能標
  t.net.down = true;
  const co = await createPlanCheckout(t, { buyer_email: "" });
  if (co.resp.status === 200) {
    const r = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: co.data.params.MerchantTradeNo, TradeAmt: "3800" })));
    assert.equal(await r.text(), "1|OK");
    assert.equal(orderRow(t, co.data.order_id).settle_status, "skipped_no_ref");
    const rm2 = await adminPost(t, cookie, "/api/admin/pay/orders/refund-mark", { order_id: co.data.order_id });
    assert.equal(rm2.status, 200, JSON.stringify(rm2.data));
    assert.equal(orderRow(t, co.data.order_id).settle_status, "skipped_no_ref");
  }
});

test("G1B-6 後台與通知信認得新狀態「已退款，不結算」；已退款的單不出現「補結算」按鈕", async () => {
  const adminSrc = readFileSync(resolve(GEO_ROOT, "admin/admin.js"), "utf8");
  assert.match(adminSrc, /cancelled_refunded:\s*"已退款，不結算推薦"/);
  assert.match(adminSrc, /o\.settle_status === "failed" && !o\.refunded_at/);
  const paySrc = readFileSync(resolve(GEO_ROOT, "functions/lib/geo-pay.js"), "utf8");
  assert.match(paySrc, /cancelled_refunded:\s*"已退款，不結算推薦"/);
});
