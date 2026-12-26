/**
 * Cloudflare Worker / Pages Function: /api/wallet/*（單號 wallet-v1）
 * 靈感點錢包簡化第一版：只做三件事——看餘額、看明細、用點數換體驗券。
 *
 * - POST /api/wallet/otp/request   寄 6 碼信箱驗證碼（沿用 points-hub 既有 Email OTP）
 * - POST /api/wallet/otp/verify    驗證通過後發短期會話（只放 HttpOnly cookie，不放回應內容）
 * - GET  /api/wallet/me            本人的回饋點、創作點、即將到期、可換清單、我的券、明細
 * - GET  /api/wallet/ledger        點數明細（ps-06：?kind= 分類、?before= 往前翻）
 * - GET  /api/wallet/mine          我換到的（ps-06：?before= 往前翻）
 * - GET  /api/wallet/share         我的推薦碼（geo-share-1：?stats=1 另附介紹幾位、拿到多少；沒登入回 logged_in:false，不回 401）
 * - POST /api/wallet/redeem        換體驗券（扣點在 points-hub 只經既有 redeemPoints）
 * - POST /api/wallet/logout        登出
 * - POST /api/wallet/voucher       兌換體驗券（voucher-hub-1：輸入站長發的券號，依券種回下一步）
 *
 * 安全重點：
 * - 身分只認會話 cookie 裡簽過章的帳戶；網址或內容帶來的帳戶參數一概不看
 * - cookie：HttpOnly、Secure、SameSite=Strict、只送到 /api/wallet
 * - 寫入類請求要同站來源且內容為 JSON（擋別的網站偷送表單）
 * - 不開放跨站讀取（沒有 Access-Control-Allow-Origin）
 */

import { validateEmail } from "./lead.js";
import { createPointsHubClientFromEnv, hmacSha256Hex, sha256Hex } from "../lib/points-hub-client.js";

const MAX_BODY_BYTES = 4 * 1024;
const SESSION_COOKIE_NAME = "anangeo_wallet_session";
const SESSION_COOKIE_PATH = "/api/wallet";
const SESSION_TTL_SECONDS = 1800; // 30 分鐘
const SESSION_KIND = "wallet";

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      ...extraHeaders,
    },
  });
}

function getNowSec(env) {
  return Number.isInteger(env?.TEST_NOW_SEC) ? env.TEST_NOW_SEC : Math.floor(Date.now() / 1000);
}

function getSessionSecret(env) {
  const s = typeof env?.POINTS_HUB_SHARED_SECRET === "string" ? env.POINTS_HUB_SHARED_SECRET.trim() : "";
  return s ? `geo_wallet_session_v1:${s}` : "";
}

function base64UrlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(b64url) {
  const clean = String(b64url || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const binary = atob(`${clean}${pad}`);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function createWalletSession({ accountId, emailNorm, env }) {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const nowSec = getNowSec(env);
  const exp = nowSec + SESSION_TTL_SECONDS;
  const payloadStr = base64UrlEncode(
    JSON.stringify({ v: 1, k: SESSION_KIND, aid: accountId, em: emailNorm, iat: nowSec, exp })
  );
  const sig = await hmacSha256Hex(payloadStr, secret);
  return { token: `${payloadStr}.${sig}`, expiresAt: exp };
}

async function verifyWalletSession(rawToken, env) {
  const secret = getSessionSecret(env);
  if (!secret || typeof rawToken !== "string") return null;
  const trimmed = rawToken.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0 || dot !== trimmed.lastIndexOf(".")) return null;
  const payloadStr = trimmed.slice(0, dot);
  const providedSig = trimmed.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/.test(providedSig)) return null;

  const expectedSig = await hmacSha256Hex(payloadStr, secret);
  if (!timingSafeEqualStr(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payloadStr));
    if (
      !parsed ||
      parsed.v !== 1 ||
      parsed.k !== SESSION_KIND ||
      typeof parsed.aid !== "string" ||
      !parsed.aid ||
      typeof parsed.em !== "string"
    ) {
      return null;
    }
    if (!Number.isInteger(parsed.exp) || getNowSec(env) > parsed.exp) return null;
    return { accountId: parsed.aid, emailNorm: parsed.em, exp: parsed.exp };
  } catch {
    return null;
  }
}

function readCookie(cookieHeader, name) {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return "";
      }
    }
  }
  return "";
}

