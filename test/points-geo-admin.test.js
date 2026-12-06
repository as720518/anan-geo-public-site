import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handleAdminApi } from "../functions/api/admin.js";
import { onRequest as handleLeadApi } from "../functions/api/lead.js";
import { onRequest as handlePointsPublicApi } from "../functions/api/points-public.js";
import {
  DEFAULT_PARTNER_RATE_BPS,
  GeoPointsHubClient,
  VIP_VOUCHER_TYPES,
  buildVipGreetingMessage,
} from "../functions/lib/points-hub-client.js";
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

function createTestEnv(nowSec = 1795700000) {
  const hubDb = createSqliteD1(hubSchemaSql);
  const sentOtps = [];
  const hubEnv = {
    DB: hubDb,
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    TEST_NOW_SEC: nowSec,
    EMAIL_SENDER: async (msg) => {
      sentOtps.push(msg);
      return { ok: true, id: `otp-mail-${sentOtps.length}` };
    },
  };
  const pointsHubBinding = {
    async fetch(req) {
      return pointsHubWorker.fetch(req, hubEnv);
    },
  };
  const geoEnv = {
    GEO_ADMIN_PASSWORD: TEST_ADMIN_PW,
    PARTNER_ACCESS_CODE: TEST_PARTNER_CODE,
    POINTS_HUB: pointsHubBinding,
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    TEST_NOW_SEC: nowSec,
  };
  return { hubDb, hubEnv, geoEnv, pointsHubBinding, sentOtps, nowSec };
}

async function loginAndGetCookie(geoEnv, password, mode = "admin", partnerName = "") {
  const resp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password,
        mode,
        ...(partnerName ? { partner_name: partnerName } : {}),
      }),
    }),
    env: geoEnv,
  });
  assert.equal(resp.status, 200);
  const setCookie = resp.headers.get("set-cookie") || "";
  const pair = setCookie.split(";")[0];
  assert.ok(pair.startsWith("anangeo_admin_session="));
  return pair;
}

function createMockSiteFetch({ downHosts = new Set() } = {}) {
  return async (url) => {
    const u = new URL(String(url));
    if (downHosts.has(u.hostname)) {
      throw new Error(`ECONNREFUSED ${u.hostname}`);
    }
    if (u.pathname === "/robots.txt") {
      const body = u.hostname === "myshop.example"
        ? "User-agent: *\nAllow: /\n"
        : "User-agent: OAI-SearchBot\nAllow: /\nUser-agent: GPTBot\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /\n";
      return new Response(body, { status: 200, headers: { "content-type": "text/plain" } });
    }
    if (u.pathname === "/llms.txt") {
      if (u.hostname === "myshop.example") {
        return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
      }
      return new Response(
        "# Rival Brand\n> 專業服務說明與價格列表\n\n## 核心頁面\n- https://rival-a.example/services\n- https://rival-a.example/pricing\n",
        { status: 200, headers: { "content-type": "text/markdown" } }
      );
    }
    return new Response(
      `<!doctype html><html><head><title>${u.hostname}</title><meta name="description" content="品牌公開服務介紹"><link rel="canonical" href="${u.origin}/"></head><body><h1>${u.hostname}</h1><table><tr><th>方案</th><th>價格</th></tr><tr><td>基礎</td><td>NT$3,800</td></tr></table></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
    );
  };
}

test("① 權限硬隔離：未登入回 401、合夥人口令 (role=partner) 呼叫所有 /api/admin/points/* 必回 403", async () => {
  const { geoEnv } = createTestEnv();
  const partnerCookie = await loginAndGetCookie(geoEnv, TEST_PARTNER_CODE, "partner", "合作業務小美");

  const endpoints = [
    { method: "GET", path: "/api/admin/points/overview" },
    { method: "GET", path: "/api/admin/points/vouchers" },
    { method: "POST", path: "/api/admin/points/vouchers/issue", body: { voucher_type: "song_590_free" } },
    { method: "POST", path: "/api/admin/points/vouchers/revoke", body: { voucher_id: "vv_1" } },
    { method: "GET", path: "/api/admin/points/passphrases" },
    { method: "POST", path: "/api/admin/points/passphrases", body: { keyword: "週五早安" } },
    { method: "POST", path: "/api/admin/points/passphrases/close", body: { passphrase_id: "lp_1" } },
    { method: "GET", path: "/api/admin/points/partners" },
    { method: "POST", path: "/api/admin/points/partners", body: { email: "p@example.com" } },
    { method: "POST", path: "/api/admin/points/offline-deal", body: { buyer_email: "b@example.com", gross_cash_twd: 3800 } },
    { method: "GET", path: "/api/admin/points/commissions" },
    { method: "POST", path: "/api/admin/points/commissions/mark-paid", body: { commission_id: "pc_1" } },
    { method: "GET", path: "/api/admin/points/commissions-csv" },
    { method: "GET", path: "/api/admin/points/reviews" },
    { method: "POST", path: "/api/admin/points/reviews/approve", body: { review_id: "qr_1" } },
  ];

  // 未登入回 401
  const unauthResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/overview"),
    env: geoEnv,
  });
  assert.equal(unauthResp.status, 401);

  // 合夥人呼叫全部端點（含經由 worker.js 路由）必回 403 Forbidden
  for (const ep of endpoints) {
    const req = new Request(`https://anangeo.com${ep.path}`, {
      method: ep.method,
      headers: {
        Cookie: partnerCookie,
        ...(ep.body ? { "Content-Type": "application/json" } : {}),
      },
      body: ep.body ? JSON.stringify(ep.body) : undefined,
    });
    const resp = await geoWorker.fetch(req, geoEnv);
    assert.equal(resp.status, 403, `合夥人存取 ${ep.method} ${ep.path} 必須回 403`);
    const data = await resp.json();
    assert.equal(data.code, "FORBIDDEN");
  }
});

