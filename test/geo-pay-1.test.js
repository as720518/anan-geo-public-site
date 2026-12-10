// geo-pay-1：綠界線上付款（固定方案＋客製付款單）測試。
// 跑法：node --test test/geo-pay-1.test.js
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

function createTestEnv(extraEnv = {}) {
  const hubDb = createSqliteD1(hubSchemaSql);
  const hubEnv = {
    DB: hubDb,
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    TEST_NOW_SEC: NOW_SEC,
    EMAIL_SENDER: async () => ({ ok: true, id: "otp" }),
  };
  const hubCalls = [];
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
  return { hubDb, geoDb, geoEnv, hubClient, hubCalls, mails, ctx };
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

test("① CheckMacValue：正式程式與獨立實作一致；改一個欄位就驗不過", async () => {
  const params = {
    MerchantID: "3002607", MerchantTradeNo: "GTEST0001", MerchantTradeDate: "2026/11/27 21:00:00",
    PaymentType: "aio", TotalAmount: "3800", TradeDesc: "阿男 GEO 實戰工坊", ItemName: "基礎健檢與 20 題診斷報告 (~test')",
    ReturnURL: "https://anangeo.com/api/pay/ecpay-return", ChoosePayment: "ALL", EncryptType: "1",
  };
  const { hashKey, hashIv } = ECPAY_STAGE_TEST_CONFIG;
  const mac = await computeCheckMacValue(params, hashKey, hashIv);
  assert.equal(mac, referenceMac(params, hashKey, hashIv));
  assert.match(mac, /^[0-9A-F]{64}$/);
  assert.equal(await verifyCheckMacValue({ ...params, CheckMacValue: mac }, hashKey, hashIv), true);
  assert.equal(await verifyCheckMacValue({ ...params, TotalAmount: "1", CheckMacValue: mac }, hashKey, hashIv), false);
  assert.equal(await verifyCheckMacValue({ ...params }, hashKey, hashIv), false, "沒帶 CheckMacValue 一律不過");
  assert.equal(await verifyCheckMacValue({ ...params, CheckMacValue: mac }, "wrongkey", hashIv), false);
});

test("② 金鑰設定：三個都沒設用測試商店；三個都設才是正式；只設一部分一律拒絕（不混用）", () => {
  const stage = getEcpayConfig({});
  assert.equal(stage.ok, true);
  assert.equal(stage.config.isStage, true);
  assert.equal(stage.config.merchantId, ECPAY_STAGE_TEST_CONFIG.merchantId);
  assert.match(stage.config.actionUrl, /payment-stage\.ecpay\.com\.tw/);

  const live = getEcpayConfig(FAKE_LIVE);
  assert.equal(live.ok, true);
  assert.equal(live.config.isStage, false);
  assert.equal(live.config.actionUrl, ECPAY_LIVE_ACTION_URL);
  assert.match(ECPAY_LIVE_ACTION_URL, /^https:\/\/payment\.ecpay\.com\.tw\//);

  assert.equal(getEcpayConfig({ ECPAY_MERCHANT_ID: "9990001" }).ok, false);
  assert.equal(getEcpayConfig({ ECPAY_HASH_KEY: "x", ECPAY_HASH_IV: "y" }).ok, false);
});

test("③ 固定方案：金額只由伺服器價目表決定，前端塞金額無效；不加手續費；未知方案拒絕", async () => {
  const t = createTestEnv();
  assert.equal(GEO_PAY_PLANS["entry-audit"].amountTwd, 3800);
  assert.equal(GEO_PAY_PLANS["entry-audit"].orderSource, "geo_audit_3800");

  const { resp, data } = await createPlanCheckout(t, { amount: 1, amount_twd: 1, TotalAmount: "1", price: 1 });
  assert.equal(resp.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.amount_twd, 3800);
  assert.equal(data.params.TotalAmount, "3800", "送綠界的金額＝方案價，不多不少（不加手續費）");
  assert.equal(data.params.ChoosePayment, "ALL");
  assert.equal(data.params.MerchantID, ECPAY_STAGE_TEST_CONFIG.merchantId);
  assert.equal(data.params.ReturnURL, `${ORIGIN}/api/pay/ecpay-return`);
  assert.match(data.params.MerchantTradeNo, /^[0-9A-Za-z]{1,20}$/);
  assert.equal(data.params.CheckMacValue, referenceMac(data.params, ECPAY_STAGE_TEST_CONFIG.hashKey, ECPAY_STAGE_TEST_CONFIG.hashIv));
  assert.match(data.action_url, /payment-stage\.ecpay\.com\.tw/);

  const row = orderRow(t, data.order_id);
  assert.equal(row.amount_twd, 3800);
  assert.equal(row.status, "pending");
  assert.equal(row.kind, "plan");
  assert.equal(row.order_source, "geo_audit_3800");

  const bad = await createPlanCheckout(t, { plan_id: "not-a-plan" });
  assert.equal(bad.resp.status, 400);
  const noMail = await createPlanCheckout(t, { buyer_email: "not-an-email" });
  assert.equal(noMail.resp.status, 400);

  // 一張訂單一筆交易：不拆單
  const attempts = t.geoDb.raw.prepare("SELECT amount_twd FROM geo_pay_attempts WHERE order_id = ?").all(data.order_id);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].amount_twd, 3800);
});

test("④ 回呼驗簽失敗：回 0|…、訂單不變、不通知、不結算", async () => {
  const t = createTestEnv();
  const { data } = await createPlanCheckout(t);
  const base = { MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" };

  const r1 = await handlePayApi(t.ctx(ecpayCallback(base, { tamperMac: true })));
  assert.equal(r1.status, 400);
  assert.match(await r1.text(), /^0\|/);

  const r2 = await handlePayApi(t.ctx(ecpayCallback(base, { key: "AttackerKey00000", iv: "AttackerIv000000" })));
  assert.equal(r2.status, 400);

  // 簽章正確但特店編號不是我們的
  const r3 = await handlePayApi(t.ctx(ecpayCallback({ ...base, MerchantID: "1234567" })));
  assert.equal(r3.status, 400);
  assert.match(await r3.text(), /^0\|/);

  const row = orderRow(t, data.order_id);
  assert.equal(row.status, "pending");
  assert.equal(row.paid_at, null);
  assert.equal(t.mails.length, 0);
  assert.equal(t.hubCalls.length, 0);
});

test("⑤ 回呼金額與訂單不符：拒絕、訂單維持未付款", async () => {
  const t = createTestEnv();
  const { data } = await createPlanCheckout(t);
  for (const amt of ["1", "3799", "3801", "38000", "abc", ""]) {
    const r = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: amt })));
    assert.equal(r.status, 400, `TradeAmt=${amt} 必須拒絕`);
    assert.match(await r.text(), /^0\|TradeAmt Error/);
  }
  assert.equal(orderRow(t, data.order_id).status, "pending");
  assert.equal(t.hubCalls.length, 0);
  assert.ok(eventKinds(t, data.order_id).includes("amount_mismatch"));

  const unknown = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: "GNOSUCHORDER0001", TradeAmt: "3800" })));
  assert.equal(unknown.status, 404);
});

