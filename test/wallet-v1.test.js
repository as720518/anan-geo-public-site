/**
 * wallet-v1：GEO 網站 /wallet/ 靈感點錢包（Email OTP 登入、看餘額、看明細、換體驗券）＋後台只讀總覽
 *
 * 全程接真的 points-hub worker（記憶體 SQLite），不是假資料。
 * 守門：OTP 身分、不能看別人錢包（IDOR）、重複按不重複扣、跨站請求擋下、總覽只讀、無金鑰落檔。
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handleAdminApi } from "../functions/api/admin.js";
import { onRequest as handlePointsPublicApi } from "../functions/api/points-public.js";
import { GeoPointsHubClient } from "../functions/lib/points-hub-client.js";
import geoWorker from "../worker.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const HUB_ROOT = resolve(GEO_ROOT, "../anan-points-hub");
const { default: pointsHubWorker } = await import(`${HUB_ROOT}/src/worker.js`);
const hubSchemaSql = readFileSync(`${HUB_ROOT}/schema.sql`, "utf8");

const TEST_SECRET = "test-geo-wallet-v1-secret-20261127";
const TEST_ADMIN_PW = "geo-admin-test-pass-wallet";
const TEST_PARTNER_CODE = "geo-partner-test-code-wallet";
const ORIGIN = "https://anangeo.com";
const NOW = 1795700000;
const VIP_CODE_RE = /^VIP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

function createSqliteD1(sql) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(sql);
  const norm = (args) => args.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
  function makeStatement(query, bindings = []) {
    return {
      _query: query,
      _bindings: bindings,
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
        const rows = db.prepare(query).all(...bindings).map((r) => ({ ...r }));
        return { success: true, results: rows, meta: { changes: 0 } };
      },
      async run() {
        const info = db.prepare(query).run(...bindings);
        return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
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
          if (/^\s*SELECT\b/i.test(s._query)) {
            const rows = db.prepare(s._query).all(...s._bindings).map((r) => ({ ...r }));
            results.push({ success: true, results: rows, meta: { changes: 0 } });
          } else {
            const info = db.prepare(s._query).run(...s._bindings);
            results.push({ success: true, results: [], meta: { changes: Number(info?.changes ?? 0) } });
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

function createTestEnv(nowSec = NOW) {
  const hubDb = createSqliteD1(hubSchemaSql);
  const sentOtps = [];
  const hubCalls = [];
  const hubEnv = {
    DB: hubDb,
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    TEST_NOW_SEC: nowSec,
    EMAIL_SENDER: async (msg) => {
      sentOtps.push(msg);
      return { ok: true, id: `otp-mail-${sentOtps.length}` };
    },
  };
  const geoEnv = {
    GEO_ADMIN_PASSWORD: TEST_ADMIN_PW,
    PARTNER_ACCESS_CODE: TEST_PARTNER_CODE,
    POINTS_HUB: {
      async fetch(req) {
        hubCalls.push(`${req.method} ${new URL(req.url).pathname}`);
        return pointsHubWorker.fetch(req, hubEnv);
      },
    },
    POINTS_HUB_SHARED_SECRET: TEST_SECRET,
    TEST_NOW_SEC: nowSec,
  };
  // 直接呼叫既有處理器（官網比對、後台）時用：時鐘對齊測試時間
  const pointsHub = new GeoPointsHubClient({
    serviceBinding: geoEnv.POINTS_HUB,
    sharedSecret: TEST_SECRET,
    clock: () => nowSec,
  });
  return { hubDb, hubEnv, geoEnv, sentOtps, hubCalls, pointsHub };
}

async function walletCall(geoEnv, method, path, { body, cookie, headers = {}, origin = ORIGIN } = {}) {
  const h = new Headers(headers);
  if (cookie) h.set("Cookie", cookie);
  if (origin && method !== "GET") h.set("Origin", origin);
  const init = { method, headers: h };
  if (body !== undefined) {
    if (!h.has("Content-Type")) h.set("Content-Type", "application/json");
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const resp = await geoWorker.fetch(new Request(`${ORIGIN}${path}`, init), geoEnv);
  let data = null;
  try {
    data = await resp.json();
  } catch {}
  return { status: resp.status, data, headers: resp.headers };
}

async function loginWallet(ctx, email) {
  const before = ctx.sentOtps.length;
  const req = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/request", { body: { email } });
  assert.equal(req.status, 200, JSON.stringify(req.data));
  assert.equal(ctx.sentOtps.length, before + 1);
  const otpCode = ctx.sentOtps[ctx.sentOtps.length - 1].otpCode;
  const ver = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/verify", { body: { email, otp_code: otpCode } });
  assert.equal(ver.status, 200, JSON.stringify(ver.data));
  const setCookie = ver.headers.get("set-cookie") || "";
  const pair = setCookie.split(";")[0];
  assert.ok(pair.startsWith("anangeo_wallet_session="), setCookie);
  return { cookie: pair, setCookie, verify: ver, otpCode };
}

async function hubCount(ctx, table, where = "1=1") {
  return Number(await ctx.hubDb.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${where}`).first("cnt"));
}

async function hubAccount(ctx, emailNorm) {
  return ctx.hubDb.prepare("SELECT * FROM point_accounts WHERE email_norm = ?1").bind(emailNorm).first();
}

// ============================================================================
test("G1 未登入一律擋：看錢包、換券都回 401，帳本不動；沒有對外開放的跨站標頭", async () => {
  const ctx = createTestEnv();
  const me = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me");
  assert.equal(me.status, 401);
  assert.equal(me.data.code, "AUTH_REQUIRED");
  assert.equal(me.headers.get("access-control-allow-origin"), null, "錢包 API 不開放跨站讀取");
  assert.equal(me.headers.get("cache-control"), "no-store");

  const redeem = await walletCall(ctx.geoEnv, "POST", "/api/wallet/redeem", {
    body: { sku_code: "lyrics_3x", idempotency_key: "anon-tap-0001-aaaa", account_id: "pa_whatever" },
  });
  assert.equal(redeem.status, 401);
  assert.equal(await hubCount(ctx, "point_ledger"), 0);
  assert.deepEqual(ctx.hubCalls, [], "未登入時根本不該打帳本");

  const unknown = await walletCall(ctx.geoEnv, "GET", "/api/wallet/nope");
  assert.equal(unknown.status, 404);
  const wrongMethod = await walletCall(ctx.geoEnv, "GET", "/api/wallet/redeem");
  assert.equal(wrongMethod.status, 405);
});

// ============================================================================
test("G2 Email 驗證碼登入：錯碼不給進；對了才發 HttpOnly＋Secure＋SameSite=Strict 的會話，回應不外露會話內容；餘額兩池分開", async () => {
  const ctx = createTestEnv();
  const email = "wallet.g2@example.com";

  const bad = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/request", { body: { email: "not-an-email" } });
  assert.equal(bad.status, 400);

  const req = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/request", { body: { email } });
  assert.equal(req.status, 200);
  assert.equal(JSON.stringify(req.data).includes(ctx.sentOtps[0].otpCode), false, "驗證碼只能在信裡");
  const realCode = ctx.sentOtps[0].otpCode;
  const wrongCode = realCode === "000000" ? "000001" : "000000";

  const wrong = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/verify", { body: { email, otp_code: wrongCode } });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.headers.get("set-cookie"), null);
  const badFormat = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/verify", { body: { email, otp_code: "12ab" } });
  assert.equal(badFormat.status, 400);
  // 沒要過驗證碼的信箱，拿別人的碼也進不來
  const otherEmail = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/verify", {
    body: { email: "someone.else@example.com", otp_code: realCode },
  });
  assert.equal(otherEmail.status, 400);
  assert.equal(otherEmail.headers.get("set-cookie"), null);

  const ok = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/verify", { body: { email, otp_code: realCode } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const setCookie = ok.headers.get("set-cookie") || "";
  assert.match(setCookie, /^anangeo_wallet_session=/);
  assert.match(setCookie, /;\s*HttpOnly/i);
  assert.match(setCookie, /;\s*Secure/i);
  assert.match(setCookie, /;\s*SameSite=Strict/i);
  assert.match(setCookie, /;\s*Path=\/api\/wallet/i);
  assert.match(setCookie, /;\s*Max-Age=1800/i);
  const cookiePair = setCookie.split(";")[0];
  const tokenValue = decodeURIComponent(cookiePair.split("=")[1]);
  const bodyText = JSON.stringify(ok.data);
  assert.equal(bodyText.includes(tokenValue), false, "會話不可出現在回應內容（只放 HttpOnly cookie）");
  assert.equal(ok.data.session_token, undefined);
  assert.equal(bodyText.includes("pa_"), false, "不外露帳戶編號");

  // 同一組驗證碼不能再用第二次
  const reuse = await walletCall(ctx.geoEnv, "POST", "/api/wallet/otp/verify", { body: { email, otp_code: realCode } });
  assert.notEqual(reuse.status, 200);

  const me = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", { cookie: cookiePair });
  assert.equal(me.status, 200, JSON.stringify(me.data));
  assert.equal(me.data.balance.free_points, 30, "首次信箱驗證 +30（既有規則）");
  assert.equal(me.data.balance.paid_points, 0);
  assert.equal(me.data.account.email_masked, "w***@example.com");
  assert.ok(Array.isArray(me.data.ledger) && me.data.ledger.length === 1);
  assert.ok(Array.isArray(me.data.items) && me.data.items.length === 2);
  assert.deepEqual(me.data.vouchers, []);
  assert.equal(JSON.stringify(me.data).includes("pa_"), false);
  assert.equal(JSON.stringify(me.data).includes("ref_code"), false);

  // 登出後 cookie 清掉
  const out = await walletCall(ctx.geoEnv, "POST", "/api/wallet/logout", { cookie: cookiePair, body: {} });
  assert.equal(out.status, 200);
  assert.match(out.headers.get("set-cookie") || "", /anangeo_wallet_session=;.*Max-Age=0/i);
});

// ============================================================================
test("G3 不能看別人錢包：帳戶只認會話，網址或內容帶別人的帳戶編號無效；竄改、過期、別種會話、非 cookie 傳遞一律 401", async () => {
  const ctx = createTestEnv();
  const a = await loginWallet(ctx, "wallet.g3.alice@example.com");
  const b = await loginWallet(ctx, "wallet.g3.bob@example.com");
  const acctA = await hubAccount(ctx, "wallet.g3.alice@example.com");
  const acctB = await hubAccount(ctx, "wallet.g3.bob@example.com");
  assert.ok(acctA && acctB && acctA.id !== acctB.id);

  // Bob 換一張券
  const bobRedeem = await walletCall(ctx.geoEnv, "POST", "/api/wallet/redeem", {
    cookie: b.cookie,
    body: { sku_code: "lyrics_3x", idempotency_key: "bob-tap-0001-aaaa" },
  });
  assert.equal(bobRedeem.status, 200, JSON.stringify(bobRedeem.data));
  const bobCode = bobRedeem.data.voucher.code;
  assert.match(bobCode, VIP_CODE_RE);

  // Alice 帶 Bob 的帳戶編號去看 → 仍是 Alice 自己的
  const peek = await walletCall(
    ctx.geoEnv,
    "GET",
    `/api/wallet/me?account_id=${acctB.id}&email=wallet.g3.bob@example.com`,
    { cookie: a.cookie }
  );
  assert.equal(peek.status, 200);
  assert.equal(peek.data.account.email_masked, "w***@example.com");
  assert.equal(peek.data.balance.free_points, 30, "Alice 還是 30，Bob 已剩 15");
  assert.deepEqual(peek.data.vouchers, []);
  assert.equal(JSON.stringify(peek.data).includes(bobCode), false, "看不到 Bob 的券號");

  // Alice 換券時在內容塞 Bob 的帳戶編號 → 扣的是 Alice
  const aliceRedeem = await walletCall(ctx.geoEnv, "POST", "/api/wallet/redeem", {
    cookie: a.cookie,
    body: { sku_code: "lyrics_3x", idempotency_key: "alice-tap-0001-aa", account_id: acctB.id, accountId: acctB.id },
  });
  assert.equal(aliceRedeem.status, 200);
  assert.equal((await hubAccount(ctx, "wallet.g3.alice@example.com")).free_points, 15);
  assert.equal((await hubAccount(ctx, "wallet.g3.bob@example.com")).free_points, 15);
  assert.notEqual(aliceRedeem.data.voucher.code, bobCode);
  // 用 Bob 用過的冪等鍵也拿不到 Bob 的券
  const sameKey = await walletCall(ctx.geoEnv, "POST", "/api/wallet/redeem", {
    cookie: a.cookie,
    body: { sku_code: "lyrics_3x", idempotency_key: "bob-tap-0001-aaaa" },
  });
  assert.equal(JSON.stringify(sameKey.data).includes(bobCode), false);

  // 竄改會話內容（把帳戶換成 Bob、簽章沿用）→ 401
  const rawToken = decodeURIComponent(a.cookie.split("=")[1]);
  const [payloadB64, sig] = rawToken.split(".");
  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  assert.equal(payload.aid, acctA.id);
  const forgedPayload = Buffer.from(JSON.stringify({ ...payload, aid: acctB.id }), "utf8").toString("base64url");
  const forged = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", {
    cookie: `anangeo_wallet_session=${encodeURIComponent(`${forgedPayload}.${sig}`)}`,
  });
  assert.equal(forged.status, 401);
  const garbage = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", { cookie: "anangeo_wallet_session=abc.def" });
  assert.equal(garbage.status, 401);

  // 別種會話（官網比對用的 points session）不能拿來開錢包
  const pubReq = await handlePointsPublicApi({
    request: new Request(`${ORIGIN}/api/points/otp/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "wallet.g3.bob@example.com" }),
    }),
    env: ctx.geoEnv,
    pointsHub: ctx.pointsHub,
  });
  assert.equal(pubReq.status, 200);
  const pubVer = await handlePointsPublicApi({
    request: new Request(`${ORIGIN}/api/points/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "wallet.g3.bob@example.com", otp_code: ctx.sentOtps[ctx.sentOtps.length - 1].otpCode }),
    }),
    env: ctx.geoEnv,
    pointsHub: ctx.pointsHub,
  });
  const pubData = await pubVer.json();
  assert.equal(pubVer.status, 200);
  const cross = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", {
    cookie: `anangeo_wallet_session=${encodeURIComponent(pubData.session_token)}`,
  });
  assert.equal(cross.status, 401);

  // 會話只認 cookie：放在標頭或內容都不算
  const viaHeader = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", {
    headers: { Authorization: `Bearer ${rawToken}`, "X-Points-Session": rawToken, "X-Wallet-Session": rawToken },
  });
  assert.equal(viaHeader.status, 401);

  // 過期（30 分鐘）→ 401
  const later = { ...ctx.geoEnv, TEST_NOW_SEC: NOW + 1801 };
  const expired = await walletCall(later, "GET", "/api/wallet/me", { cookie: a.cookie });
  assert.equal(expired.status, 401);
  ctx.hubEnv.TEST_NOW_SEC = NOW + 1799; // 帳本端時鐘一起往後撥（服務間簽章有 ±300 秒限制）
  const stillOk = await walletCall({ ...ctx.geoEnv, TEST_NOW_SEC: NOW + 1799 }, "GET", "/api/wallet/me", { cookie: a.cookie });
  assert.equal(stillOk.status, 200);
});

// ============================================================================
test("G4 換券：重複按（同一把鍵）只扣一次；跨站來源與非 JSON 擋下且不扣點；點數不夠不給換、餘額不會變負", async () => {
  const ctx = createTestEnv();
  const s = await loginWallet(ctx, "wallet.g4@example.com");
  const emailNorm = "wallet.g4@example.com";
  const post = (body, extra = {}) => walletCall(ctx.geoEnv, "POST", "/api/wallet/redeem", { cookie: s.cookie, body, ...extra });

  // 跨站來源（別的網站偷送表單）→ 403，不扣點
  const evil = await post({ sku_code: "lyrics_3x", idempotency_key: "evil-tap-0001-aaaa" }, { origin: "https://evil.example" });
  assert.equal(evil.status, 403);
  assert.equal(evil.data.code, "CROSS_ORIGIN_BLOCKED");
  const crossSite = await post(
    { sku_code: "lyrics_3x", idempotency_key: "evil-tap-0002-aaaa" },
    { origin: "", headers: { "Sec-Fetch-Site": "cross-site" } }
  );
  assert.equal(crossSite.status, 403);
  // 表單格式（不是 JSON）→ 415
  const form = await post("sku_code=lyrics_3x&idempotency_key=evil-tap-0003-aaaa", {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  assert.equal(form.status, 415);
  assert.equal((await hubAccount(ctx, emailNorm)).free_points, 30);
  assert.equal(await hubCount(ctx, "point_ledger", "tx_type = 'spend_redeem'"), 0);

  // 不在錢包清單的品項、缺冪等鍵 → 400
  const badSku = await post({ sku_code: "song_590_redeem", idempotency_key: "g4-tap-bad-0001-aa" });
  assert.equal(badSku.status, 400);
  const noKey = await post({ sku_code: "lyrics_3x" });
  assert.equal(noKey.status, 400);

  // 連按三次同一把鍵 → 只扣 15 點、只有一張券
  const [r1, r2, r3] = await Promise.all([
    post({ sku_code: "lyrics_3x", idempotency_key: "g4-tap-0001-aaaaaa" }),
    post({ sku_code: "lyrics_3x", idempotency_key: "g4-tap-0001-aaaaaa" }),
    post({ sku_code: "lyrics_3x", idempotency_key: "g4-tap-0001-aaaaaa" }),
  ]);
  const oks = [r1, r2, r3].filter((r) => r.status === 200);
  assert.ok(oks.length >= 1, JSON.stringify([r1.data, r2.data, r3.data]));
  const again = await post({ sku_code: "lyrics_3x", idempotency_key: "g4-tap-0001-aaaaaa" });
  assert.equal(again.status, 200);
  assert.equal(again.data.idempotent, true);
  for (const r of oks) assert.equal(r.data.voucher.code, again.data.voucher.code);
  assert.equal((await hubAccount(ctx, emailNorm)).free_points, 15);
  assert.equal(await hubCount(ctx, "point_ledger", "tx_type = 'spend_redeem'"), 1);
  assert.equal(await hubCount(ctx, "vip_vouchers"), 1);
  assert.equal(again.data.balance.free_points, 15);
  assert.equal(again.data.points_spent, 15);
  assert.equal(JSON.stringify(again.data).includes("pa_"), false);

  // 14 天體驗要 200 點 → 不夠，不給換
  const poor = await post({ sku_code: "geo_trial_14d", idempotency_key: "g4-tap-0002-bbbbbb" });
  assert.equal(poor.status, 409);
  assert.equal(poor.data.code, "INSUFFICIENT_TOTAL_POINTS");
  // 第二張歌詞券（剩 15 剛好）→ 成功；第三張 → 不夠
  const second = await post({ sku_code: "lyrics_3x", idempotency_key: "g4-tap-0003-cccccc" });
  assert.equal(second.status, 200);
  const third = await post({ sku_code: "lyrics_3x", idempotency_key: "g4-tap-0004-dddddd" });
  assert.equal(third.status, 409);
  const end = await hubAccount(ctx, emailNorm);
  assert.equal(end.free_points, 0);
  assert.equal(end.paid_points, 0);
  assert.equal(await hubCount(ctx, "vip_vouchers"), 2);

  // 錢包頁重開：兩張券都在、明細有 3 筆（+30、-15、-15）
  const me = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", { cookie: s.cookie });
  assert.equal(me.data.vouchers.length, 2);
  assert.equal(me.data.ledger.length, 3);
  assert.equal(me.data.balance.free_points, 0);
  // GEO 端換券只打錢包路由，沒有碰舊扣點／退點路由
  assert.equal(ctx.hubCalls.includes("POST /v1/points/redeem"), false);
  assert.equal(ctx.hubCalls.includes("POST /v1/points/refund-redeem"), false);
  assert.ok(ctx.hubCalls.includes("POST /v1/wallet/redeem-voucher"));
});

// ============================================================================
test("G5 後台「靈感點/VIP」總覽：站長看得到發出、已用、流通、即將到期（只讀）；合夥人 403", async () => {
  const ctx = createTestEnv();
  const s = await loginWallet(ctx, "wallet.g5@example.com");
  const r = await walletCall(ctx.geoEnv, "POST", "/api/wallet/redeem", {
    cookie: s.cookie,
    body: { sku_code: "lyrics_3x", idempotency_key: "g5-tap-0001-aaaaaa" },
  });
  assert.equal(r.status, 200);

  const login = async (password, mode) => {
    const resp = await handleAdminApi({
      request: new Request(`${ORIGIN}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, mode, ...(mode === "partner" ? { partner_name: "測試夥伴" } : {}) }),
      }),
      env: ctx.geoEnv,
    });
    assert.equal(resp.status, 200);
    return (resp.headers.get("set-cookie") || "").split(";")[0];
  };
  const adminCookie = await login(TEST_ADMIN_PW, "admin");

  const snapshot = async () =>
    JSON.stringify({
      ledger: await hubCount(ctx, "point_ledger"),
      vouchers: await hubCount(ctx, "vip_vouchers"),
      accounts: (await ctx.hubDb.prepare("SELECT id, free_points, paid_points, version FROM point_accounts").all()).results,
    });
  const before = await snapshot();
  const resp = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/points/overview`, { method: "GET", headers: { Cookie: adminCookie } }),
    env: ctx.geoEnv,
    pointsHub: ctx.pointsHub,
  });
  assert.equal(resp.status, 200);
  const data = await resp.json();
  assert.ok(data.points_totals, "總覽要帶 points_totals");
  assert.deepEqual(data.points_totals.issued, { free: 30, paid: 0 });
  assert.deepEqual(data.points_totals.used, { free: 15, paid: 0 });
  assert.deepEqual(data.points_totals.circulating, { free: 15, paid: 0 });
  assert.equal(data.points_totals.expiring_soon.points, 0);
  assert.equal(data.points_totals.balanced, true);
  assert.equal(data.points_totals.wallet_vouchers.issued, 1);
  assert.ok(data.stats && typeof data.stats.total_accounts === "number", "原有欄位不變");
  assert.equal(await snapshot(), before, "總覽只讀");

  const partnerCookie = await login(TEST_PARTNER_CODE, "partner");
  const denied = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/points/overview`, { method: "GET", headers: { Cookie: partnerCookie } }),
    env: ctx.geoEnv,
    pointsHub: ctx.pointsHub,
  });
  assert.equal(denied.status, 403);
  const anon = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/points/overview`, { method: "GET" }),
    env: ctx.geoEnv,
  });
  assert.equal(anon.status, 401);

  // 後台畫面：總覽卡片在「靈感點/VIP」分頁最上方，且沒有任何加點／扣點輸入
  const adminHtml = readFileSync(resolve(GEO_ROOT, "admin/index.html"), "utf8");
  const tabStart = adminHtml.indexOf('id="tab-points"');
  const totalsIdx = adminHtml.indexOf('id="pts-totals-card"');
  const voucherFormIdx = adminHtml.indexOf('id="pts-voucher-form"');
  assert.ok(tabStart > 0 && totalsIdx > tabStart && totalsIdx < voucherFormIdx, "總覽卡片要在分頁最上方");
  for (const id of ["pts-total-issued", "pts-total-used", "pts-total-circulating", "pts-total-expiring"]) {
    assert.ok(adminHtml.includes(`id="${id}"`), `缺 ${id}`);
  }
  // 卡片範圍：從總覽卡片開頭，到下一張卡片（發體驗券）的註解為止
  const nextCardIdx = adminHtml.indexOf("<!-- 1. 一鍵產生 VIP 券號 -->");
  assert.ok(nextCardIdx > totalsIdx && nextCardIdx < voucherFormIdx);
  const card = adminHtml.slice(totalsIdx, nextCardIdx);
  assert.equal(/<input|<form|<select|<textarea/i.test(card), false, "總覽卡片只讀，不可有輸入欄位");
  const adminJs = readFileSync(resolve(GEO_ROOT, "admin/admin.js"), "utf8");
  assert.match(adminJs, /renderPointsTotals/);
  assert.match(adminJs, /points_totals/);
});

// ============================================================================
test("G6 錢包頁面與安全掃描：/wallet/ 大字手機版、不給搜尋引擎收錄、前端不傳帳戶編號、無禁字、無金鑰落檔", () => {
  const htmlPath = resolve(GEO_ROOT, "wallet/index.html");
  const jsPath = resolve(GEO_ROOT, "wallet/wallet.js");
  const apiPath = resolve(GEO_ROOT, "functions/api/wallet.js");
  for (const p of [htmlPath, jsPath, apiPath]) assert.ok(existsSync(p), `缺檔 ${p}`);

  const html = readFileSync(htmlPath, "utf8");
  const js = readFileSync(jsPath, "utf8");
  const api = readFileSync(apiPath, "utf8");
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1/);
  assert.match(html, /<meta name="robots" content="noindex/);
  assert.match(html, /lang="zh-Hant/);
  const baseFont = /body\s*\{[^}]*font-size:\s*(\d+)px/.exec(html);
  assert.ok(baseFont && Number(baseFont[1]) >= 20, "內文字級至少 20px");
  assert.match(html, /min-height:\s*(5[6-9]|[6-9]\d)px/, "按鈕高度至少 56px");
  assert.match(html, /回饋點/);
  assert.match(html, /創作點/);
  assert.match(html, /即將到期/);
  assert.match(html, /明細/);
  assert.match(html, /不能換現金/);
  assert.match(html, /inputmode="numeric"/);
  assert.equal(/<script(?![^>]*src=)[^>]*>/i.test(html), false, "不放行內指令碼");

  // 前端只送品項與冪等鍵，帳戶一律由伺服器會話決定
  assert.equal(/account_id|accountId/.test(js), false);
  assert.match(js, /idempotency_key/);
  assert.match(js, /credentials:\s*"same-origin"/);
  assert.equal(/localStorage|sessionStorage/.test(js), false, "不把會話或券號存在瀏覽器儲存區");
  assert.equal(/innerHTML/.test(js), false, "畫面一律用 textContent，避免帳本文字被當成網頁語法");
  assert.equal(/\b(alert|confirm|prompt)\(/.test(js), false);

  // 伺服器端：帳戶只取自會話；不處理任何帳戶參數
  assert.equal(/searchParams\.get\(["']account_id["']\)/.test(api), false);
  assert.equal(/body\.account_?[iI]d|data\.account_?[iI]d/.test(api), false);
  assert.match(api, /SameSite=Strict/);
  assert.match(api, /HttpOnly/);

  const bannedRe = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|不做聲音克隆|永久/;
  const secretRe = /(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{35}|BEGIN (?:RSA |EC )?PRIVATE KEY)/;
  for (const [name, content] of [["wallet/index.html", html], ["wallet/wallet.js", js], ["functions/api/wallet.js", api]]) {
    assert.equal(bannedRe.test(content), false, `${name} 不應含禁字`);
    assert.equal(secretRe.test(content), false, `${name} 不應含金鑰`);
  }
  const wrangler = readFileSync(resolve(GEO_ROOT, "wrangler.jsonc"), "utf8");
  assert.equal(/SHARED_SECRET"\s*:/.test(wrangler), false, "密鑰不可寫進設定檔");
  const assetsIgnore = readFileSync(resolve(GEO_ROOT, ".assetsignore"), "utf8");
  assert.match(assetsIgnore, /^test\/$/m);
  assert.match(assetsIgnore, /^functions\/$/m);
  assert.match(assetsIgnore, /^\*\.bak-\*$/m, "備份檔不可被當成網站檔案送上線");
});