test("② 站長完整操作：5 類 VIP 測試碼＋白話問候語、直播密語、合作夥伴預設 10%、線下成交、月度 CSV 與真實心得 +30 點審核", async () => {
  const { geoEnv, pointsHubBinding, nowSec } = createTestEnv();
  const adminCookie = await loginAndGetCookie(geoEnv, TEST_ADMIN_PW, "admin");
  const hubClient = new GeoPointsHubClient({
    serviceBinding: pointsHubBinding,
    sharedSecret: TEST_SECRET,
    clock: () => nowSec,
  });

  // 1. 產生全部 5 種 VIP 單次測試鑰匙並檢查問候語無禁字
  assert.equal(VIP_VOUCHER_TYPES.length, 6); // voucher-hub-1：加「名片專業版 30 天」
  const issuedIds = [];
  for (const spec of VIP_VOUCHER_TYPES) {
    const resp = await handleAdminApi({
      request: new Request("https://anangeo.com/api/admin/points/vouchers/issue", {
        method: "POST",
        headers: { Cookie: adminCookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          voucher_type: spec.type,
          points_amount: spec.needsPoints ? 50 : 0,
          recipient_note: "高雄林老闆",
          expires_days: 30,
        }),
      }),
      env: geoEnv,
      pointsHub: hubClient,
    });
    assert.equal(resp.status, 200);
    const data = await resp.json();
    assert.equal(data.ok, true);
    assert.match(data.raw_code, /^VIP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.ok(data.greeting_message.includes(data.raw_code));
    assert.ok(data.greeting_message.includes("高雄林老闆"));
    assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|永久/.test(data.greeting_message), false);
    issuedIds.push(data.voucher.id);
  }

  // 作廢第一把測試鑰匙
  const revokeResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/vouchers/revoke", {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ voucher_id: issuedIds[0] }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(revokeResp.status, 200);
  const revokedData = await revokeResp.json();
  assert.equal(revokedData.voucher.status, "revoked");

  // 2. 設定今日直播密語與關閉
  const lpResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/passphrases", {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ keyword: "週五聽阿男", valid_hours: 4, points_reward: 15, max_claims: 200 }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(lpResp.status, 200);
  const lpData = await lpResp.json();
  assert.equal(lpData.passphrase.keyword_display, "週五聽阿男");

  // 3. 新增簽約合作夥伴（未填分潤率預設 10% = 1000 bps），並可調整為 15%
  assert.equal(DEFAULT_PARTNER_RATE_BPS, 1000);
  const partnerDefaultResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/partners", {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "partner10@example.com",
        partner_display_name: "預設十趴夥伴",
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(partnerDefaultResp.status, 200);
  const partnerDefault = await partnerDefaultResp.json();
  assert.equal(partnerDefault.partner.partner_rate_bps, 1000);

  const partner15Resp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/partners", {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "partner15@example.com",
        partner_display_name: "進階十五趴夥伴",
        partner_rate_bps: 1500,
        partner_contact_note: "月底對帳匯款",
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(partner15Resp.status, 200);
  const partner15 = await partner15Resp.json();
  assert.equal(partner15.partner.partner_rate_bps, 1500);

  // 4. 登錄線下 GEO 專案成交 NT$18,000（扣除實支 NT$400 → 淨額 NT$17,600 × 15% = NT$2,640）
  const dealResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/offline-deal", {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        buyer_email: "boss-client@example.com",
        ref_code_or_shop: partner15.partner.ref_code,
        order_source: "geo_project",
        order_ref: "GEO-OFFLINE-20261127-01",
        gross_cash_twd: 18000,
        direct_cost_twd: 400,
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(dealResp.status, 200);
  const dealData = await dealResp.json();
  assert.equal(dealData.settlement.reward_type, "partner_commission");
  assert.equal(dealData.settlement.commission_twd, 2640);

  // 5. 匯出月度分潤 CSV（UTF-8 BOM + 該筆分潤明細）
  const csvResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/commissions-csv", {
      headers: { Cookie: adminCookie },
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(csvResp.status, 200);
  assert.match(csvResp.headers.get("content-type") || "", /text\/csv/i);
  const csvBuf = new Uint8Array(await csvResp.arrayBuffer());
  assert.equal(csvBuf[0], 0xef, "CSV 必須帶 UTF-8 BOM (0xEF)");
  assert.equal(csvBuf[1], 0xbb, "CSV 必須帶 UTF-8 BOM (0xBB)");
  assert.equal(csvBuf[2], 0xbf, "CSV 必須帶 UTF-8 BOM (0xBF)");
  const csvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csvBuf);
  assert.ok(csvText.startsWith("\uFEFF"), "CSV 必須帶 UTF-8 BOM");
  assert.ok(csvText.includes("GEO-OFFLINE-20261127-01"));
  assert.ok(csvText.includes("2640"));

  // 6. 真實心得待審列表與一鍵確認發放 +30 點
  const reviewerBind = await hubClient.bindTrustedEmail({ email: "reviewer@example.com", sourceOrderCode: "ORD-RV-1" });
  assert.equal(reviewerBind.ok, true);
  const submitReview = await hubClient.requestJson("POST", "/v1/quests/submit-review", {
    email: "reviewer@example.com",
    order_ref: "ORD-RV-1",
    order_source: "music_590",
    content: "這首歌把我們家的故事寫得很真誠，聽了很感動。",
    allow_public: false,
  });
  assert.equal(submitReview.ok, true);

  const listRevResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/reviews?status=pending", {
      headers: { Cookie: adminCookie },
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(listRevResp.status, 200);
  const listRevData = await listRevResp.json();
  assert.equal(listRevData.reviews.length, 1);

  const approveResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/reviews/approve", {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ review_id: submitReview.review.id, reviewer_note: "真實體驗確認" }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(approveResp.status, 200);
  const approveData = await approveResp.json();
  assert.equal(approveData.points_awarded, 30);

  // Overview 一次彙整全部項目
  const ovResp = await handleAdminApi({
    request: new Request("https://anangeo.com/api/admin/points/overview", {
      headers: { Cookie: adminCookie },
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(ovResp.status, 200);
  const ovData = await ovResp.json();
  assert.equal(ovData.default_partner_rate_bps, 1000);
  assert.equal(ovData.vouchers.length, 6); // voucher-hub-1：券種 5→6
  assert.equal(ovData.passphrases.length, 1);
  assert.equal(ovData.partners.length, 2);
  assert.equal(ovData.commissions.length, 1);
  assert.equal(ovData.reviews.length, 1);
});

test("③ B1 防搶綁推薦人：/api/points/ref 與 /api/lead 嚴禁匿名呼叫 bindTrustedEmail，須經 Email OTP 驗證通過才綁定且不可覆寫", async () => {
  const { geoEnv, hubDb, pointsHubBinding, sentOtps, nowSec } = createTestEnv();
  const hubClient = new GeoPointsHubClient({
    serviceBinding: pointsHubBinding,
    sharedSecret: TEST_SECRET,
    clock: () => nowSec,
  });

  // 準備攻擊者與合法推薦人帳號
  const attacker = await hubClient.bindTrustedEmail({ email: "attacker@example.com", sourceOrderCode: "ATT-1" });
  const legitRef = await hubClient.bindTrustedEmail({ email: "legit-ref@example.com", sourceOrderCode: "LEG-1" });
  assert.equal(attacker.ok, true);
  assert.equal(legitRef.ok, true);

  // 1. 匿名呼叫 POST /api/points/ref 帶別人的 Email -> 絕不可在帳本建帳或綁定推薦人
  const hijackRefResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/ref", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ref_code: attacker.account.ref_code,
        email: "victim@example.com",
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(hijackRefResp.status, 200);
  const hijackRefData = await hijackRefResp.json();
  assert.equal(hijackRefData.bound_to_hub, false);
  assert.equal(hijackRefData.referral_bound, false);

  const victimAcct1 = await hubDb
    .prepare("SELECT * FROM point_accounts WHERE email_norm = ?1")
    .bind("victim@example.com")
    .first();
  assert.equal(victimAcct1, null, "B1：匿名 /api/points/ref 絕不可替未驗證 Email 建帳");

  // 2. 匿名呼叫 POST /api/lead 帶 ref_code -> 絕不可呼叫 bindTrustedEmail 搶綁推薦人
  const leadResp = await handleLeadApi({
    request: new Request("https://anangeo.com/api/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "victim@example.com",
        consent: true,
        target_url: "https://example.com/",
        score: 68,
        ref_code: attacker.account.ref_code,
        report: { target_url: "https://example.com/", score: 68, grade_light: "yellow" },
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(leadResp.status, 200);
  const leadData = await leadResp.json();
  assert.equal(leadData.ref_code, attacker.account.ref_code);
  assert.equal(leadData.referral_recorded, false, "B1：/api/lead 未驗證 Email 不可寫入帳本推薦關係");

  const victimAcct2 = await hubDb
    .prepare("SELECT * FROM point_accounts WHERE email_norm = ?1")
    .bind("victim@example.com")
    .first();
  assert.equal(victimAcct2, null, "B1：匿名 /api/lead 絕不可呼叫 bindTrustedEmail 建立已驗證帳戶");
  const refCountBeforeOtp = await hubDb.prepare("SELECT COUNT(*) AS c FROM referrals").first();
  assert.equal(Number(refCountBeforeOtp.c), 0, "B1：完成 OTP 前 referrals 表必為 0 筆");

  // 3. 受害人本人經由真實 Email OTP（帶合法推薦碼）驗證通過 -> 正式建立帳號並綁定合法推薦人
  const otpReqResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/otp/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "victim@example.com",
        ref_code: legitRef.account.ref_code,
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(otpReqResp.status, 200);
  assert.equal(sentOtps.length, 1);
  const realOtp = sentOtps[0].otpCode;
  assert.match(realOtp, /^\d{6}$/);

  const otpVerResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "victim@example.com",
        otp_code: realOtp,
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(otpVerResp.status, 200);
  const otpVerData = await otpVerResp.json();
  assert.equal(otpVerData.ok, true);
  assert.ok(otpVerData.session_token, "OTP 驗證通過須簽發短期 session_token");

  const boundRefRow = await hubDb
    .prepare("SELECT * FROM referrals WHERE ref_code_used = ?1")
    .bind(legitRef.account.ref_code)
    .first();
  assert.ok(boundRefRow, "Email OTP 驗證通過後須綁定合法推薦人");

  // 4. 既有推薦關係不可被覆寫（即使再次帶其他 ref_code 驗證 OTP）
  const otpReq2 = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/otp/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "victim@example.com",
        ref_code: attacker.account.ref_code,
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(otpReq2.status, 200);
  const otpVer2 = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "victim@example.com",
        otp_code: sentOtps[1].otpCode,
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(otpVer2.status, 200);
  const finalRefRow = await hubDb
    .prepare("SELECT * FROM referrals WHERE referee_account_id = ?1")
    .bind(boundRefRow.referee_account_id)
    .first();
  assert.equal(finalRefRow.referrer_account_id, legitRef.account.id, "既有推薦關係不可覆寫");
});

test("④ B2＋B3：查餘額與扣 20 點須經 OTP 驗證（公開不漏 ref_code），且網站抓不到（fetch 失敗）必原池退 20 點", async () => {
  const { geoEnv, hubDb, pointsHubBinding, sentOtps, nowSec } = createTestEnv();
  const hubClient = new GeoPointsHubClient({
    serviceBinding: pointsHubBinding,
    sharedSecret: TEST_SECRET,
    clock: () => nowSec,
  });

  // 預先建立有 60 點的用戶
  const user = await hubClient.bindTrustedEmail({ email: "geo-vip@example.com", sourceOrderCode: "SEED-1" });
  assert.equal(user.ok, true);
  await hubDb
    .prepare("UPDATE point_accounts SET free_points = 60 WHERE id = ?1")
    .bind(user.account.id)
    .run();

  // B2-1：未通過 OTP 驗證，匿名查餘額必回 401（不得外洩點數或 ref_code）
  const anonBalResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/balance?email=geo-vip%40example.com"),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(anonBalResp.status, 401, "B2：未驗證查餘額必回 401");
  const anonBalData = await anonBalResp.json();
  assert.equal(anonBalData.ok, false);
  assert.equal("ref_code" in anonBalData, false);
  assert.equal("free_points" in anonBalData, false);

  // B2-2：未通過 OTP 驗證，匿名扣 20 點比對必回 401 且點數分毫不減
  const anonPkResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/redeem-pk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "geo-vip@example.com",
        target_url: "https://myshop.example/",
        competitor_urls: ["https://rival-a.example/"],
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
    fetch: createMockSiteFetch(),
  });
  assert.equal(anonPkResp.status, 401, "B2：未驗證扣點必回 401");
  const afterAnonPk = await hubClient.getAccountSummary({ email: "geo-vip@example.com" });
  assert.equal(afterAnonPk.account.free_points, 60, "B2：未驗證請求絕不可扣點");

  // 完成 Email OTP 驗證取得 Session Token
  const reqOtp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/otp/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "geo-vip@example.com" }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(reqOtp.status, 200);
  const verOtp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "geo-vip@example.com", otp_code: sentOtps[0].otpCode }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(verOtp.status, 200);
  const verData = await verOtp.json();
  const sessionToken = verData.session_token;
  assert.ok(sessionToken);

  // 將餘額重設成明確的 30 點方便驗證後續扣退（首次 OTP 驗證可能加了綁定點數）
  await hubDb
    .prepare("UPDATE point_accounts SET free_points = 30 WHERE id = ?1")
    .bind(user.account.id)
    .run();

  // B2-3：帶有效 Session Token 查餘額回 200，且不回傳 ref_code；拿別人的信箱查回 403
  const authedBal = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/balance?email=geo-vip%40example.com", {
      headers: { "X-Points-Session": sessionToken },
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(authedBal.status, 200);
  const authedBalData = await authedBal.json();
  assert.equal(authedBalData.free_points, 30);
  assert.equal(authedBalData.can_redeem_pk, true);
  assert.equal("ref_code" in authedBalData, false, "B2：/balance 不得外洩 ref_code");

  const crossEmailBal = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/balance?email=other@example.com", {
      headers: { "X-Points-Session": sessionToken },
    }),
    env: geoEnv,
    pointsHub: hubClient,
  });
  assert.equal(crossEmailBal.status, 403, "B2：不可拿自己的 token 查別人信箱");

  // B3-1：走真實 runGeoBasicCheck，模擬對手網站 fetch 失敗 -> 必須退回 20 點、不得回 200！
  const downCompResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/redeem-pk", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Points-Session": sessionToken,
      },
      body: JSON.stringify({
        email: "geo-vip@example.com",
        target_url: "https://myshop.example/",
        competitor_urls: ["https://rival-down.example/"],
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
    fetch: createMockSiteFetch({ downHosts: new Set(["rival-down.example"]) }),
  });
  assert.equal(downCompResp.status, 502, "B3：對手網站抓不到必回 502 不得成功扣點");
  const downCompData = await downCompResp.json();
  assert.equal(downCompData.ok, false);
  assert.equal(downCompData.refunded, true, "B3：對手網站抓不到必須原池退點");
  const afterDownComp = await hubClient.getAccountSummary({ email: "geo-vip@example.com" });
  assert.equal(afterDownComp.account.free_points, 30, "B3：退點後餘額必須完整回到 30 點");

  // B3-2：我方網站 fetch 失敗 -> 同樣必須原池退回 20 點！
  const downMineResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/redeem-pk", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Points-Session": sessionToken,
      },
      body: JSON.stringify({
        email: "geo-vip@example.com",
        target_url: "https://mine-down.example/",
        competitor_urls: ["https://rival-a.example/"],
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
    fetch: createMockSiteFetch({ downHosts: new Set(["mine-down.example"]) }),
  });
  assert.equal(downMineResp.status, 502, "B3：我方網站抓不到必回 502");
  assert.equal((await downMineResp.json()).refunded, true);
  assert.equal((await hubClient.getAccountSummary({ email: "geo-vip@example.com" })).account.free_points, 30);

  // 正常網站（透過真實 runGeoBasicCheck + mock fetch）-> 成功扣 20 點剩 10 點
  const okPkResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/redeem-pk", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Points-Session": sessionToken,
      },
      body: JSON.stringify({
        email: "geo-vip@example.com",
        target_url: "https://myshop.example/",
        competitor_urls: ["https://rival-a.example/", "https://rival-b.example/"],
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
    fetch: createMockSiteFetch(),
  });
  assert.equal(okPkResp.status, 200);
  const okPkData = await okPkResp.json();
  assert.equal(okPkData.ok, true);
  assert.equal(okPkData.points_spent, 20);
  assert.equal(okPkData.balance.free_points, 10);
  assert.equal(okPkData.comparison.competitor_count, 2);

  // 剩 10 點再次兌換必回 409
  const insufficientResp = await handlePointsPublicApi({
    request: new Request("https://anangeo.com/api/points/redeem-pk", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Points-Session": sessionToken,
      },
      body: JSON.stringify({
        email: "geo-vip@example.com",
        target_url: "https://myshop.example/",
        competitor_url: "https://rival-a.example/",
      }),
    }),
    env: geoEnv,
    pointsHub: hubClient,
    fetch: createMockSiteFetch(),
  });
  assert.equal(insufficientResp.status, 409);
});