/** 會話只從 cookie 讀，不接受標頭或內容傳遞 */
async function readSession(request, env) {
  const raw = readCookie(request.headers.get("cookie"), SESSION_COOKIE_NAME);
  return raw ? verifyWalletSession(raw, env) : null;
}

function buildSessionCookie(value, maxAge, reqUrl) {
  const isLocalDev = reqUrl.protocol === "http:" && (reqUrl.hostname === "localhost" || reqUrl.hostname === "127.0.0.1");
  return [
    `${SESSION_COOKIE_NAME}=${value ? encodeURIComponent(value) : ""}`,
    `Path=${SESSION_COOKIE_PATH}`,
    "HttpOnly",
    ...(isLocalDev ? [] : ["Secure"]),
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ].join("; ");
}

/** 寫入類請求：必須同站來源、內容為 JSON */
function checkWriteRequest(request, reqUrl) {
  const origin = (request.headers.get("origin") || "").trim();
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = "";
    }
    if (!originHost || originHost !== reqUrl.host) {
      return { ok: false, status: 403, code: "CROSS_ORIGIN_BLOCKED", error: "請從阿男靈感點錢包的頁面操作。" };
    }
  }
  const fetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return { ok: false, status: 403, code: "CROSS_ORIGIN_BLOCKED", error: "請從阿男靈感點錢包的頁面操作。" };
  }
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return { ok: false, status: 415, code: "UNSUPPORTED_MEDIA_TYPE", error: "請求格式不正確。" };
  }
  return { ok: true };
}

async function readJsonBody(request) {
  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, status: 400, code: "INVALID_BODY", error: "無法讀取請求內容。" };
  }
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE", error: "送出資料超過上限。" };
  }
  if (!rawText.trim()) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, code: "INVALID_JSON", error: "請求格式不正確。" };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", error: "請求格式不正確。" };
  }
}

async function extractIpHash(request) {
  const ip = (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0] ||
    ""
  ).trim();
  if (!ip) return "";
  return sha256Hex(`geo-web-ip:${ip}`);
}

function hubUnavailable() {
  return jsonResponse(
    { ok: false, code: "POINTS_HUB_NOT_CONFIGURED", error: "點數服務暫時連不上，請稍後再試，或加 LINE @954pwtpz 找阿男。" },
    503
  );
}

function hubError(res, fallbackMessage, fallbackStatus = 502) {
  return jsonResponse(
    { ok: false, code: res?.error || "WALLET_ERROR", error: res?.message || fallbackMessage },
    res?.status || fallbackStatus
  );
}

const AUTH_REQUIRED = {
  ok: false,
  code: "AUTH_REQUIRED",
  error: "請先用信箱驗證碼登入，才能看自己的靈感點。",
};

const REF_COOKIE_NAME = "anangeo_ref";

function readRefCookie(request) {
  const raw = readCookie(request.headers.get("Cookie") || "", REF_COOKIE_NAME);
  let code = "";
  try {
    code = decodeURIComponent(String(raw || "")).trim().toUpperCase();
  } catch {
    code = "";
  }
  return /^[A-Z0-9_-]{4,32}$/.test(code) ? code : "";
}

// ref-bind-1：只把畫面需要的欄位給前端（不給推薦人的帳戶編號、信箱）
function bindingView(b) {
  if (!b || typeof b !== "object") return null;
  return {
    referrer_display_name: String(b.referrer_display_name || ""),
    bound_at: Number(b.bound_at || 0),
    expires_at: Number(b.expires_at || 0),
    days_left: Number(b.days_left || 0),
    expired: Boolean(b.expired),
  };
}

function referralView(prompt) {
  const s = prompt.screen && typeof prompt.screen === "object" ? prompt.screen : null;
  return {
    state: String(prompt.state || "none"),
    has_line: Boolean(prompt.has_line),
    ...(prompt.message ? { message: String(prompt.message) } : {}),
    ...(prompt.binding ? { binding: bindingView(prompt.binding) } : {}),
    ...(s
      ? {
          screen: {
            version: String(s.version || ""),
            kind: String(s.kind || ""),
            text: String(s.text || ""),
            referrer_display_name: String(s.referrer_display_name || ""),
            term_days: Number(s.term_days || 0),
            confirm_label: String(s.confirm_label || "確認綁定"),
            decline_label: String(s.decline_label || "先不要"),
          },
        }
      : {}),
  };
}

// ps-05：點數商店清單。只有 SHOP_MODE 剛好是 on 才轉送（拿掉就回舊畫面）；只給畫面需要的欄位，不給網址。
const SHOP_VIEW_MODES = ["voucher", "go", "info", "soon"];

