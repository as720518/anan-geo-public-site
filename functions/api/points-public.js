/**
 * Cloudflare Worker / Pages Function: /api/points/*
 * 阿男 GEO 公開站前台點數與推薦歸因 API（含 Email OTP 身分認證與防誤扣退點）：
 * - POST /api/points/ref                僅驗證並暫存 ?ref= 推薦碼格式（絕不對未驗證信箱呼叫 bindTrustedEmail）
 * - POST /api/points/otp/request        寄送 6 碼信箱驗證碼（若帶 ?ref= 則暫存於 OTP token，待驗證通過後才正式歸因）
 * - POST /api/points/otp/verify         核銷 6 碼驗證碼，正式綁定帳戶與單層推薦人，並簽發短期 HMAC Session Token
 * - GET  /api/points/balance            必須帶有效 OTP Session Token 方可查詢本人靈感點餘額（不回傳 ref_code）
 * - POST /api/points/redeem-pk          必須通過 OTP Session 或即時 OTP 驗證方可扣 20 點執行對手進階比對；
 *                                       若我方或任一對手網站抓不到（網路異常／非 2xx），立即呼叫 refund-redeem 原池退點！
 */

import { runGeoBasicCheck, validatePublicUrl } from "./check.js";
import { validateEmail } from "./lead.js";
import { createPointsHubClientFromEnv, hmacSha256Hex, sha256Hex } from "../lib/points-hub-client.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Points-Session",
  "Access-Control-Max-Age": "86400",
};

const MAX_BODY_BYTES = 16 * 1024;
const MAX_PK_COMPETITORS = 3;
const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;
const SESSION_COOKIE_NAME = "anangeo_points_session";
const SESSION_TTL_SECONDS = 1800; // 30 分鐘短期會話

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function getNowSec(env) {
  return Number.isInteger(env?.TEST_NOW_SEC) ? env.TEST_NOW_SEC : Math.floor(Date.now() / 1000);
}

function getSessionSecret(env) {
  const s = typeof env?.POINTS_HUB_SHARED_SECRET === "string" ? env.POINTS_HUB_SHARED_SECRET.trim() : "";
  return s ? `geo_points_session_v1:${s}` : "";
}

function base64UrlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(b64url) {
  const clean = String(b64url || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const binary = atob(`${clean}${pad}`);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

async function createPointsSessionToken({ accountId, emailNorm, env }) {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const nowSec = getNowSec(env);
  const exp = nowSec + SESSION_TTL_SECONDS;
  const payloadStr = base64UrlEncode(
    JSON.stringify({
      v: 1,
      aid: accountId,
      em: emailNorm,
      iat: nowSec,
      exp,
    })
  );
  const sig = await hmacSha256Hex(payloadStr, secret);
  return { token: `${payloadStr}.${sig}`, expiresAt: exp };
}

async function verifyPointsSessionToken(rawToken, env) {
  const secret = getSessionSecret(env);
  if (!secret || typeof rawToken !== "string") return null;
  const trimmed = rawToken.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0 || dot !== trimmed.lastIndexOf(".")) return null;
  const payloadStr = trimmed.slice(0, dot);
  const providedSig = trimmed.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/i.test(providedSig)) return null;

  const expectedSig = await hmacSha256Hex(payloadStr, secret);
  if (!timingSafeEqualStr(expectedSig, providedSig.toLowerCase())) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payloadStr));
    if (!parsed || parsed.v !== 1 || typeof parsed.aid !== "string" || typeof parsed.em !== "string") {
      return null;
    }
    const nowSec = getNowSec(env);
    if (!Number.isInteger(parsed.exp) || nowSec > parsed.exp) {
      return null;
    }
    return {
      accountId: parsed.aid,
      emailNorm: parsed.em.toLowerCase(),
      exp: parsed.exp,
    };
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
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return "";
}

function extractSessionToken(request, body = null) {
  const fromHeader = (request.headers.get("x-points-session") || "").trim();
  if (fromHeader) return fromHeader;
  const auth = (request.headers.get("authorization") || "").trim();
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  if (body && typeof body.session_token === "string" && body.session_token.trim()) {
    return body.session_token.trim();
  }
  return readCookie(request.headers.get("cookie"), SESSION_COOKIE_NAME);
}

