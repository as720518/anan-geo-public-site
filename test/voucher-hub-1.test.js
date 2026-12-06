/**
 * voucher-hub-1：共用「兌換體驗券」入口（錢包頁輸入券號，或網址 ?voucher= 自動帶入）
 *
 * 全程接真的 points-hub worker（記憶體 SQLite）。
 * 守門：一張券只能兌一次、同一人重送冪等、券種路由正確、過期／作廢不能兌、不能兌給別人帳號（帳戶只認登入會話）。
 * 另含：GEO 後台發券選單加「名片專業版 30 天」（顯示中文、不露英文代碼）、首頁頁尾入口連結。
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

const TEST_SECRET = "test-geo-voucher-hub-1-secret-20261128";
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


async function issueVoucher(ctx, voucherType, extra = {}) {
  const res = await ctx.pointsHub.issueVoucher({ voucherType, recipientNote: "測試", ...extra });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.match(res.raw_code, VIP_CODE_RE);
  return res;
}

async function hubVoucher(ctx, id) {
  return ctx.hubDb.prepare("SELECT * FROM vip_vouchers WHERE id = ?1").bind(id).first();
}

function enterVoucher(ctx, cookie, code, extra = {}) {
  return walletCall(ctx.geoEnv, "POST", "/api/wallet/voucher", { cookie, body: { code, ...extra.body }, ...extra.opts });
}

// ============================================================================
test("GV1 未登入不能兌：回 401、券不動、根本不打帳本", async () => {
  const ctx = createTestEnv();
  const v = await issueVoucher(ctx, "grant_free_points", { pointsAmount: 50 });
  ctx.hubCalls.length = 0;
  const res = await enterVoucher(ctx, "", v.raw_code, { body: { account_id: "pa_whatever" } });
  assert.equal(res.status, 401);
  assert.equal(res.data.code, "AUTH_REQUIRED");
  assert.deepEqual(ctx.hubCalls, []);
  assert.equal((await hubVoucher(ctx, v.voucher.id)).status, "active");
  const wrongMethod = await walletCall(ctx.geoEnv, "GET", "/api/wallet/voucher");
  assert.equal(wrongMethod.status, 405);
});

// ============================================================================
test("GV2 點數券直接入錢包；一張只能兌一次；同一人重送冪等；不能兌給別人帳號（內容帶別人的帳戶編號無效）", async () => {
  const ctx = createTestEnv();
  const a = await loginWallet(ctx, "vhub.a@example.com");
  const b = await loginWallet(ctx, "vhub.b@example.com");
  const acctA = await hubAccount(ctx, "vhub.a@example.com");
  const acctB = await hubAccount(ctx, "vhub.b@example.com");
  const a0 = acctA.free_points;
  const b0 = acctB.free_points;

  const v = await issueVoucher(ctx, "grant_free_points", { pointsAmount: 50 });

  // A 登入，內容硬塞 B 的帳戶編號 → 還是入 A（帳戶只認會話）
  const first = await enterVoucher(ctx, a.cookie, v.raw_code, {
    body: { account_id: acctB.id, accountId: acctB.id, email: "vhub.b@example.com" },
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.ok, true);
  assert.equal(first.data.outcome, "redeemed");
  assert.equal(first.data.type_name, "回饋點");
  assert.equal(first.data.points_granted, 50);
  assert.equal(first.data.idempotent, false);
  assert.equal(first.data.next_step.kind, "wallet");
  assert.equal(first.data.balance.free_points, a0 + 50);
  assert.equal(JSON.stringify(first.data).includes("pa_"), false, "不外露帳戶編號");
  assert.equal((await hubAccount(ctx, "vhub.a@example.com")).free_points, a0 + 50);
  assert.equal((await hubAccount(ctx, "vhub.b@example.com")).free_points, b0, "別人的帳戶不能被入點");
  assert.equal((await hubVoucher(ctx, v.voucher.id)).redeemed_by_account_id, acctA.id);

  // 同一人重送：冪等，不再入點
  const again = await enterVoucher(ctx, a.cookie, v.raw_code);
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.equal(again.data.idempotent, true);
  assert.equal((await hubAccount(ctx, "vhub.a@example.com")).free_points, a0 + 50);
  assert.equal(await hubCount(ctx, "point_ledger", "tx_type = 'vip_grant'"), 1);

  // 別人拿同一張券：已使用
  const other = await enterVoucher(ctx, b.cookie, v.raw_code);
  assert.equal(other.status, 409);
  assert.equal(other.data.code, "VOUCHER_ALREADY_USED");
  assert.equal(other.data.balance, undefined);
  assert.equal((await hubAccount(ctx, "vhub.b@example.com")).free_points, b0);

  // 我的錢包明細看得到這筆入點
  const me = await walletCall(ctx.geoEnv, "GET", "/api/wallet/me", { cookie: a.cookie });
  assert.equal(me.data.balance.free_points, a0 + 50);
  assert.ok(me.data.ledger.some((row) => row.tx_type === "vip_grant" && row.delta_free === 50));
});

// ============================================================================
test("GV3 券種路由：歌曲／歌詞券→做歌頁網址帶券號；GEO 14 天→官方 LINE；名片專業版 30 天→記已兌換待套用；創作點→入創作點", async () => {
  const ctx = createTestEnv();
  const s = await loginWallet(ctx, "vhub.route@example.com");
  const acct = await hubAccount(ctx, "vhub.route@example.com");

  for (const type of ["song_590_free", "lyrics_3x"]) {
    const v = await issueVoucher(ctx, type);
    const res = await enterVoucher(ctx, s.cookie, v.raw_code.toLowerCase());
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.outcome, "redirect");
    assert.equal(res.data.next_step.kind, "song_page");
    assert.equal(res.data.next_step.url, `https://www.cccnan.art/work/song/?voucher=${v.raw_code}&vip=${v.raw_code}`);
    assert.equal((await hubVoucher(ctx, v.voucher.id)).status, "active", "歌曲類的券留到做歌頁才核銷");
  }

  const geo = await issueVoucher(ctx, "geo_trial_14d");
  const geoRes = await enterVoucher(ctx, s.cookie, geo.raw_code);
  assert.equal(geoRes.status, 200, JSON.stringify(geoRes.data));
  assert.equal(geoRes.data.outcome, "redirect");
  assert.equal(geoRes.data.next_step.kind, "geo_line");
  assert.ok(geoRes.data.next_step.url.startsWith("https://line.me/R/oaMessage/%40954pwtpz/?"));
  assert.ok(geoRes.data.next_step.url.endsWith(geo.raw_code));
  assert.equal((await hubVoucher(ctx, geo.voucher.id)).status, "active");

  const nc = await issueVoucher(ctx, "namecard_pro_30d");
  const ncRes = await enterVoucher(ctx, s.cookie, nc.raw_code);
  assert.equal(ncRes.status, 200, JSON.stringify(ncRes.data));
  assert.equal(ncRes.data.outcome, "redeemed");
  assert.equal(ncRes.data.type_name, "名片專業版 30 天");
  assert.equal(ncRes.data.next_step.kind, "namecard_pending");
  assert.equal(ncRes.data.apply_status, "pending_namecard_apply");
  const ncRow = await hubVoucher(ctx, nc.voucher.id);
  assert.equal(ncRow.status, "redeemed");
  assert.equal(ncRow.redeemed_by_account_id, acct.id);
  assert.equal(ncRow.redeemed_target_ref, "namecard_pro_30d:pending_apply");
  const ncAgain = await enterVoucher(ctx, s.cookie, nc.raw_code);
  assert.equal(ncAgain.status, 200);
  assert.equal(ncAgain.data.idempotent, true);

  const paid = await issueVoucher(ctx, "grant_paid_points", { pointsAmount: 20 });
  const paidRes = await enterVoucher(ctx, s.cookie, paid.raw_code);
  assert.equal(paidRes.status, 200, JSON.stringify(paidRes.data));
  assert.equal(paidRes.data.type_name, "創作點");
  assert.equal(paidRes.data.balance.paid_points, 20);

  // 給前端的內容不露英文券種代碼以外的內部欄位（帳戶編號、券編號）
  for (const r of [geoRes, ncRes, paidRes]) {
    const text = JSON.stringify(r.data);
    assert.equal(/pa_[0-9a-f]{6,}|vv_[0-9a-f]{6,}/.test(text), false);
  }
});

// ============================================================================
test("GV4 過期／作廢／查無／空白都不能兌；跨站來源與非 JSON 擋下；都不動點數", async () => {
  const ctx = createTestEnv();
  const s = await loginWallet(ctx, "vhub.bad@example.com");
  const before = (await hubAccount(ctx, "vhub.bad@example.com")).free_points;

  const revoked = await issueVoucher(ctx, "grant_free_points", { pointsAmount: 30 });
  const rv = await ctx.pointsHub.revokeVoucher({ voucherId: revoked.voucher.id });
  assert.equal(rv.ok, true);
  const r1 = await enterVoucher(ctx, s.cookie, revoked.raw_code);
  assert.equal(r1.status, 409);
  assert.equal(r1.data.code, "VOUCHER_REVOKED");
  assert.match(r1.data.error, /作廢/);

  const expired = await issueVoucher(ctx, "namecard_pro_30d", { expiresDays: 1 });
  await ctx.hubDb.prepare("UPDATE vip_vouchers SET expires_at = ?1 WHERE id = ?2").bind(NOW - 10, expired.voucher.id).run();
  const r2 = await enterVoucher(ctx, s.cookie, expired.raw_code);
  assert.equal(r2.status, 409);
  assert.equal(r2.data.code, "VOUCHER_EXPIRED");
  assert.notEqual((await hubVoucher(ctx, expired.voucher.id)).status, "redeemed");

  const r3 = await enterVoucher(ctx, s.cookie, "VIP-2222-3333");
  assert.equal(r3.status, 404);
  const r4 = await enterVoucher(ctx, s.cookie, "   ");
  assert.equal(r4.status, 400);
  assert.equal(r4.data.code, "INVALID_VOUCHER_CODE");

  const good = await issueVoucher(ctx, "grant_free_points", { pointsAmount: 30 });
  const cross = await enterVoucher(ctx, s.cookie, good.raw_code, { opts: { origin: "https://evil.example" } });
  assert.equal(cross.status, 403);
  const form = await walletCall(ctx.geoEnv, "POST", "/api/wallet/voucher", {
    cookie: s.cookie,
    body: `code=${good.raw_code}`,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  assert.equal(form.status, 415);
  assert.equal((await hubVoucher(ctx, good.voucher.id)).status, "active");
  assert.equal((await hubAccount(ctx, "vhub.bad@example.com")).free_points, before);
});

// ============================================================================
test("GV5 GEO 後台發券：選單有「名片專業版 30 天」、顯示中文不露英文代碼、發得出券與白話問候語", async () => {
  const ctx = createTestEnv();
  const { VIP_VOUCHER_TYPES, buildVipGreetingMessage } = await import("../functions/lib/points-hub-client.js");
  assert.equal(VIP_VOUCHER_TYPES.length, 6);
  const nc = VIP_VOUCHER_TYPES.find((t) => t.type === "namecard_pro_30d");
  assert.ok(nc, "券種清單要有名片專業版 30 天");
  assert.match(nc.label, /名片專業版 30 天/);
  assert.equal(nc.needsPoints, false);
  for (const t of VIP_VOUCHER_TYPES) {
    assert.equal(/[a-z]+_[a-z0-9_]+/.test(t.label), false, `選單文字不可露英文代碼：${t.label}`);
  }

  const adminHtml = readFileSync(resolve(GEO_ROOT, "admin/index.html"), "utf8");
  const selectHtml = /<select id="pts-voucher-type"[\s\S]*?<\/select>/.exec(adminHtml)?.[0] || "";
  const options = [...selectHtml.matchAll(/<option value="([^"]+)">([^<]*)<\/option>/g)].map((m) => ({ value: m[1], text: m[2] }));
  assert.equal(options.length, 6);
  const ncOpt = options.find((o) => o.value === "namecard_pro_30d");
  assert.ok(ncOpt, "後台發券選單要有名片專業版 30 天");
  assert.match(ncOpt.text, /名片專業版 30 天/);
  for (const o of options) {
    assert.equal(/[A-Za-z]+_[A-Za-z0-9_]+/.test(o.text), false, `選單文字不可露英文代碼：${o.text}`);
  }
  assert.equal(/體驗券種類（5 種）/.test(adminHtml), false, "種類數量說明要跟著更新");

  const adminJs = readFileSync(resolve(GEO_ROOT, "admin/admin.js"), "utf8");
  assert.match(adminJs, /namecard_pro_30d:\s*"名片專業版 30 天"/, "券清單的類型要顯示中文");
  assert.match(adminJs, /\|\|\s*"其他體驗券"/, "不認得的券種也不可直接露英文代碼");
  assert.match(adminJs, /待名片端套用/, "名片券核銷後要看得出還沒套用");

  const loginResp = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: TEST_ADMIN_PW, mode: "admin" }),
    }),
    env: ctx.geoEnv,
  });
  assert.equal(loginResp.status, 200);
  const adminCookie = (loginResp.headers.get("set-cookie") || "").split(";")[0];
  const issueResp = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/points/vouchers/issue`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ voucher_type: "namecard_pro_30d", recipient_note: "林老闆", expires_days: 30 }),
    }),
    env: ctx.geoEnv,
    pointsHub: ctx.pointsHub,
  });
  const issued = await issueResp.json();
  assert.equal(issueResp.status, 200, JSON.stringify(issued));
  assert.match(issued.raw_code, VIP_CODE_RE);
  assert.equal(issued.voucher.voucher_type, "namecard_pro_30d");
  assert.match(issued.greeting_message, /名片專業版 30 天/);
  assert.ok(issued.greeting_message.includes(`https://anangeo.com/wallet/?voucher=${issued.raw_code}`), "問候語帶共用兌換入口網址");
  assert.equal(/namecard_pro_30d/.test(issued.greeting_message), false);

  // 每一種券的問候語都是白話、沒有禁字
  const bannedRe = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|不做聲音克隆|永久/;
  for (const t of VIP_VOUCHER_TYPES) {
    const msg = buildVipGreetingMessage({ voucherType: t.type, rawCode: "VIP-8K3M-2P9Q", pointsAmount: 50 });
    assert.equal(bannedRe.test(msg), false, t.type);
    assert.equal(/[a-z]+_[a-z0-9_]+/.test(msg.replace(/https?:\/\/\S+/g, "")), false, `問候語不可露英文代碼：${t.type}`);
  }

  // 客人拿這張券到錢包頁就兌得到
  const s = await loginWallet(ctx, "vhub.admin@example.com");
  const res = await enterVoucher(ctx, s.cookie, issued.raw_code);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.next_step.kind, "namecard_pending");
});

// ============================================================================
test("GV6 頁面：錢包頁有「兌換體驗券」區、網址 ?voucher= 自動帶入、首頁頁尾有入口；前端不傳帳戶、不用行內指令碼、無禁字", () => {
  const html = readFileSync(resolve(GEO_ROOT, "wallet/index.html"), "utf8");
  const js = readFileSync(resolve(GEO_ROOT, "wallet/wallet.js"), "utf8");
  const api = readFileSync(resolve(GEO_ROOT, "functions/api/wallet.js"), "utf8");
  const home = readFileSync(resolve(GEO_ROOT, "index.html"), "utf8");

  assert.match(html, /id="h-entry"[^>]*>🎟️ 兌換體驗券</);
  assert.match(html, /<form id="form-voucher"/);
  assert.match(html, /<input id="input-voucher"[^>]*autocapitalize="characters"/);
  assert.match(html, /id="voucher-result"/);
  assert.match(html, /id="login-voucher-hint"/, "還沒登入時要告訴客人登入後會幫他兌換這張券");
  assert.equal(/<script(?![^>]*src=)[^>]*>/i.test(html), false);

  assert.match(js, /searchParams\.get\("voucher"\)/, "網址 ?voucher= 自動帶入");
  assert.match(js, /"\/voucher",\s*"POST"/);
  assert.equal(/account_id|accountId/.test(js), false);
  assert.equal(/localStorage|sessionStorage/.test(js), false);
  assert.equal(/innerHTML/.test(js), false);
  assert.equal(/\b(alert|confirm|prompt)\(/.test(js), false);
  assert.match(js, /https:\/\/www\.cccnan\.art\//, "下一步連結只放行自家網址");
  assert.match(js, /https:\/\/line\.me\//);

  assert.equal(/body\.account_?[iI]d|data\.account_?[iI]d/.test(api), false);

  const footer = /<footer class="site-footer">[\s\S]*?<\/footer>/.exec(home)?.[0] || "";
  // ⚠ 矛盾：原本要求首頁頁尾有「🎟️ 兌換體驗券」小連結；geo-footer-1（總經理 2026-11-28 定稿）頁尾連結只留首頁／常見問答／實戰教學，故改成不應出現。體驗券入口要放哪交總經理裁定。
  // 依總經理 2026-11-28 21:50 裁定：頁尾加回「兌換體驗券」入口（阿男找不到入口）。
  assert.equal(/wallet\/\?from=footer/.test(footer), true, "首頁頁尾要有兌換體驗券入口");

  const bannedRe = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|不做聲音克隆|永久/;
  // ⚠ 矛盾：原本首頁頁尾也要過禁字（含獨立「AI」）；geo-footer-1 定稿白話句「幫店家檢查 AI 會不會推薦你」含 AI，且頁尾已無體驗券入口，故首頁頁尾移出此檢查（錢包三檔照舊）。交總經理裁定。
  for (const [name, content] of [["wallet/index.html", html], ["wallet/wallet.js", js], ["functions/api/wallet.js", api]]) {
    assert.equal(bannedRe.test(content), false, `${name} 不應含禁字`);
  }
});