test("⑥ 付款成功＋冪等：訂單已付款、通知阿男一次；同一筆回呼重送 5 次不重複記帳、不重複結算", async () => {
  const t = createTestEnv();
  const partner = await t.hubClient.upsertPartner({
    email: "partner10@example.com", partnerStatus: "active", partnerDisplayName: "十趴夥伴", partnerRateBps: 1000,
  });
  assert.equal(partner.ok, true);
  const refCode = partner.partner.ref_code;
  t.hubCalls.length = 0;

  const { data } = await createPlanCheckout(t, { ref_code: refCode });
  const cb = () => ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" });

  const first = await handlePayApi(t.ctx(cb()));
  assert.equal(first.status, 200);
  assert.equal(await first.text(), "1|OK");
  let row = orderRow(t, data.order_id);
  assert.equal(row.status, "paid");
  assert.equal(row.paid_amount_twd, 3800);
  assert.equal(row.ecpay_trade_no, "2611272129001234");
  assert.equal(row.paid_at, NOW_SEC);
  assert.equal(row.notify_status, "sent");
  assert.equal(row.settle_status, "settled");

  for (let i = 0; i < 5; i += 1) {
    const again = await handlePayApi(t.ctx(cb()));
    assert.equal(again.status, 200);
    assert.equal(await again.text(), "1|OK");
  }
  row = orderRow(t, data.order_id);
  assert.equal(row.status, "paid");
  assert.equal(eventKinds(t, data.order_id).filter((k) => k === "paid").length, 1, "只記一次入帳");
  assert.equal(t.mails.length, 1, "只通知一次");
  assert.deepEqual(t.mails[0].body.to, ["owner@example.com"]);
  assert.match(t.mails[0].body.subject, /3,800/);

  const comms = t.hubDb.raw.prepare("SELECT * FROM partner_commissions").all();
  assert.equal(comms.length, 1, "分潤只結算一次");
  assert.equal(comms[0].order_source, "geo_audit_3800");
  assert.equal(comms[0].order_ref, data.order_id);
  assert.equal(comms[0].gross_cash_twd, 3800);
  assert.equal(comms[0].commission_twd, 380);
  assert.equal(t.hubCalls.filter((p) => p === "/v1/referrals/settle-order").length, 1);
});

test("⑦ 推薦結算只在「付款成功且有 ref_code」時發生", async () => {
  const t = createTestEnv();
  // 沒有 ref_code：付款成功也不呼叫 points-hub
  const a = await createPlanCheckout(t);
  const ra = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: a.data.params.MerchantTradeNo, TradeAmt: "3800" })));
  assert.equal(await ra.text(), "1|OK");
  assert.equal(orderRow(t, a.data.order_id).status, "paid");
  assert.equal(orderRow(t, a.data.order_id).settle_status, "skipped_no_ref");
  assert.equal(t.hubCalls.length, 0);

  // 有 ref_code 但付款失敗／只是取號：不結算
  const b = await createPlanCheckout(t, { ref_code: "ABCD1234" });
  for (const code of ["10100058", "2", "10100073"]) {
    const rb = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: b.data.params.MerchantTradeNo, TradeAmt: "3800", RtnCode: code })));
    assert.equal(await rb.text(), "1|OK");
  }
  assert.equal(orderRow(t, b.data.order_id).status, "pending");
  assert.equal(t.hubCalls.length, 0);
  assert.equal(t.mails.length, 1, "只有 a 那筆通知");

  // ref_code 格式不對：建單時就丟掉，不帶進訂單
  const c = await createPlanCheckout(t, { ref_code: "<script>" });
  assert.equal(c.resp.status, 200);
  assert.equal(orderRow(t, c.data.order_id).ref_code, null);
});

test("⑧ points-hub 暫時失敗：訂單仍記為已付款並回 1|OK 前先標記待補；綠界重送時補結算且不重複", async () => {
  const t = createTestEnv();
  const partner = await t.hubClient.upsertPartner({
    email: "p2@example.com", partnerStatus: "active", partnerDisplayName: "夥伴二", partnerRateBps: 1000,
  });
  const { data } = await createPlanCheckout(t, { ref_code: partner.partner.ref_code });
  const brokenHub = { settleOfflineDeal: async () => ({ ok: false, status: 502, error: "HUB_DOWN", message: "down" }) };
  const cb = () => ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" });

  const r1 = await handlePayApi(t.ctx(cb(), { pointsHub: brokenHub }));
  assert.equal(r1.status, 500, "結算沒成功就不回 1|OK，讓綠界重送");
  assert.equal(orderRow(t, data.order_id).status, "paid", "錢已收到就一定記帳");
  assert.equal(orderRow(t, data.order_id).settle_status, "failed");

  const r2 = await handlePayApi(t.ctx(cb()));
  assert.equal(await r2.text(), "1|OK");
  assert.equal(orderRow(t, data.order_id).settle_status, "settled");
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS n FROM partner_commissions").get().n, 1);
  assert.equal(t.mails.length, 1);
});

test("⑨ 後台付款單：要站長身分（未登入 401、合夥人 403）；金額只存伺服器；網址只帶權杖", async () => {
  const t = createTestEnv();
  const body = { customer_name: "X", item_name: "Y", amount_twd: 5000 };
  const unauth = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/invoices", body)));
  assert.equal(unauth.status, 401);

  const partnerCookie = await loginCookie(t.geoEnv, TEST_PARTNER_CODE, "partner", "業務小美");
  for (const [method, path] of [["POST", "/api/admin/pay/invoices"], ["GET", "/api/admin/pay/orders"], ["POST", "/api/admin/pay/invoices/void"], ["POST", "/api/admin/pay/invoices/relink"]]) {
    const req = new Request(`${ORIGIN}${path}`, {
      method,
      headers: { Cookie: partnerCookie, "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify({ ...body, order_id: "GPX" }) : undefined,
    });
    const resp = await geoWorker.fetch(req, t.geoEnv);
    assert.equal(resp.status, 403, `合夥人 ${method} ${path} 必須 403`);
  }
  assert.equal(t.geoDb.raw.prepare("SELECT name FROM sqlite_master WHERE name='geo_pay_orders'").all().length <= 1, true);

  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  for (const badAmount of [0, -100, 1.5, "abc", 200000]) {
    const bad = await createInvoice(t, adminCookie, { amount_twd: badAmount });
    assert.equal(bad.resp.status, 400, `金額 ${badAmount} 必須拒絕`);
  }
  const small = await createInvoice(t, adminCookie, { amount_twd: 1 });
  assert.equal(small.resp.status, 200, "不設最低金額門檻");

  const { resp, data } = await createInvoice(t, adminCookie);
  assert.equal(resp.status, 200);
  assert.match(data.pay_url, /^http:\/\/localhost:8787\/pay\/\?t=[A-Za-z0-9_-]{40,}$/);
  assert.equal(data.pay_url.includes("14200"), false, "網址不帶金額");
  const token = new URL(data.pay_url).searchParams.get("t");
  const row = orderRow(t, data.invoice.id);
  assert.equal(row.kind, "invoice");
  assert.equal(row.amount_twd, 14200);
  assert.equal(row.order_source, "geo_project");
  assert.notEqual(row.token_hash, token, "資料庫只存權杖雜湊");
  assert.equal(JSON.stringify(row).includes(token), false);

  // 客戶端看付款單
  const view = await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/invoice?t=${token}`)));
  assert.equal(view.status, 200);
  const viewData = await view.json();
  assert.equal(viewData.invoice.amount_twd, 14200);
  assert.equal(viewData.invoice.customer_name, "台南陳老闆");
  assert.equal(viewData.invoice.status, "pending");

  // 客戶端塞金額無效
  const co = await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token, amount_twd: 1, amount: 1 })));
  assert.equal(co.status, 200);
  const coData = await co.json();
  assert.equal(coData.params.TotalAmount, "14200");
  assert.equal(coData.amount_twd, 14200);

  // 亂猜權杖
  const guess = await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/invoice?t=${"A".repeat(43)}`)));
  assert.equal(guess.status, 404);

  // 後台清單看得到
  const list = await handleAdminApi(t.ctx(new Request(`${ORIGIN}/api/admin/pay/orders`, { headers: { Cookie: adminCookie } })));
  assert.equal(list.status, 200);
  const listData = await list.json();
  const found = listData.orders.find((o) => o.id === data.invoice.id);
  assert.equal(found.amount_twd, 14200);
  assert.equal(found.status, "pending");
  assert.equal(JSON.stringify(listData).includes("token_hash"), false);
});