test("⑤ B8＋安全掃描：.assetsignore 排除 test/ 與 .wrangler/，且新增檔案與問候語零禁字、零明文金鑰", () => {
  const assetsIgnore = readFileSync(resolve(GEO_ROOT, ".assetsignore"), "utf8");
  assert.match(assetsIgnore, /^test\/$/m, "B8：.assetsignore 必須排除 test/");
  assert.match(assetsIgnore, /^\.wrangler\/$/m, "B8：.assetsignore 必須排除 .wrangler/");

  const targets = [
    resolve(GEO_ROOT, "functions/lib/points-hub-client.js"),
    resolve(GEO_ROOT, "functions/api/points-public.js"),
  ];
  const bannedRe = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|不做聲音克隆|永久/;
  const secretRe = /(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{35}|BEGIN (?:RSA |EC )?PRIVATE KEY)/;

  for (const file of targets) {
    const content = readFileSync(file, "utf8");
    assert.equal(bannedRe.test(content), false, `${file} 不應含禁字`);
    assert.equal(secretRe.test(content), false, `${file} 不應含金鑰`);
  }

  for (const spec of VIP_VOUCHER_TYPES) {
    const msg = buildVipGreetingMessage({
      voucherType: spec.type,
      rawCode: "VIP-8K3M-2P9Q",
      pointsAmount: 50,
      recipientNote: "測試貴賓",
    });
    assert.equal(bannedRe.test(msg), false, `問候語 ${spec.type} 不得含禁字`);
    assert.equal(msg.includes("純伴奏"), false, `C2：GEO 問候語 ${spec.type} 不得宣稱可兌換純伴奏版`);
  }
});