function normalizeEmailForCompare(rawEmail) {
  const check = validateEmail(rawEmail);
  if (!check.ok) return "";
  const [local, domain] = check.email.split("@");
  if (domain === "gmail.com" || domain === "googlemail.com") {
    const cleanLocal = local.split("+")[0].replace(/\./g, "");
    return `${cleanLocal}@gmail.com`;
  }
  return check.email;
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
  if (!rawText.trim()) {
    return { ok: false, status: 400, code: "EMPTY_BODY", error: "請求內容不可為空。" };
  }
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, code: "INVALID_JSON", error: "請送出正確的 JSON 物件。" };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", error: "JSON 格式不正確。" };
  }
}

export function normalizeRefCode(raw) {
  if (typeof raw !== "string") return "";
  const clean = raw.trim().toUpperCase();
  return REF_CODE_RE.test(clean) ? clean : "";
}

async function extractIpHash(request) {
  const ip =
    (request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0] ||
      "").trim();
  if (!ip) return "";
  return sha256Hex(`geo-web-ip:${ip}`);
}

/**
 * 檢查我方與所有對手檢測報告是否確實連線成功；
 * 只要任一網站抓不到（網路逾時／連線拒收／首頁回傳非 2xx），一律視為比對失敗並觸發原池退點。
 */
function findUnreachableReport(targetReport, competitorReports) {
  const entries = [
    { label: "我方網站", report: targetReport },
    ...competitorReports.map((report, idx) => ({ label: `對手網站 #${idx + 1}`, report })),
  ];
  for (const { label, report } of entries) {
    if (!report || report.ok === false) {
      return { label, url: report?.target_url || "", reason: "report_invalid" };
    }
    const home = report.checks?.homepage;
    if (!home) {
      return { label, url: report.target_url || "", reason: "homepage_check_missing" };
    }
    if (home.http_status === null || home.http_status === undefined) {
      return { label, url: report.target_url || "", reason: home.summary || "homepage_unreachable" };
    }
    if (typeof home.http_status === "number" && (home.http_status < 200 || home.http_status >= 300)) {
      return { label, url: report.target_url || "", reason: `homepage_http_${home.http_status}` };
    }
    if (typeof home.summary === "string" && home.summary.startsWith("無法讀取")) {
      return { label, url: report.target_url || "", reason: home.summary };
    }
  }
  return null;
}

function buildAdvancedPkComparison(targetReport, competitorReports) {
  const compSummaries = competitorReports.map((comp) => {
    const targetRobots = comp.checks?.robots?.score ?? 0;
    const targetLlms = comp.checks?.llms?.score ?? 0;
    const targetHome = comp.checks?.homepage?.score ?? 0;
    const myRobots = targetReport.checks?.robots?.score ?? 0;
    const myLlms = targetReport.checks?.llms?.score ?? 0;
    const myHome = targetReport.checks?.homepage?.score ?? 0;

    const gaps = [];
    if (myRobots < targetRobots) {
      gaps.push(`網站爬蟲放行落後 ${targetRobots - myRobots} 分（我方 ${myRobots} vs 對手 ${targetRobots}），建議優先補齊 robots.txt 放行規則。`);
    }
    if (myLlms < targetLlms) {
      gaps.push(`重點導覽索引落後 ${targetLlms - myLlms} 分（我方 ${myLlms} vs 對手 ${targetLlms}），建議補上 /llms.txt 公開服務與價目摘要。`);
    }
    if (myHome < targetHome) {
      gaps.push(`首頁結構清楚度落後 ${targetHome - myHome} 分（我方 ${myHome} vs 對手 ${targetHome}），建議補強標題、描述與結構化資料。`);
    }
    if (gaps.length === 0) {
      gaps.push("我方在三大基礎結構指標均不落後這位對手，建議進一步檢查實際問答曝光與口碑內容。");
    }

    return {
      target_url: comp.target_url,
      score: comp.score,
      grade_light: comp.grade_light,
      diff: targetReport.score - comp.score,
      dimensions: {
        robots: { mine: myRobots, competitor: targetRobots, diff: myRobots - targetRobots },
        llms: { mine: myLlms, competitor: targetLlms, diff: myLlms - targetLlms },
        homepage: { mine: myHome, competitor: targetHome, diff: myHome - targetHome },
      },
      priority_gaps: gaps,
    };
  });

  const bestCompetitor = compSummaries.reduce(
    (best, cur) => (!best || cur.score > best.score ? cur : best),
    null
  );

  return {
    my_url: targetReport.target_url,
    my_score: targetReport.score,
    my_light: targetReport.grade_light,
    competitor_count: compSummaries.length,
    best_competitor_url: bestCompetitor?.target_url || null,
    best_competitor_score: bestCompetitor?.score ?? null,
    overall_diff_vs_best: bestCompetitor ? targetReport.score - bestCompetitor.score : 0,
    competitors: compSummaries,
  };
}