test("⑩ 付款單一次性／可作廢／到期／重新產生連結", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const tokenOf = (d) => new URL(d.pay_url).searchParams.get("t");
  const checkout = (token, more = {}) => handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token }), more));

  // 一次性：付過不能再付
  const a = await createInvoice(t, adminCookie);
  const aCo = await (await checkout(tokenOf(a.data))).json();
  const paid = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: aCo.params.MerchantTradeNo, TradeAmt: "14200" })));
  assert.equal(await paid.text(), "1|OK");
  assert.equal(orderRow(t, a.data.invoice.id).status, "paid");
  const again = await checkout(tokenOf(a.data));
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, "ALREADY_PAID");
  const paidVoid = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/invoices/void", { order_id: a.data.invoice.id }, { Cookie: adminCookie })));
  assert.equal(paidVoid.status, 409, "已付款的單不能作廢");

  // 作廢
  const b = await createInvoice(t, adminCookie);
  const bCo = await (await checkout(tokenOf(b.data))).json();
  const voidResp = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/invoices/void", { order_id: b.data.invoice.id }, { Cookie: adminCookie })));
  assert.equal(voidResp.status, 200);
  assert.equal(orderRow(t, b.data.invoice.id).status, "void");
  const voided = await checkout(tokenOf(b.data));
  assert.equal(voided.status, 410);
  assert.equal((await voided.json()).code, "INVOICE_VOID");
  // 作廢後才進來的款（例如先取了 ATM 帳號）：記「待人工處理」、通知阿男、不自動結算
  t.mails.length = 0;
  const late = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: bCo.params.MerchantTradeNo, TradeAmt: "14200", TradeNo: "LATE0001" })));
  assert.equal(await late.text(), "1|OK");
  assert.equal(orderRow(t, b.data.invoice.id).status, "paid_review");
  assert.equal(t.mails.length, 1);
  assert.equal(t.hubCalls.filter((p) => p === "/v1/referrals/settle-order").length, 0);

  // 到期
  const c = await createInvoice(t, adminCookie, { expires_days: 3 });
  assert.equal(orderRow(t, c.data.invoice.id).expires_at, NOW_SEC + 3 * 86400);
  const before = await checkout(tokenOf(c.data), { now: (NOW_SEC + 3 * 86400 - 60) * 1000 });
  assert.equal(before.status, 200);
  const after = await checkout(tokenOf(c.data), { now: (NOW_SEC + 3 * 86400 + 1) * 1000 });
  assert.equal(after.status, 410);
  assert.equal((await after.json()).code, "INVOICE_EXPIRED");
  const viewExpired = await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/invoice?t=${tokenOf(c.data)}`), { now: (NOW_SEC + 4 * 86400) * 1000 }));
  assert.equal((await viewExpired.json()).invoice.status, "expired");

  // 重新產生連結：舊連結失效
  const d = await createInvoice(t, adminCookie);
  const relink = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/invoices/relink", { order_id: d.data.invoice.id }, { Cookie: adminCookie })));
  assert.equal(relink.status, 200);
  const relinkData = await relink.json();
  assert.notEqual(tokenOf(relinkData), tokenOf(d.data));
  assert.equal((await checkout(tokenOf(d.data))).status, 404);
  assert.equal((await checkout(tokenOf(relinkData))).status, 200);
});

test("⑪ 重複付款（同一張單兩次不同交易都成功）：只記帳一次，另記事件並通知阿男處理退款", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const inv = await createInvoice(t, adminCookie);
  const token = new URL(inv.data.pay_url).searchParams.get("t");
  const co1 = await (await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token })))).json();
  const co2 = await (await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token })))).json();
  assert.notEqual(co1.params.MerchantTradeNo, co2.params.MerchantTradeNo);

  await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: co1.params.MerchantTradeNo, TradeAmt: "14200", TradeNo: "T0001" })));
  const dup = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: co2.params.MerchantTradeNo, TradeAmt: "14200", TradeNo: "T0002" })));
  assert.equal(await dup.text(), "1|OK");
  const row = orderRow(t, inv.data.invoice.id);
  assert.equal(row.status, "paid");
  assert.equal(row.ecpay_trade_no, "T0001");
  const kinds = eventKinds(t, inv.data.invoice.id);
  assert.equal(kinds.filter((k) => k === "paid").length, 1);
  assert.equal(kinds.filter((k) => k === "duplicate_payment").length, 1);
  assert.equal(t.mails.length, 2, "入帳通知＋重複付款通知");
  // 重複付款的那筆回呼再重送，不再多發通知
  await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: co2.params.MerchantTradeNo, TradeAmt: "14200", TradeNo: "T0002" })));
  assert.equal(t.mails.length, 2);
});

test("⑫ 正式金鑰模式：綠界後台「模擬付款」不算付款；金鑰值不出現在任何回應", async () => {
  const t = createTestEnv(FAKE_LIVE);
  const { resp, data } = await createPlanCheckout(t);
  assert.equal(resp.status, 200);
  assert.equal(data.params.MerchantID, FAKE_LIVE.ECPAY_MERCHANT_ID);
  assert.equal(data.action_url, ECPAY_LIVE_ACTION_URL);
  const text = JSON.stringify(data);
  assert.equal(text.includes(FAKE_LIVE.ECPAY_HASH_KEY), false);
  assert.equal(text.includes(FAKE_LIVE.ECPAY_HASH_IV), false);

  const opts = { key: FAKE_LIVE.ECPAY_HASH_KEY, iv: FAKE_LIVE.ECPAY_HASH_IV };
  const base = { MerchantID: FAKE_LIVE.ECPAY_MERCHANT_ID, MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" };
  const sim = await handlePayApi(t.ctx(ecpayCallback({ ...base, SimulatePaid: "1" }, opts)));
  assert.equal(await sim.text(), "1|OK");
  assert.equal(orderRow(t, data.order_id).status, "pending", "正式環境的模擬付款不入帳");
  assert.ok(eventKinds(t, data.order_id).includes("simulate_ignored"));

  // 用測試商店金鑰簽的回呼，在正式模式一律驗不過
  const stageSigned = await handlePayApi(t.ctx(ecpayCallback(base)));
  assert.equal(stageSigned.status, 400);

  const real = await handlePayApi(t.ctx(ecpayCallback(base, opts)));
  assert.equal(await real.text(), "1|OK");
  assert.equal(orderRow(t, data.order_id).status, "paid");

  // 金鑰只設一部分：建單直接 503，不會退回測試商店
  const half = createTestEnv({ ECPAY_MERCHANT_ID: "9990001" });
  const halfResp = await createPlanCheckout(half);
  assert.equal(halfResp.resp.status, 503);
});

test("⑬ 付款狀態查詢與建單頻率限制", async () => {
  const t = createTestEnv();
  const { data } = await createPlanCheckout(t);
  const st = await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/status?o=${data.order_id}`)));
  assert.equal(st.status, 200);
  const stData = await st.json();
  assert.equal(stData.status, "pending");
  assert.equal(stData.amount_twd, 3800);
  assert.equal("buyer_email" in stData, false, "狀態查詢不回個資");
  assert.equal(JSON.stringify(stData).includes("boss@example.com"), false);
  const none = await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/status?o=GPNOPE`)));
  assert.equal(none.status, 404);

  const plan = await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plan?id=entry-audit`)));
  assert.equal((await plan.json()).plan.amount_twd, 3800);

  let last;
  for (let i = 0; i < 12; i += 1) last = (await createPlanCheckout(t)).resp;
  assert.equal(last.status, 429, "同一 IP 一小時內建單太多次要擋");
});