function pointsView(p) {
  return p && typeof p === "object" ? { free_points: Number(p.free_points || 0), paid_points: Number(p.paid_points || 0) } : null;
}

function numberOrNull(v) {
  return Number.isFinite(v) ? v : null;
}

function shopView(shop) {
  return shop
    .filter((s) => s && typeof s === "object" && SHOP_VIEW_MODES.includes(s.mode))
    .map((s) => ({
      sku_code: String(s.sku_code || ""),
      name: String(s.name || ""),
      tab: String(s.tab || ""),
      icon: String(s.icon || ""),
      plain_desc: String(s.plain_desc || ""),
      where_to_use: String(s.where_to_use || ""),
      mode: s.mode,
      go_target: typeof s.go_target === "string" ? s.go_target : null,
      confirm_notes: Array.isArray(s.confirm_notes) ? s.confirm_notes.map(String) : [],
      cost: numberOrNull(s.cost),
      cost_min: numberOrNull(s.cost_min),
      cost_max: numberOrNull(s.cost_max),
      valid_days: numberOrNull(s.valid_days),
      affordable: s.affordable === true,
      short_by: Number(s.short_by || 0),
      after_balance: pointsView(s.after_balance),
      blocked_reason: s.blocked_reason === null ? null : String(s.blocked_reason || "unknown"),
    }));
}

// ps-06：明細與我換到的，一樣只給畫面需要的欄位
function rowsOf(res, view) {
  const rows = Array.isArray(res.rows) ? res.rows : [];
  return rows.filter((r) => r && typeof r === "object").map(view);
}

function ledgerRowView(r) {
  return {
    kind: String(r.kind || ""),
    item: String(r.item || ""),
    detail: String(r.detail || ""),
    delta_free: Number(r.delta_free || 0),
    delta_paid: Number(r.delta_paid || 0),
    balance_free_after: Number(r.balance_free_after || 0),
    balance_paid_after: Number(r.balance_paid_after || 0),
    created_at: Number(r.created_at || 0),
  };
}

function mineRowView(r) {
  return {
    source: r.source === "points" ? "points" : "entry",
    name: String(r.name || ""),
    status: String(r.status || ""),
    code: typeof r.code === "string" ? r.code : null,
    code_hint: typeof r.code_hint === "string" ? r.code_hint : null,
    expires_at: numberOrNull(r.expires_at),
    exchanged_at: numberOrNull(r.exchanged_at),
    applied_at: numberOrNull(r.applied_at),
    points_spent: Number(r.points_spent || 0),
    how_to_use: String(r.how_to_use || ""),
  };
}

// geo-share-1：分享面板與「我的推薦連結」。推薦碼格式與站上 app.js、pay.js 相同。
const SHARE_REF_RE = /^[A-Z0-9][A-Z0-9_-]{3,31}$/;
const RECENT_LEDGER_LIMIT = 10; // 點數中心 /v1/accounts/summary 的 recent_ledger 最多給 10 筆

function countOrNull(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}

/**
 * 只有「流水全部都在手上」才算得出推薦回饋點；算法同點數中心 getMyReferrals（推薦入帳減退款收回，到期不算）。
 * 筆數到上限代表可能還有更早的，算不準就回 null（畫面不顯示，不猜）。
 */
function referralPointsFromSummary(summary) {
  const rows = summary?.recent_ledger;
  if (!Array.isArray(rows) || rows.length >= RECENT_LEDGER_LIMIT) return null;
  if (summary.account?.partner_status === "active") return null; // 推廣大使拿的是分潤，不是點數
  let net = 0;
  for (const row of rows) {
    const isEarn = row?.tx_type === "earn_referral";
    const isClawback = row?.tx_type === "clawback" && row?.sku_or_quest_code === "referral_paid_deal";
    if (isEarn || isClawback) net += Number(row.delta_free || 0) + Number(row.delta_paid || 0);
  }
  return Math.max(0, net);
}