export async function onRequest(context) {
  const { request, env = {} } = context || {};
  const fetchFn = typeof context?.fetch === "function" ? context.fetch : globalThis.fetch;
  const checkFn = typeof context?.runCheck === "function" ? context.runCheck : runGeoBasicCheck;
  const pointsHub =
    context?.pointsHub !== undefined
      ? context.pointsHub
      : createPointsHubClientFromEnv(env, { fetcher: fetchFn });

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const reqUrl = new URL(request.url);
  const pathname = reqUrl.pathname.replace(/\/+$/, "");

  // 1. POST /api/points/ref（僅驗證並暫存 ?ref= 格式；嚴禁匿名呼叫 bindTrustedEmail）
  if (pathname === "/api/points/ref") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }
    const refCode = normalizeRefCode(parsed.data.ref_code ?? parsed.data.ref);
    if (!refCode) {
      return jsonResponse({ ok: false, code: "INVALID_REF_CODE", error: "推薦碼格式不正確。" }, 400);
    }
    return jsonResponse(
      {
        ok: true,
        ref_code: refCode,
        pending: true,
        bound_to_hub: false,
        referral_bound: false,
        message: "已暫存推薦來源，將於完成信箱驗證或真實成交時正式歸因。",
      },
      200,
      {
        "Set-Cookie": `anangeo_ref=${encodeURIComponent(refCode)}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax`,
      }
    );
  }

  // 2. POST /api/points/otp/request（發送 6 碼信箱驗證碼；可帶暫存的 ?ref= 推薦碼待驗證通過後歸因）
  if (pathname === "/api/points/otp/request") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
    }
    if (!pointsHub) {
      return jsonResponse(
        {
          ok: false,
          code: "POINTS_HUB_NOT_CONFIGURED",
          error: "共通點數服務尚未連線，請稍後再試或直接加 LINE @954pwtpz。",
        },
        503
      );
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }
    const emailCheck = validateEmail(parsed.data.email);
    if (!emailCheck.ok) {
      return jsonResponse({ ok: false, code: emailCheck.code, error: emailCheck.error }, 400);
    }
    const refCode = normalizeRefCode(parsed.data.ref_code ?? parsed.data.ref);
    const ipHash = await extractIpHash(request);
    const otpRes = await pointsHub.requestEmailOtp({
      email: emailCheck.email,
      targetChannel: "geo_web",
      refCode,
      ipHash,
    });
    if (!otpRes.ok) {
      return jsonResponse(
        { ok: false, code: otpRes.error || "OTP_REQUEST_FAILED", error: otpRes.message || "寄送驗證碼失敗。" },
        otpRes.status || 502
      );
    }
    return jsonResponse({
      ok: true,
      email_norm: otpRes.email_norm,
      expires_at: otpRes.expires_at,
      message: "已將 6 位數信箱驗證碼寄到你的信箱（10 分鐘內有效），輸入驗證後即可查詢餘額與兌換比對。",
    });
  }

  // 3. POST /api/points/otp/verify（核銷 6 碼 OTP，正式完成歸因並核發短期 HMAC Session Token）
  if (pathname === "/api/points/otp/verify") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
    }
    if (!pointsHub) {
      return jsonResponse(
        {
          ok: false,
          code: "POINTS_HUB_NOT_CONFIGURED",
          error: "共通點數服務尚未連線，請稍後再試。",
        },
        503
      );
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }
    const emailCheck = validateEmail(parsed.data.email);
    if (!emailCheck.ok) {
      return jsonResponse({ ok: false, code: emailCheck.code, error: emailCheck.error }, 400);
    }
    const otpCode = String(parsed.data.otp_code ?? "").trim();
    if (!/^\d{6}$/.test(otpCode)) {
      return jsonResponse({ ok: false, code: "INVALID_OTP_FORMAT", error: "請輸入 6 位數字驗證碼。" }, 400);
    }

    const verRes = await pointsHub.verifyEmailOtp({
      email: emailCheck.email,
      otpCode,
      targetChannel: "geo_web",
    });
    if (!verRes.ok || !verRes.account?.id) {
      return jsonResponse(
        { ok: false, code: verRes.error || "OTP_VERIFY_FAILED", error: verRes.message || "驗證碼不正確或已過期。" },
        verRes.status || 400
      );
    }

    const session = await createPointsSessionToken({
      accountId: verRes.account.id,
      emailNorm: verRes.account.email_norm,
      env,
    });
    if (!session) {
      return jsonResponse(
        { ok: false, code: "SESSION_SIGNING_UNAVAILABLE", error: "會話簽章密鑰尚未設定。" },
        503
      );
    }

    const freePts = Number(verRes.account.free_points ?? 0);
    const paidPts = Number(verRes.account.paid_points ?? 0);
    const totalPts = freePts + paidPts;
    const isSecure = reqUrl.protocol === "https:";
    const setCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(session.token)}; Path=/api/points; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${isSecure ? "; Secure" : ""}`;

    return jsonResponse(
      {
        ok: true,
        verified: true,
        session_token: session.token,
        expires_at: session.expiresAt,
        free_points: freePts,
        paid_points: paidPts,
        total_points: totalPts,
        can_redeem_pk: totalPts >= 20,
        pk_cost: 20,
        rewards: verRes.rewards || {},
        message:
          totalPts >= 20
            ? `信箱驗證完成！目前共有 ${totalPts} 點靈感點，可直接兌換 20 點對手進階比對。`
            : `信箱驗證完成！目前共有 ${totalPts} 點靈感點，還差 ${Math.max(0, 20 - totalPts)} 點即可兌換對手進階比對。`,
      },
      200,
      { "Set-Cookie": setCookie }
    );
  }

  // 4. GET /api/points/balance（強制驗證 OTP Session Token，且不回傳 ref_code）
  if (pathname === "/api/points/balance") {
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
    }
    const rawToken = extractSessionToken(request);
    const session = await verifyPointsSessionToken(rawToken, env);
    if (!session) {
      return jsonResponse(
        {
          ok: false,
          code: "AUTH_REQUIRED",
          error: "為保障你的點數安全，請先完成 6 碼信箱驗證碼認證後再查詢靈感點餘額。",
        },
        401
      );
    }

    const emailParam = (reqUrl.searchParams.get("email") || "").trim();
    if (emailParam) {
      const normParam = normalizeEmailForCompare(emailParam);
      if (!normParam) {
        return jsonResponse({ ok: false, code: "INVALID_EMAIL", error: "Email 格式不正確。" }, 400);
      }
      if (normParam !== session.emailNorm) {
        return jsonResponse(
          { ok: false, code: "EMAIL_MISMATCH", error: "查詢信箱與目前驗證通過的信箱不一致。" },
          403
        );
      }
    }

    if (!pointsHub) {
      return jsonResponse(
        {
          ok: false,
          code: "POINTS_HUB_NOT_CONFIGURED",
          error: "共通點數服務尚未連線，請稍後再試或直接加 LINE @954pwtpz。",
        },
        503
      );
    }

    const summary = await pointsHub.getAccountSummary({ accountId: session.accountId });
    if (!summary.ok) {
      return jsonResponse(
        { ok: false, code: summary.error, error: summary.message || "查詢點數餘額失敗。" },
        summary.status || 502
      );
    }
    const acct = summary.account || {};
    const freePts = Number(acct.free_points ?? 0);
    const paidPts = Number(acct.paid_points ?? 0);
    const totalPts = freePts + paidPts;
    return jsonResponse({
      ok: true,
      bound: true,
      free_points: freePts,
      paid_points: paidPts,
      total_points: totalPts,
      can_redeem_pk: totalPts >= 20,
      pk_cost: 20,
      message:
        totalPts >= 20
          ? `目前共有 ${totalPts} 點靈感點（任務回饋點 ${freePts} 點），可直接兌換 20 點對手進階比對。`
          : `目前共有 ${totalPts} 點靈感點，還差 ${Math.max(0, 20 - totalPts)} 點即可兌換對手進階比對。`,
    });
  }

  // 5. POST /api/points/redeem-pk（必須先通過 OTP Session 或即時 OTP 驗證；網站抓不到自動原池退點）
  if (pathname === "/api/points/redeem-pk") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
    }
    if (!pointsHub) {
      return jsonResponse(
        {
          ok: false,
          code: "POINTS_HUB_NOT_CONFIGURED",
          error: "共通點數服務尚未連線，暫時無法使用點數兌換對手比對。",
        },
        503
      );
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }
    const body = parsed.data;

    // 驗證身分：短期 HMAC Session Token 或即時 6 碼 OTP（嚴禁只憑 Email 放行）
    const rawToken = extractSessionToken(request, body);
    let session = rawToken ? await verifyPointsSessionToken(rawToken, env) : null;

    if (!session) {
      const otpCode = typeof body.otp_code === "string" ? body.otp_code.trim() : "";
      if (otpCode) {
        const emailCheck = validateEmail(body.email);
        if (!emailCheck.ok) {
          return jsonResponse({ ok: false, code: emailCheck.code, error: emailCheck.error }, 400);
        }
        const verRes = await pointsHub.verifyEmailOtp({
          email: emailCheck.email,
          otpCode,
          targetChannel: "geo_web",
        });
        if (!verRes.ok || !verRes.account?.id) {
          return jsonResponse(
            { ok: false, code: verRes.error || "OTP_VERIFY_FAILED", error: verRes.message || "驗證碼不正確或已過期。" },
            verRes.status || 401
          );
        }
        session = {
          accountId: verRes.account.id,
          emailNorm: verRes.account.email_norm,
        };
      } else {
        return jsonResponse(
          {
            ok: false,
            code: "AUTH_REQUIRED",
            error: "為保障你的點數安全，請先寄送並輸入 6 位數信箱驗證碼完成認證，再兌換對手進階比對。",
          },
          401
        );
      }
    } else if (typeof body.email === "string" && body.email.trim()) {
      const normBody = normalizeEmailForCompare(body.email);
      if (!normBody) {
        return jsonResponse({ ok: false, code: "INVALID_EMAIL", error: "Email 格式不正確。" }, 400);
      }
      if (normBody !== session.emailNorm) {
        return jsonResponse(
          { ok: false, code: "EMAIL_MISMATCH", error: "送出信箱與目前驗證通過的信箱不一致。" },
          403
        );
      }
    }

    const targetCheck = validatePublicUrl(body.target_url);
    if (!targetCheck.ok) {
      return jsonResponse({ ok: false, code: targetCheck.code, error: `我方網址驗證失敗：${targetCheck.error}` }, 400);
    }

    const rawCompetitors = [];
    if (Array.isArray(body.competitor_urls)) {
      for (const item of body.competitor_urls) {
        if (typeof item === "string" && item.trim()) rawCompetitors.push(item.trim());
      }
    }
    if (typeof body.competitor_url === "string" && body.competitor_url.trim()) {
      rawCompetitors.push(body.competitor_url.trim());
    }

    const uniqueCompUrls = [];
    const seen = new Set([targetCheck.url.href]);
    for (const rawComp of rawCompetitors) {
      if (uniqueCompUrls.length >= MAX_PK_COMPETITORS) break;
      const compCheck = validatePublicUrl(rawComp);
      if (!compCheck.ok) {
        return jsonResponse(
          { ok: false, code: compCheck.code, error: `對手網址無效（${rawComp}）：${compCheck.error}` },
          400
        );
      }
      if (!seen.has(compCheck.url.href)) {
        seen.add(compCheck.url.href);
        uniqueCompUrls.push(compCheck.url);
      }
    }

    if (uniqueCompUrls.length === 0) {
      return jsonResponse(
        { ok: false, code: "COMPETITOR_REQUIRED", error: "請至少填寫 1 個同行對手網站網址（最多 3 個）。" },
        400
      );
    }

    const accountId = session.accountId;
    const refCode = normalizeRefCode(body.ref_code);
    if (refCode) {
      const ipHash = await extractIpHash(request);
      await pointsHub
        .bindReferral({
          refereeAccountId: accountId,
          refCode,
          attributionChannel: "geo_web",
          signupIpHash: ipHash,
        })
        .catch(() => {});
    }

    const nonce = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const externalRefId = `${targetCheck.url.hostname}:vs:${uniqueCompUrls.map((u) => u.hostname).join(",")}`.slice(0, 120);
    const redeemRes = await pointsHub.redeemPoints({
      accountId,
      skuCode: "geo_competitor_pk",
      externalRefType: "geo_web",
      externalRefId,
      idempotencyKey: `redeem:geo_pk:${accountId}:${nonce}`,
      note: `GEO 同行對手進階比對（${targetCheck.url.hostname}）`,
      meta: {
        target_url: targetCheck.url.href,
        competitor_urls: uniqueCompUrls.map((u) => u.href),
      },
    });
    if (!redeemRes.ok) {
      return jsonResponse(
        {
          ok: false,
          code: redeemRes.error || "REDEEM_FAILED",
          error: redeemRes.message || "靈感點餘額不足或扣點失敗。",
        },
        redeemRes.status || 409
      );
    }

    const refundWithReason = async (reason) => {
      if (!redeemRes.ledger?.id) return false;
      const rf = await pointsHub.refundRedeem({
        originalLedgerId: redeemRes.ledger.id,
        reason: `geo_pk_check_failed:${String(reason || "unknown").slice(0, 80)}`,
        idempotencyKey: `refund:geo_pk:${redeemRes.ledger.id}`,
      });
      return Boolean(rf.ok);
    };

    // 執行進階多對手結構比對；若我方或任一對手抓不到／非 2xx，立即原池退點！
    try {
      const allReports = await Promise.all([
        checkFn(targetCheck.url, fetchFn),
        ...uniqueCompUrls.map((u) => checkFn(u, fetchFn)),
      ]);
      const targetReport = allReports[0];
      const competitorReports = allReports.slice(1);
      const unreachable = findUnreachableReport(targetReport, competitorReports);
      if (unreachable) {
        const refunded = await refundWithReason(`${unreachable.label}:${unreachable.reason}`);
        return jsonResponse(
          {
            ok: false,
            code: "SITE_UNREACHABLE",
            refunded,
            failed_url: unreachable.url || null,
            error: refunded
              ? `${unreachable.label}（${unreachable.url || "目標網址"}）目前無法正常連線讀取，已自動將 20 點原池退回你的帳戶。`
              : `${unreachable.label}（${unreachable.url || "目標網址"}）目前無法正常連線讀取，請稍後再試或聯絡 @954pwtpz。`,
          },
          502
        );
      }

      const comparison = buildAdvancedPkComparison(targetReport, competitorReports);

      return jsonResponse({
        ok: true,
        sku_code: "geo_competitor_pk",
        points_spent: 20,
        ledger: redeemRes.ledger,
        balance: redeemRes.balance,
        target: targetReport,
        competitors: competitorReports,
        comparison,
        message: "已扣 20 點靈感點完成同行對手進階比對！",
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : "check_failed";
      const refunded = await refundWithReason(reason);
      return jsonResponse(
        {
          ok: false,
          code: "CHECK_FAILED",
          refunded,
          error: refunded
            ? "目標或對手網站暫時無法連線讀取，已自動將 20 點原池退回你的帳戶。"
            : "目標或對手網站暫時無法連線讀取，請稍後再試或聯絡 @954pwtpz。",
        },
        502
      );
    }
  }

  return jsonResponse({ ok: false, code: "NOT_FOUND", error: "找不到對應的點數公開 API 路徑。" }, 404);
}