test("⑭ 路由與靜態檔：worker.js 接 /api/pay/*；首頁健檢卡有線上付款入口；付款頁不被搜尋、不外洩來源網址；四不准", async () => {
  const t = createTestEnv();
  const viaWorker = await geoWorker.fetch(new Request(`${ORIGIN}/api/pay/plan?id=entry-audit`), t.geoEnv);
  assert.equal(viaWorker.status, 200);
  assert.equal((await viaWorker.json()).plan.amount_twd, 3800);

  const home = readFileSync(resolve(GEO_ROOT, "index.html"), "utf8");
  assert.match(home, /href="\/pay\/\?plan=entry-audit"/);
  assert.match(home, /線上付款/);

  const payHtml = readFileSync(resolve(GEO_ROOT, "pay/index.html"), "utf8");
  assert.match(payHtml, /<meta name="robots" content="noindex/);
  assert.match(payHtml, /<meta name="referrer" content="no-referrer"/);
  const payJs = readFileSync(resolve(GEO_ROOT, "pay/pay.js"), "utf8");
  assert.equal(/TotalAmount\s*[:=]/.test(payJs), false, "前端不自己組金額");
  // geo-plans-1：阿男要求寫「不加收手續費」，所以「加收…手續費」只在前面不是「不」時才算違規
  assert.equal(/手續費.{0,6}(加收|另計|外加)|(?<!不)加收.{0,6}手續費|最低(刷卡|消費)金額/.test(payHtml + payJs), false);
  assert.equal(/(?<!不)加收.{0,6}手續費/.test("要加收 2% 手續費"), true, "正則仍抓得到真的加收手續費");

  const srcs = ["functions/lib/ecpay.js", "functions/lib/geo-pay.js", "functions/api/pay.js"].map((p) => readFileSync(resolve(GEO_ROOT, p), "utf8")).join("\n");
  assert.equal(/console\.(log|info|debug)\(/.test(srcs), false, "金流程式不印 log");
  assert.equal(/HashKey|hashKey/.test(readFileSync(resolve(GEO_ROOT, "pay/pay.js"), "utf8")), false);

  const ignore = readFileSync(resolve(GEO_ROOT, ".assetsignore"), "utf8");
  for (const must of ["test/", "functions/", "*.bak-*", "wrangler.jsonc"]) assert.ok(ignore.includes(must), `.assetsignore 要排除 ${must}`);
});

test("⑮ 線上掛公開測試金鑰（沒開 GEO_PAY_STAGE_PUBLIC）：一般客人不能付款、站長登入才能測；測試金鑰簽的付款通知被拒", async () => {
  const t = createTestEnv({ GEO_PAY_STAGE_PUBLIC: undefined });
  const partner = await t.hubClient.upsertPartner({
    email: "p15@example.com", partnerStatus: "active", partnerDisplayName: "夥伴十五", partnerRateBps: 1000,
  });
  t.hubCalls.length = 0;

  // 一般客人：方案顯示尚未開放、建單 403、沒有任何訂單被建立
  const plan = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plan?id=entry-audit`)))).json();
  assert.equal(plan.online_available, false);
  assert.equal(plan.is_test, true);
  const pub = await createPlanCheckout(t, { ref_code: partner.partner.ref_code });
  assert.equal(pub.resp.status, 403);
  assert.equal(pub.data.code, "ONLINE_PAY_NOT_OPEN");
  assert.equal(pub.data.params, undefined);

  // 合夥人身分也不行
  const partnerCookie = await loginCookie(t.geoEnv, TEST_PARTNER_CODE, "partner", "業務小美");
  const asPartner = await handlePayApi(t.ctx(jsonPost("/api/pay/checkout", { plan_id: "entry-audit", customer_name: "X", buyer_email: "x@example.com" }, { Cookie: partnerCookie })));
  assert.equal(asPartner.status, 403);

  // 站長登入：可以走完整流程做測試
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const planAdmin = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plan?id=entry-audit`, { headers: { Cookie: adminCookie } })))).json();
  assert.equal(planAdmin.online_available, true);
  const co = await handlePayApi(t.ctx(jsonPost("/api/pay/checkout", {
    plan_id: "entry-audit", customer_name: "站長測試", buyer_email: "boss@example.com", ref_code: partner.partner.ref_code,
  }, { Cookie: adminCookie })));
  assert.equal(co.status, 200);
  const coData = await co.json();
  assert.equal(coData.is_test, true);
  assert.equal(orderRow(t, coData.order_id).is_stage, 1);

  // 付款單：客人拿到連結也不能付，站長可以
  const inv = await createInvoice(t, adminCookie);
  const token = new URL(inv.data.pay_url).searchParams.get("t");
  const view = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/invoice?t=${token}`)))).json();
  assert.equal(view.online_available, false);
  assert.equal((await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token })))).status, 403);
  assert.equal((await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token }, { Cookie: adminCookie })))).status, 200);

  // geo-pay-1b（H-1）：用公開測試金鑰簽的「付款成功」在受限模式一律被拒，訂單不變、不寄信、不結算
  const paid = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: coData.params.MerchantTradeNo, TradeAmt: "3800" })));
  assert.equal(paid.status, 403);
  assert.equal(await paid.text(), "0|Order Not Allowed");
  const row = orderRow(t, coData.order_id);
  assert.equal(row.status, "pending");
  assert.equal(row.paid_at, null);
  assert.equal(t.hubCalls.filter((p) => p === "/v1/referrals/settle-order").length, 0);
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS n FROM partner_commissions").get().n, 0);
  assert.equal(t.mails.length, 0);
});

test("⑯ 補結算與首頁按鈕：結算失敗的單站長可補；首頁線上付款按鈕預設隱藏，伺服器說開放才顯示", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const partner = await t.hubClient.upsertPartner({
    email: "p16@example.com", partnerStatus: "active", partnerDisplayName: "夥伴十六", partnerRateBps: 1000,
  });
  const { data } = await createPlanCheckout(t, { ref_code: partner.partner.ref_code });
  const badHub = { settleOfflineDeal: async () => ({ ok: false, status: 400, error: "INVALID_EMAIL", message: "bad" }) };
  const r1 = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" }), { pointsHub: badHub }));
  assert.equal(await r1.text(), "1|OK", "資料問題（4xx）重送也不會好，不叫綠界一直重送");
  assert.equal(orderRow(t, data.order_id).settle_status, "failed");

  const retry = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/orders/settle-retry", { order_id: data.order_id }, { Cookie: adminCookie })));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).ok, true);
  assert.equal(orderRow(t, data.order_id).settle_status, "settled");
  assert.equal(t.hubDb.raw.prepare("SELECT COUNT(*) AS n FROM partner_commissions").get().n, 1);
  const again = await handleAdminApi(t.ctx(jsonPost("/api/admin/pay/orders/settle-retry", { order_id: data.order_id }, { Cookie: adminCookie })));
  assert.equal(again.status, 409);
  assert.equal(t.mails.length, 1);

  // geo-home-live-1（12-02 首頁瘦身）：完整價目表與付款鈕搬到 /all/。
  const home = readFileSync(resolve(GEO_ROOT, "all/index.html"), "utf8");
  assert.match(home, /<a[^>]*href="\/pay\/\?plan=entry-audit"[^>]*data-pay-online[^>]*hidden/);
  const appJs = readFileSync(resolve(GEO_ROOT, "app.js"), "utf8");
  assert.match(appJs, /online_available/);
  const adminHtml = readFileSync(resolve(GEO_ROOT, "admin/index.html"), "utf8");
  assert.match(adminHtml, /id="pay-invoice-form"/);
  assert.match(adminHtml, /id="pay-orders-list"/);
});

test("⑰ ATM／超商取號通知：驗簽後只記錄，訂單維持未付款、不通知、不結算；簽章錯一樣拒絕", async () => {
  const t = createTestEnv();
  const { data } = await createPlanCheckout(t, { ref_code: "ABCD1234" });
  assert.equal(data.params.PaymentInfoURL, `${ORIGIN}/api/pay/ecpay-payment-info`);
  const info = { MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800", RtnCode: "2", RtnMsg: "Get VirtualAccount Succeeded", PaymentType: "ATM_TAISHIN", BankCode: "812", vAccount: "9103522175887271", ExpireDate: "2026/11/30" };
  const path = "/api/pay/ecpay-payment-info";

  const bad = await handlePayApi(t.ctx(ecpayCallback(info, { path, tamperMac: true })));
  assert.equal(bad.status, 400);
  assert.equal(eventKinds(t, data.order_id).includes("payment_info"), false);

  const ok = await handlePayApi(t.ctx(ecpayCallback(info, { path })));
  assert.equal(await ok.text(), "1|OK");
  // 就算有人把「付款成功」的內容打到取號通知網址，也不會入帳
  const sneaky = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800", RtnCode: "1" }, { path })));
  assert.equal(await sneaky.text(), "1|OK");

  const row = orderRow(t, data.order_id);
  assert.equal(row.status, "pending");
  assert.equal(row.paid_at, null);
  assert.equal(eventKinds(t, data.order_id).filter((k) => k === "payment_info").length, 2);
  assert.equal(t.mails.length, 0);
  assert.equal(t.hubCalls.length, 0);
  const ev = t.geoDb.raw.prepare("SELECT detail FROM geo_pay_events WHERE order_id = ? AND kind = 'payment_info'").get(data.order_id);
  assert.equal(ev.detail.includes("9103522175887271"), false, "不存虛擬帳號");
});

// ───────────────────────── geo-pay-1b（DeepSeek 判定 H-1）─────────────────────────

function prodPost(path, body, headers = {}) {
  return new Request(`${PROD_ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9", ...headers },
    body: JSON.stringify(body),
  });
}