/** 只給畫面要的三樣：碼、幾位、拿到多少。不帶帳號編號、不帶朋友的名字或信箱。 */
async function readShareInfo(pointsHub, accountId, withStats) {
  const safe = (fn) => Promise.resolve().then(fn).catch(() => null);
  const [summary, mine] = await Promise.all([
    safe(() => pointsHub.getAccountSummary({ accountId })),
    withStats && typeof pointsHub.getMyReferrals === "function" ? safe(() => pointsHub.getMyReferrals({ accountId })) : null,
  ]);
  if (!summary?.ok || summary.account?.id !== accountId) return null;
  const code = String(summary.account.ref_code || "").trim().toUpperCase();
  const info = { ready: SHARE_REF_RE.test(code), ref_code: SHARE_REF_RE.test(code) ? code : null };
  if (!withStats) return info;
  const own = mine?.ok && mine.account_id === accountId ? mine : null;
  const reward = own?.rewards && typeof own.rewards === "object" ? own.rewards : null;
  return {
    ...info,
    referral_count: own ? countOrNull(own.referral_count) : null,
    reward_points: reward?.kind === "points" ? countOrNull(reward.points_total) : reward ? null : referralPointsFromSummary(summary),
    reward_twd: reward?.kind === "cash" ? countOrNull(reward.total_twd) : null,
  };
}

const PAGE_CURSOR_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LEDGER_KINDS = ["", "earn", "spend", "expire"];