function assertUntouched(t, orderId, label) {
  const row = orderRow(t, orderId);
  assert.equal(row.status, "pending", `${label}：訂單維持未付款`);
  assert.equal(row.paid_at, null, `${label}：沒有付款時間`);
  assert.deepEqual(eventKinds(t, orderId).filter((k) => k !== "created" && k !== "checkout"), [], `${label}：沒有任何入帳／通知事件`);
  assert.equal(t.mails.length, 0, `${label}：不寄通知信`);
  assert.equal(t.hubCalls.filter((p) => p === "/v1/referrals/settle-order").length, 0, `${label}：不結算`);
}

test("⑱ H-1 正式站掛公開測試金鑰（受限模式）：用測試金鑰偽造的『已付款』通知一律 403 0|Order Not Allowed，訂單不變", async () => {
  const t = createTestEnv({ GEO_PAY_STAGE_PUBLIC: undefined });
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  t.hubCalls.length = 0;

  // 站長自己建的測試單（受限模式下只有站長建得出來）
  const co = await handlePayApi(t.ctx(prodPost("/api/pay/checkout", {
    plan_id: "entry-audit", customer_name: "站長測試", buyer_email: "boss@example.com", ref_code: "ABCD1234",
  }, { Cookie: adminCookie })));
  assert.equal(co.status, 200);
  const plan = await co.json();
  const inv = await createInvoice(t, adminCookie);
  const token = new URL(inv.data.pay_url).searchParams.get("t");
  const ico = await handlePayApi(t.ctx(prodPost("/api/pay/invoice-checkout", { token }, { Cookie: adminCookie })));
  assert.equal(ico.status, 200);
  const invoice = await ico.json();

  for (const [label, order, amt] of [["固定方案", plan, "3800"], ["付款單", invoice, "14200"]]) {
    // 任何人（不帶 Cookie）拿公開測試金鑰簽一筆「付款成功」
    const forged = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: order.params.MerchantTradeNo, TradeAmt: amt, CustomField1: order.order_id }, { origin: PROD_ORIGIN })));
    assert.equal(forged.status, 403, `${label}：偽造通知被拒`);
    assert.equal(await forged.text(), "0|Order Not Allowed");
    // 取號通知網址也一樣拒絕
    const info = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: order.params.MerchantTradeNo, TradeAmt: amt, RtnCode: "2" }, { origin: PROD_ORIGIN, path: "/api/pay/ecpay-payment-info" })));
    assert.equal(info.status, 403);
    assert.equal(await info.text(), "0|Order Not Allowed");
    assertUntouched(t, order.order_id, label);
  }
});

test("⑲ H-1 正式網域就算有人誤設 GEO_PAY_STAGE_PUBLIC=1：測試金鑰仍是受限模式，訪客建不了單、偽造通知照樣 403", async () => {
  const t = createTestEnv({ GEO_PAY_STAGE_PUBLIC: "1" });
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  t.hubCalls.length = 0;

  const view = await (await handlePayApi(t.ctx(new Request(`${PROD_ORIGIN}/api/pay/plan?id=entry-audit`)))).json();
  assert.equal(view.online_available, false, "正式網域不認 GEO_PAY_STAGE_PUBLIC");
  assert.equal(view.is_test, true);
  const pub = await handlePayApi(t.ctx(prodPost("/api/pay/checkout", { plan_id: "entry-audit", customer_name: "路人", buyer_email: "x@example.com" })));
  assert.equal(pub.status, 403);
  assert.equal((await pub.json()).code, "ONLINE_PAY_NOT_OPEN");

  const co = await handlePayApi(t.ctx(prodPost("/api/pay/checkout", {
    plan_id: "entry-audit", customer_name: "站長測試", buyer_email: "boss@example.com",
  }, { Cookie: adminCookie })));
  assert.equal(co.status, 200);
  const data = await co.json();
  const forged = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" }, { origin: PROD_ORIGIN })));
  assert.equal(forged.status, 403);
  assert.equal(await forged.text(), "0|Order Not Allowed");
  assertUntouched(t, data.order_id, "誤設開關");

  // 後台顯示的模式也要是受限
  const list = await (await handleAdminApi(t.ctx(new Request(`${PROD_ORIGIN}/api/admin/pay/orders`, { headers: { Cookie: adminCookie } })))).json();
  assert.equal(list.mode.restricted, true);
});

test("⑳ H-1 正式金鑰模式：測試金鑰簽的通知被拒（400 0|CheckMacValue Error）；正式金鑰簽的才入帳", async () => {
  const t = createTestEnv({ ...FAKE_LIVE, GEO_PAY_STAGE_PUBLIC: undefined });
  const co = await handlePayApi(t.ctx(prodPost("/api/pay/checkout", { plan_id: "entry-audit", customer_name: "真客人", buyer_email: "real@example.com" })));
  assert.equal(co.status, 200, "正式金鑰下一般客人可以建單");
  const data = await co.json();
  assert.equal(data.is_test, false);
  assert.equal(data.action_url, ECPAY_LIVE_ACTION_URL);

  // 測試金鑰＋測試店號
  const f1 = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" }, { origin: PROD_ORIGIN })));
  assert.equal(f1.status, 400);
  assert.equal(await f1.text(), "0|CheckMacValue Error");
  // 測試金鑰＋冒用正式店號
  const f2 = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" }, { origin: PROD_ORIGIN, merchantId: FAKE_LIVE.ECPAY_MERCHANT_ID })));
  assert.equal(f2.status, 400);
  assert.equal(await f2.text(), "0|CheckMacValue Error");
  assertUntouched(t, data.order_id, "測試金鑰偽造");

  const real = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "3800" }, {
    origin: PROD_ORIGIN, merchantId: FAKE_LIVE.ECPAY_MERCHANT_ID, key: FAKE_LIVE.ECPAY_HASH_KEY, iv: FAKE_LIVE.ECPAY_HASH_IV,
  })));
  assert.equal(await real.text(), "1|OK");
  const row = orderRow(t, data.order_id);
  assert.equal(row.status, "paid");
  assert.equal(row.is_stage, 0);
});

// ───────────────────────── geo-plans-1（2026-11-28）：新價目表、代操首購 3 個月、名額關閉 ─────────────────────────

// 阿男 11-28 同意的價目（記憶 geo-service-pricing-1128）；測試自己寫死一份，不從程式讀
const PLANS_1128 = {
  "self-1p-month": { amount: 590, unit: 590, months: 1 },
  "self-all-month": { amount: 990, unit: 990, months: 1 },
  "self-all-year": { amount: 9900, unit: 9900, months: 12 },
  "semi-8x2": { amount: 14400, unit: 4800, months: 3 },
  "semi-12x3": { amount: 20400, unit: 6800, months: 3 },
  "full-geo": { amount: 50400, unit: 16800, months: 3 },
  "entry-audit": { amount: 3800, unit: 3800, months: null },
};

// geo-faq3-1b（總經理 2026-11-28 裁定）：發文幫手只接好官網＋Threads，這兩個方案先暫停線上付款
const PAUSED_1128 = ["self-all-month", "self-all-year"];

async function adminPost(t, cookie, path, body) {
  const resp = await handleAdminApi(t.ctx(jsonPost(path, body, cookie ? { Cookie: cookie } : {})));
  return { resp, data: await resp.json() };
}

test("㉑ 新價目：每個方案的金額只由伺服器方案表決定，前端塞金額／期數無效；訂單記下方案與期數", async () => {
  const t = createTestEnv();
  assert.deepEqual(Object.keys(GEO_PAY_PLANS).sort(), Object.keys(PLANS_1128).sort());
  let i = 0;
  for (const [planId, want] of Object.entries(PLANS_1128)) {
    i += 1;
    const resp = await handlePayApi(t.ctx(jsonPost("/api/pay/checkout", {
      plan_id: planId, customer_name: "新竹王老闆", buyer_email: "wang@example.com",
      amount: 1, amount_twd: 1, TotalAmount: "1", price: 1, months: 1, period_months: 1, unit_amount_twd: 1,
    }, { "CF-Connecting-IP": `203.0.113.${i}` })));
    const data = await resp.json();
    if (PAUSED_1128.includes(planId)) {
      // geo-faq3-1b：全平台月繳／年繳暫停線上付款（FB、IG 接線完成後開放），伺服器拒絕建單；㉗ 詳測
      assert.equal(resp.status, 409, `${planId} 暫停中應拒絕建單`);
      continue;
    }
    assert.equal(resp.status, 200, `${planId} 應可建單`);
    assert.equal(data.amount_twd, want.amount, `${planId} 金額`);
    assert.equal(data.params.TotalAmount, String(want.amount), `${planId} 送綠界金額＝方案表（不加手續費）`);
    assert.equal(data.params.CheckMacValue, referenceMac(data.params, ECPAY_STAGE_TEST_CONFIG.hashKey, ECPAY_STAGE_TEST_CONFIG.hashIv));
    const row = orderRow(t, data.order_id);
    assert.equal(row.amount_twd, want.amount);
    assert.equal(row.plan_id, planId);
    assert.equal(row.period_months, want.months);
    assert.equal(row.unit_amount_twd, want.unit);
    assert.ok(["geo_project", "geo_audit_3800"].includes(row.order_source), "推薦來源照 points-hub 既有規則");
    assert.equal(row.order_source, planId === "entry-audit" ? "geo_audit_3800" : "geo_project");
    const attempts = t.geoDb.raw.prepare("SELECT amount_twd FROM geo_pay_attempts WHERE order_id = ?").all(data.order_id);
    assert.deepEqual(attempts.map((a) => a.amount_twd), [want.amount], "一張訂單一筆交易，不拆單");
  }
  // 方案表本身不能被改
  assert.throws(() => { "use strict"; GEO_PAY_PLANS["semi-12x3"].amountTwd = 1; });
});