export async function onRequest(context) {
  const { request, env = {} } = context || {};
  const fetchFn = typeof context?.fetch === "function" ? context.fetch : globalThis.fetch;
  const pointsHub =
    context?.pointsHub !== undefined
      ? context.pointsHub
      : createPointsHubClientFromEnv(env, { fetcher: fetchFn, clock: () => getNowSec(env) });

  const reqUrl = new URL(request.url);
  const pathname = reqUrl.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();

  const routes = {
    "/api/wallet/otp/request": "POST",
    "/api/wallet/otp/verify": "POST",
    "/api/wallet/me": "GET",
    "/api/wallet/ledger": "GET",
    "/api/wallet/mine": "GET",
    "/api/wallet/share": "GET",
    "/api/wallet/redeem": "POST",
    "/api/wallet/logout": "POST",
    "/api/wallet/voucher": "POST",
    // ref-bind-1：推薦帳號綁定（記下邀請、確認綁定／續綁／先不要）
    "/api/wallet/referral/invite": "POST",
    "/api/wallet/referral/consent": "POST",
  };
  if (!Object.prototype.hasOwnProperty.call(routes, pathname)) {
    return jsonResponse({ ok: false, code: "NOT_FOUND", error: "沒有這個端點。" }, 404);
  }
  if (method !== routes[pathname]) {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: `此端點僅支援 ${routes[pathname]}。` }, 405);
  }

  let body = {};
  if (method === "POST") {
    const writeCheck = checkWriteRequest(request, reqUrl);
    if (!writeCheck.ok) {
      return jsonResponse({ ok: false, code: writeCheck.code, error: writeCheck.error }, writeCheck.status);
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }
    body = parsed.data;
  }

  // 1. 寄驗證碼
  if (pathname === "/api/wallet/otp/request") {
    if (!pointsHub) return hubUnavailable();
    const emailCheck = validateEmail(body.email);
    if (!emailCheck.ok) {
      return jsonResponse({ ok: false, code: emailCheck.code, error: emailCheck.error }, 400);
    }
    const otpRes = await pointsHub.requestEmailOtp({
      email: emailCheck.email,
      targetChannel: "geo_web",
      ipHash: await extractIpHash(request),
    });
    if (!otpRes.ok) return hubError(otpRes, "驗證碼寄送失敗，請稍後再試。");
    return jsonResponse({
      ok: true,
      expires_at: otpRes.expires_at,
      message: "驗證碼已寄到你的信箱，10 分鐘內有效。",
    });
  }

  // 2. 驗證碼登入
  if (pathname === "/api/wallet/otp/verify") {
    if (!pointsHub) return hubUnavailable();
    const emailCheck = validateEmail(body.email);
    if (!emailCheck.ok) {
      return jsonResponse({ ok: false, code: emailCheck.code, error: emailCheck.error }, 400);
    }
    const otpCode = String(body.otp_code ?? "").trim();
    if (!/^\d{6}$/.test(otpCode)) {
      return jsonResponse({ ok: false, code: "INVALID_OTP_FORMAT", error: "請輸入 6 位數字驗證碼。" }, 400);
    }
    const verRes = await pointsHub.verifyEmailOtp({
      email: emailCheck.email,
      otpCode,
      targetChannel: "geo_web",
    });
    if (!verRes.ok || !verRes.account?.id) {
      return hubError(verRes, "驗證碼不正確或已過期。", 400);
    }
    const session = await createWalletSession({
      accountId: verRes.account.id,
      emailNorm: verRes.account.email_norm,
      env,
    });
    if (!session) {
      return jsonResponse({ ok: false, code: "SESSION_SIGNING_UNAVAILABLE", error: "登入服務暫時無法使用。" }, 503);
    }
    return jsonResponse(
      {
        ok: true,
        verified: true,
        session_expires_at: session.expiresAt,
        first_bind_points: Number(verRes.rewards?.bind_points ?? 0),
      },
      200,
      { "Set-Cookie": buildSessionCookie(session.token, SESSION_TTL_SECONDS, reqUrl) }
    );
  }

  // 3. 登出
  if (pathname === "/api/wallet/logout") {
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": buildSessionCookie("", 0, reqUrl) });
  }

  // 以下都要先登入；帳戶一律取自會話
  const session = await readSession(request, env);
  if (!session) {
    // geo-share-1：沒登入也能分享，所以這支不回 401，只說還沒登入
    if (pathname === "/api/wallet/share") return jsonResponse({ ok: true, logged_in: false });
    return jsonResponse(AUTH_REQUIRED, 401);
  }
  if (!pointsHub) return hubUnavailable();

  // 4. 看餘額、明細、我的券
  if (pathname === "/api/wallet/me") {
    const view = await pointsHub.getWalletView({ accountId: session.accountId });
    if (!view.ok) return hubError(view, "暫時讀不到錢包資料，請稍後再試。");
    // ref-bind-1：推薦綁定狀態（讀不到不影響錢包其他內容）
    let referral = null;
    if (typeof pointsHub.getReferralPrompt === "function") {
      try {
        let prompt = await pointsHub.getReferralPrompt({ accountId: session.accountId });
        // 在站上其他頁點過推薦連結（Cookie anangeo_ref）：登入錢包時記成邀請，接著就會出現確認畫面
        const cookieRef = readRefCookie(request);
        if (prompt?.ok && prompt.state === "none" && cookieRef) {
          const inv = await pointsHub.recordReferralInvite({
            accountId: session.accountId,
            refCode: cookieRef,
            ipHash: await extractIpHash(request),
          });
          if (inv?.ok && inv.recorded) {
            prompt = await pointsHub.getReferralPrompt({ accountId: session.accountId });
          }
        }
        if (prompt?.ok) referral = referralView(prompt);
      } catch {
        referral = null;
      }
    }
    return jsonResponse({
      ok: true,
      account: view.account,
      balance: view.balance,
      expiring: view.expiring,
      referral,
      items: view.items || [],
      ...(env.SHOP_MODE === "on" && Array.isArray(view.shop) ? { shop: shopView(view.shop) } : {}),
      vouchers: view.vouchers || [],
      ledger: view.ledger || [],
      session_expires_at: session.exp,
      server_now: getNowSec(env),
    });
  }

  // 4.05 geo-share-1：我的推薦碼。看誰的一律看會話，網址帶來的帳號不看
  if (pathname === "/api/wallet/share") {
    const info = await readShareInfo(pointsHub, session.accountId, reqUrl.searchParams.get("stats") === "1");
    if (!info) {
      return jsonResponse(
        { ok: false, logged_in: true, code: "SHARE_UNAVAILABLE", error: "推薦連結暫時讀不到，請過一下再試。" },
        503
      );
    }
    return jsonResponse({ ok: true, logged_in: true, ...info });
  }

  // 4.1 ps-06：明細與我換到的。看誰的一律看會話；翻頁位置由帳本檢查是不是這個人自己的
  if (pathname === "/api/wallet/ledger" || pathname === "/api/wallet/mine") {
    const isLedger = pathname === "/api/wallet/ledger";
    const before = reqUrl.searchParams.get("before") || "";
    const kind = isLedger ? reqUrl.searchParams.get("kind") || "" : "";
    if ((before && !PAGE_CURSOR_RE.test(before)) || !LEDGER_KINDS.includes(kind)) {
      return jsonResponse({ ok: false, code: "INVALID_PAGE", error: "翻頁位置不正確，請重新整理。" }, 400);
    }
    const query = { accountId: session.accountId, before };
    const res = isLedger
      ? await pointsHub.getWalletLedger({ ...query, kind })
      : await pointsHub.getWalletMine(query);
    if (!res.ok) return hubError(res, "暫時讀不到紀錄，請稍後再試。");
    return jsonResponse({
      ok: true,
      rows: rowsOf(res, isLedger ? ledgerRowView : mineRowView),
      next_before: typeof res.next_before === "string" && res.next_before ? res.next_before : null,
    });
  }

  // 4.2 ref-bind-1：記下「點了誰的推薦連結」。只是邀請，要本人按「確認綁定」才綁；綁給誰一律看會話。
  if (pathname === "/api/wallet/referral/invite") {
    const refCode = typeof body.ref_code === "string" ? body.ref_code.trim().toUpperCase().slice(0, 32) : "";
    if (!/^[A-Z0-9_-]{4,32}$/.test(refCode)) {
      return jsonResponse({ ok: false, code: "INVALID_REF_CODE", error: "推薦碼格式不正確。" }, 400);
    }
    const res = await pointsHub.recordReferralInvite({
      accountId: session.accountId,
      refCode,
      ipHash: await extractIpHash(request),
    });
    if (!res.ok) return hubError(res, "這個推薦連結沒辦法使用。");
    return jsonResponse({ ok: true, recorded: Boolean(res.recorded), already_bound: Boolean(res.already_bound) });
  }

  // 4.3 ref-bind-1：使用者在大字確認畫面按了「確認綁定／確認續綁／先不要」
  if (pathname === "/api/wallet/referral/consent") {
    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (!["bind", "renew", "decline"].includes(action)) {
      return jsonResponse({ ok: false, code: "INVALID_CONSENT_ACTION", error: "不支援的操作。" }, 400);
    }
    const res = await pointsHub.submitReferralConsent({
      accountId: session.accountId,
      action,
      screenVersion: typeof body.screen_version === "string" ? body.screen_version.trim().slice(0, 64) : "",
      ipHash: await extractIpHash(request),
    });
    if (!res.ok) return hubError(res, "沒有成功，請重新整理後再試一次。");
    // 按過「確認」或「先不要」就把推薦連結的 Cookie 清掉，不會每次打開錢包又問一次
    return jsonResponse(
      {
        ok: true,
        bound: Boolean(res.bound),
        renewed: Boolean(res.renewed),
        declined: Boolean(res.declined),
        already_bound: Boolean(res.already_bound),
        ...(res.referral ? { binding: bindingView(res.referral) } : {}),
      },
      200,
      { "Set-Cookie": `${REF_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax` }
    );
  }

  // 4.5 兌換體驗券（voucher-hub-1）：只收券號；兌給誰一律看會話
  if (pathname === "/api/wallet/voucher") {
    const code = typeof body.code === "string" ? body.code.trim().slice(0, 40) : "";
    if (!code) {
      return jsonResponse({ ok: false, code: "INVALID_VOUCHER_CODE", error: "請輸入券號（像 VIP-ABCD-2345）。" }, 400);
    }
    const res = await pointsHub.redeemVoucherEntry({ accountId: session.accountId, code });
    if (!res.ok) return hubError(res, "兌換沒有成功，請稍後再試。");
    const step = res.next_step && typeof res.next_step === "object" ? res.next_step : {};
    return jsonResponse({
      ok: true,
      idempotent: Boolean(res.idempotent),
      outcome: res.outcome,
      voucher_type: res.voucher_type,
      type_name: res.type_name,
      points_granted: Number(res.points_granted || 0),
      ...(res.pool ? { pool: res.pool } : {}),
      ...(res.apply_status ? { apply_status: res.apply_status } : {}),
      ...(res.balance ? { balance: { free_points: res.balance.free_points, paid_points: res.balance.paid_points } } : {}),
      next_step: {
        kind: String(step.kind || ""),
        url: typeof step.url === "string" ? step.url : "",
        label: String(step.label || ""),
        message: String(step.message || ""),
      },
    });
  }

  // 5. 換體驗券
  const skuCode = typeof body.sku_code === "string" ? body.sku_code.trim() : "";
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  const res = await pointsHub.redeemWalletVoucher({
    accountId: session.accountId,
    skuCode,
    idempotencyKey,
  });
  if (!res.ok) {
    return jsonResponse(
      {
        ok: false,
        code: res.error || "REDEEM_FAILED",
        error: res.message || "換券沒有成功，點數沒有被扣。",
        ...(res.points_spent ? { points_spent: res.points_spent } : {}),
        ...(res.balance ? { balance: res.balance } : {}),
      },
      res.status || 502
    );
  }
  return jsonResponse({
    ok: true,
    idempotent: Boolean(res.idempotent),
    sku_code: res.sku_code,
    points_spent: res.points_spent,
    balance: res.balance,
    voucher: res.voucher,
  });
}