test("㉒ 代操首購＝一次付 3 個月：6,800×3＝20,400、4,800×3＝14,400、16,800×3＝50,400；品名寫明 3 個月", async () => {
  const t = createTestEnv();
  for (const [planId, unit] of [["semi-12x3", 6800], ["semi-8x2", 4800], ["full-geo", 16800]]) {
    const plan = GEO_PAY_PLANS[planId];
    assert.equal(plan.unitAmountTwd, unit);
    assert.equal(plan.months, 3);
    assert.equal(plan.amountTwd, unit * 3);
    const info = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plan?id=${planId}`)))).json();
    assert.equal(info.plan.amount_twd, unit * 3);
    assert.equal(info.plan.unit_amount_twd, unit);
    assert.equal(info.plan.months, 3);
    const { data } = await createPlanCheckout(t, { plan_id: planId, months: 1 });
    assert.equal(data.params.TotalAmount, String(unit * 3));
    assert.match(data.params.ItemName, /3 個月/);
    // 只付一個月的金額來回呼：拒絕
    const wrong = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: String(unit) })));
    assert.equal(wrong.status, 400);
    assert.equal(orderRow(t, data.order_id).status, "pending");
  }
  // 自助月繳＝付一個月；年繳＝一次付清 12 個月
  assert.equal(GEO_PAY_PLANS["self-all-month"].months, 1);
  assert.equal(GEO_PAY_PLANS["self-all-year"].months, 12);
  assert.equal(GEO_PAY_PLANS["self-all-year"].amountTwd, 9900);
});

test("㉓ 名額關閉：站長才能開關；關閉的方案不能線上付款（409、不建單），其他方案不受影響；重開後恢復", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const partnerCookie = await loginCookie(t.geoEnv, TEST_PARTNER_CODE, "partner", "小幫手");

  assert.equal((await adminPost(t, "", "/api/admin/pay/plans/toggle", { plan_id: "semi-12x3", closed: true })).resp.status, 401);
  assert.equal((await adminPost(t, partnerCookie, "/api/admin/pay/plans/toggle", { plan_id: "semi-12x3", closed: true })).resp.status, 403);
  assert.equal((await createPlanCheckout(t, { plan_id: "semi-12x3" })).resp.status, 200, "還沒關之前可以付");

  assert.equal((await adminPost(t, adminCookie, "/api/admin/pay/plans/toggle", { plan_id: "no-such-plan", closed: true })).resp.status, 400);
  assert.equal((await adminPost(t, adminCookie, "/api/admin/pay/plans/toggle", { plan_id: "semi-12x3", closed: "yes" })).resp.status, 400);
  const off = await adminPost(t, adminCookie, "/api/admin/pay/plans/toggle", { plan_id: "semi-12x3", closed: true });
  assert.equal(off.resp.status, 200);
  assert.equal(off.data.plans.find((p) => p.id === "semi-12x3").online_closed, true);

  const before = t.geoDb.raw.prepare("SELECT COUNT(*) AS n FROM geo_pay_orders").get().n;
  const blocked = await createPlanCheckout(t, { plan_id: "semi-12x3" });
  assert.equal(blocked.resp.status, 409);
  assert.equal(blocked.data.code, "PLAN_CLOSED");
  assert.equal(blocked.data.params, undefined);
  assert.equal(t.geoDb.raw.prepare("SELECT COUNT(*) AS n FROM geo_pay_orders").get().n, before, "關閉時不建單");

  const info = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plan?id=semi-12x3`)))).json();
  assert.equal(info.online_available, false);
  assert.equal(info.closed, true);
  const list = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plans`)))).json();
  assert.equal(list.ok, true);
  assert.equal(list.plans.find((p) => p.id === "semi-12x3").online_available, false);
  assert.equal(list.plans.find((p) => p.id === "semi-12x3").closed, true);
  assert.equal(list.plans.find((p) => p.id === "semi-8x2").online_available, true);
  assert.equal(list.plans.length, Object.keys(PLANS_1128).length);

  assert.equal((await createPlanCheckout(t, { plan_id: "semi-8x2" })).resp.status, 200, "別的方案照常");
  assert.equal((await createPlanCheckout(t, { plan_id: "entry-audit" })).resp.status, 200);

  const adminList = await handleAdminApi(t.ctx(new Request(`${ORIGIN}/api/admin/pay/plans`, { headers: { Cookie: adminCookie } })));
  assert.equal((await adminList.json()).plans.find((p) => p.id === "semi-12x3").online_closed, true);

  const on = await adminPost(t, adminCookie, "/api/admin/pay/plans/toggle", { plan_id: "semi-12x3", closed: false });
  assert.equal(on.data.plans.find((p) => p.id === "semi-12x3").online_closed, false);
  assert.equal((await createPlanCheckout(t, { plan_id: "semi-12x3" })).resp.status, 200, "重開後可以付");
});

test("㉔ 新方案回呼冪等：代操首購付款成功只入帳一次、只通知一次、只結算一次；通知信與後台清單看得到方案與期數", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const partner = await t.hubClient.upsertPartner({
    email: "p24@example.com", partnerStatus: "active", partnerDisplayName: "夥伴二四", partnerRateBps: 1000,
  });
  t.hubCalls.length = 0;
  const { data } = await createPlanCheckout(t, { plan_id: "semi-12x3", ref_code: partner.partner.ref_code });
  const cb = () => ecpayCallback({ MerchantTradeNo: data.params.MerchantTradeNo, TradeAmt: "20400" });
  for (let i = 0; i < 4; i += 1) {
    const r = await handlePayApi(t.ctx(cb()));
    assert.equal(await r.text(), "1|OK");
  }
  const row = orderRow(t, data.order_id);
  assert.equal(row.status, "paid");
  assert.equal(row.paid_amount_twd, 20400);
  assert.equal(eventKinds(t, data.order_id).filter((k) => k === "paid").length, 1);
  assert.equal(eventKinds(t, data.order_id).filter((k) => k === "period_recorded").length, 1, "期數只記一次");
  assert.equal(t.mails.length, 1);
  assert.match(t.mails[0].body.subject, /20,400/);
  assert.match(t.mails[0].body.text, /方案：半代操/);
  assert.match(t.mails[0].body.text, /期數：3 個月/);
  const comms = t.hubDb.raw.prepare("SELECT * FROM partner_commissions").all();
  assert.equal(comms.length, 1);
  assert.equal(comms[0].order_source, "geo_project");
  assert.equal(comms[0].gross_cash_twd, 20400);
  assert.equal(t.hubCalls.filter((p) => p === "/v1/referrals/settle-order").length, 1);

  const orders = await (await handleAdminApi(t.ctx(new Request(`${ORIGIN}/api/admin/pay/orders`, { headers: { Cookie: adminCookie } })))).json();
  const view = orders.orders.find((o) => o.id === data.order_id);
  assert.equal(view.plan_id, "semi-12x3");
  assert.match(view.plan_label, /半代操/);
  assert.equal(view.period_months, 3);
  assert.equal(view.unit_amount_twd, 6800);

  // 自助版：發文幫手還沒有租戶訂閱到期欄位 → 只記錄，通知信提醒人工開通
  // geo-faq3-1b：全平台暫停線上付款，改用現在唯一開放的自助版「官網＋Threads」NT$590
  const self = await createPlanCheckout(t, { plan_id: "self-1p-month", buyer_email: "self@example.com" });
  const r2 = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: self.data.params.MerchantTradeNo, TradeAmt: "590", TradeNo: "2611280000000002" })));
  assert.equal(await r2.text(), "1|OK");
  assert.equal(orderRow(t, self.data.order_id).status, "paid");
  assert.equal(t.mails.length, 2);
  assert.match(t.mails[1].body.text, /發文幫手：.*人工/);
  const ev = t.geoDb.raw.prepare("SELECT detail FROM geo_pay_events WHERE order_id = ? AND kind = 'period_recorded'").get(self.data.order_id);
  assert.deepEqual(JSON.parse(ev.detail), { plan: "self-1p-month", months: 1, relay_extend: "manual_pending" });
});

test("㉕ 續費付款單：後台選方案＋月數，金額由伺服器方案表算（月費×月數），站長自己填的金額不算數", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  const one = await createInvoice(t, adminCookie, { plan_id: "semi-12x3", months: 1, amount_twd: 1, item_name: "" });
  assert.equal(one.resp.status, 200);
  assert.equal(one.data.invoice.amount_twd, 6800);
  assert.equal(one.data.invoice.period_months, 1);
  assert.equal(one.data.invoice.plan_id, "semi-12x3");
  assert.match(one.data.invoice.item_name, /半代操.*續費 1 個月/);
  assert.equal(one.data.invoice.order_source, "geo_project");
  const two = await createInvoice(t, adminCookie, { plan_id: "full-geo", months: 2, amount_twd: 5 });
  assert.equal(two.data.invoice.amount_twd, 33600);
  assert.equal(two.data.invoice.period_months, 2);
  assert.equal((await createInvoice(t, adminCookie, { plan_id: "nope", months: 1 })).resp.status, 400);
  assert.equal((await createInvoice(t, adminCookie, { plan_id: "semi-12x3", months: 0 })).resp.status, 400);
  assert.equal((await createInvoice(t, adminCookie, { plan_id: "semi-12x3", months: 13 })).resp.status, 400);
  assert.equal((await createInvoice(t, adminCookie, { plan_id: "semi-12x3", months: 1.5 })).resp.status, 400);

  // 名額關閉只關「新客線上付款按鈕」，舊客續費付款單照開
  await adminPost(t, adminCookie, "/api/admin/pay/plans/toggle", { plan_id: "semi-12x3", closed: true });
  const renew = await createInvoice(t, adminCookie, { plan_id: "semi-12x3", months: 1 });
  assert.equal(renew.resp.status, 200);
  const token = new URL(renew.data.pay_url).searchParams.get("t");
  const co = await handlePayApi(t.ctx(jsonPost("/api/pay/invoice-checkout", { token, amount_twd: 1 })));
  const coData = await co.json();
  assert.equal(co.status, 200);
  assert.equal(coData.params.TotalAmount, "6800");
  const paid = await handlePayApi(t.ctx(ecpayCallback({ MerchantTradeNo: coData.params.MerchantTradeNo, TradeAmt: "6800" })));
  assert.equal(await paid.text(), "1|OK");
  assert.match(t.mails.at(-1).body.text, /期數：1 個月/);

  // 沒選方案的客製付款單照舊（金額由站長填）
  const custom = await createInvoice(t, adminCookie);
  assert.equal(custom.data.invoice.amount_twd, 14200);
  assert.equal(custom.data.invoice.period_months, null);
});

test("㉖ 首頁價目表與付款頁文案：價格、必寫句、每個方案一顆線上付款（預設隱藏）；不出現優惠／折扣／限時", async () => {
  // geo-home-live-1（12-02 首頁瘦身）：完整價目表搬到 /all/。
  const home = readFileSync(resolve(GEO_ROOT, "all/index.html"), "utf8");
  const m = home.match(/<!-- GEO-PLANS-START -->([\s\S]*?)<!-- GEO-PLANS-END -->/);
  assert.ok(m, "首頁要有新價目表區塊");
  const block = m[1];
  for (const price of ["590", "990", "9,900", "4,800", "6,800", "16,800", "3,800"]) assert.ok(block.includes(`NT$${price}`), `價目表要有 NT$${price}`);
  // geo-halfop-v2-2（總經理 2026-12-08 裁定）：半代操 v2 砍手動代發 Threads，改 80 格探針＋零手工代發＋一鍵確認
  for (const must of ["代操 3 個月起", "每月限名額", "不加收手續費", "不含付費廣告投放", "80 格探針", "零手工代發", "一鍵確認", "12 篇", "3 個平台", "Google 商家貼文", "官網問答文", "AI 提及報告"]) {
    assert.ok(block.includes(must), `價目表要寫「${must}」`);
  }
  assert.equal(/優惠|折扣|限時/.test(block), false, "禁字");
  for (const planId of Object.keys(PLANS_1128)) {
    assert.match(block, new RegExp(`<a[^>]*href="/pay/\\?plan=${planId}"[^>]*data-pay-online[^>]*data-pay-plan="${planId}"[^>]*hidden`), `${planId} 要有預設隱藏的線上付款按鈕`);
  }
  const appJs = readFileSync(resolve(GEO_ROOT, "app.js"), "utf8");
  assert.match(appJs, /\/api\/pay\/plans/);
  const payFiles = readFileSync(resolve(GEO_ROOT, "pay/index.html"), "utf8") + readFileSync(resolve(GEO_ROOT, "pay/pay.js"), "utf8");
  assert.equal(/優惠|折扣|限時/.test(payFiles), false);
  assert.match(payFiles, /不加收手續費/);
  const planText = JSON.stringify(Object.values(GEO_PAY_PLANS));
  assert.equal(/優惠|折扣|限時/.test(planText), false);
});

test("㉗ geo-faq3-1b 全平台月繳／年繳暫停：首頁按鈕不顯示、付款頁看到「FB、IG 接線完成後開放」、伺服器拒絕建單；站長重開也開不了；590 官網＋Threads 照常", async () => {
  const t = createTestEnv();
  const adminCookie = await loginCookie(t.geoEnv, TEST_ADMIN_PW);
  // 方案設定保留（不刪），金額不變
  for (const id of PAUSED_1128) {
    assert.ok(GEO_PAY_PLANS[id], `${id} 方案設定保留`);
    assert.equal(GEO_PAY_PLANS[id].amountTwd, PLANS_1128[id].amount);
  }
  const list = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plans`)))).json();
  for (const id of PAUSED_1128) {
    const p = list.plans.find((x) => x.id === id);
    assert.equal(p.online_available, false, `${id} 首頁按鈕不顯示`);
    assert.equal(p.closed, true);
    assert.equal(p.paused, true);
    assert.match(p.closed_message, /FB、IG 接線完成後開放/);
  }
  const self = list.plans.find((x) => x.id === "self-1p-month");
  assert.equal(self.online_available, true, "590 照常開放");
  assert.equal(self.closed, false);
  assert.equal(self.paused, false);

  for (const id of PAUSED_1128) {
    const info = await (await handlePayApi(t.ctx(new Request(`${ORIGIN}/api/pay/plan?id=${id}`)))).json();
    assert.equal(info.online_available, false);
    assert.equal(info.closed, true);
    assert.match(info.closed_message, /FB、IG 接線完成後開放/);
    assert.equal(/名額/.test(info.closed_message), false, "不是名額滿");
  }

  const before = t.geoDb.raw.prepare("SELECT COUNT(*) AS n FROM geo_pay_orders").get().n;
  for (const id of PAUSED_1128) {
    const r = await createPlanCheckout(t, { plan_id: id, buyer_email: "fbig@example.com" });
    assert.equal(r.resp.status, 409, `${id} 拒絕建單`);
    assert.equal(r.data.code, "PLAN_CLOSED");
    assert.match(r.data.error, /FB、IG 接線完成後開放/);
    assert.equal(r.data.params, undefined, "不送綠界");
  }
  assert.equal(t.geoDb.raw.prepare("SELECT COUNT(*) AS n FROM geo_pay_orders").get().n, before, "暫停時不建單");

  // 站長在後台按「開放」也不會打開（要等程式把暫停拿掉）
  const on = await adminPost(t, adminCookie, "/api/admin/pay/plans/toggle", { plan_id: "self-all-month", closed: false });
  assert.equal(on.resp.status, 200);
  const row = on.data.plans.find((p) => p.id === "self-all-month");
  assert.equal(row.online_closed, true);
  assert.equal(row.paused, true);
  assert.equal((await createPlanCheckout(t, { plan_id: "self-all-month" })).resp.status, 409);

  // 590 官網＋Threads 正常建單，金額 590、品名寫官網＋Threads
  const ok = await createPlanCheckout(t, { plan_id: "self-1p-month", buyer_email: "ok590@example.com" });
  assert.equal(ok.resp.status, 200);
  assert.equal(ok.data.params.TotalAmount, "590");
  assert.match(ok.data.params.ItemName, /官網＋Threads/);
});
