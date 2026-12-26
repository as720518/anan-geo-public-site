/**
 * Cloudflare Workers / Pages Function: /api/admin/*
 * 阿男 GEO 實戰工坊 — 純雲端手機後台 API（零外部依賴、純 Web Standard API）
 *
 * 端點：
 * - GET  /api/admin/session            檢查登入狀態與角色（永遠回 200，確保未登入 0 console error）
 * - POST /api/admin/login              支援站長密碼（GEO_ADMIN_PASSWORD → role:"admin"）與可選合夥人口令（PARTNER_ACCESS_CODE → role:"partner"）
 * - POST /api/admin/logout             清除登入 Cookie
 * - GET  /api/admin/me                 回傳目前登入角色（admin / partner）、合夥人署名與可用限額
 * - GET  /api/admin/overview-summary   受登入保護之結構化戰績摘要（讀取 data/case-cccnan.json＋D1 真實統計；合夥人僅回公開基準）
 * - GET  /api/admin/overview           站長專用：讀取雲端 D1 名單列表、最新健檢紀錄、1,298 筆公開實測統計（合夥人呼叫回 403）
 * - POST /api/admin/audit              站長專用：雲端健檢並存入 D1 audits 表（合夥人呼叫回 403）
 * - GET  /api/admin/audit-report       站長專用：讀取已儲存的單頁 HTML 簡報（合夥人呼叫回 403）
 * - POST /api/admin/search-competitors 依關鍵字搜尋同業官網（合夥人模式受每小時／每日防濫用上限保護）
 */

import { runGeoBasicCheck, validatePublicUrl } from "./check.js";
import { GEO_HUB_SOURCE_LABELS, handleAdminPay } from "../lib/geo-pay.js";
import { buildBossReportHtml, buildBossReportFilename } from "../../admin/boss-report.js";
import {
  DEFAULT_PARTNER_RATE_BPS,
  VIP_VOUCHER_TYPES,
  buildVipGreetingMessage,
  createPointsHubClientFromEnv,
} from "../lib/points-hub-client.js";

const COOKIE_NAME = "anangeo_admin_session";
const SESSION_TTL_SECONDS = 14 * 24 * 60 * 60; // 14 天，方便手機 PWA 隨開即用
const MAX_BODY_BYTES = 32 * 1024;
const MAX_COMPETITORS = 4;
const SEARCH_TIMEOUT_MS = 8000;
const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 15;
const DEFAULT_PARTNER_SEARCH_HOURLY_LIMIT = 30;
const DEFAULT_PARTNER_SEARCH_DAILY_LIMIT = 120;
const PARTNER_ALLOWED_ENDPOINTS = new Set([
  "/api/admin/me",
  "/api/admin/search-competitors",
  "/api/admin/overview-summary",
]);

const partnerRateMemory = new Map();

const EXCLUDED_COMPETITOR_DOMAINS = new Set([
  // 社群平台
  "facebook.com",
  "fb.com",
  "instagram.com",
  "threads.net",
  "youtube.com",
  "youtu.be",
  "tiktok.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "line.me",
  // 論壇、百科、部落格
  "wikipedia.org",
  "ptt.cc",
  "dcard.tw",
  "mobile01.com",
  "pixnet.net",
  "medium.com",
  "vocus.cc",
  "yahoo.com",
  // 求職、搜尋引擎與黃頁目錄
  "104.com.tw",
  "1111.com.tw",
  "518.com.tw",
  "yes123.com.tw",
  "google.com",
  "bing.com",
  "duckduckgo.com",
  "yelp.com",
  "tripadvisor.com",
  "iyp.com.tw",
]);

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  "com.tw",
  "org.tw",
  "net.tw",
  "edu.tw",
  "gov.tw",
  "idv.tw",
  "game.tw",
  "ebiz.tw",
  "club.tw",
  "mil.tw",
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "co.jp",
  "ne.jp",
  "or.jp",
  "ac.jp",
  "go.jp",
  "com.hk",
  "org.hk",
  "edu.hk",
  "gov.hk",
  "com.cn",
  "net.cn",
  "org.cn",
  "com.sg",
  "com.au",
  "co.kr",
  "com.my",
]);

const LINE_ID = "@954pwtpz";
const LINE_URL = "https://line.me/R/ti/p/@954pwtpz";

const LIGHT_LABELS = {
  green: "綠燈",
  yellow: "黃燈",
  red: "紅燈",
};

const FALLBACK_BASELINE = {
  version: "2026.11.25-public-v2",
  brand_name: "阿男音樂｜張簡俊男",
  domain: "www.cccnan.art",
  window: "2026-09-23 ～ 2026-11-24（2026-11-25 案例包）",
  total_samples: 1298,
  test_days: 35,
  content_assets: 63,
  publish_records: 313,
  site_pages_audited: 37,
  site_pages_current: 44,
  audit_score_before: 41,
  audit_score_after: 89,
  before_natural_mention: "0 / 22（0.0%）",
  after_natural_mention: "11/18–24：ChatGPT 50%｜Perplexity 50% 露出",
  before_line_accuracy: "0 / 10（0.0%）",
  after_line_accuracy: "ChatGPT 7/7・Perplexity 7/7（100%）",
  source: "fallback",
  engines: [
    { id: "chatgpt", label: "ChatGPT", badge: "11/18–24 基準 7/14（50.0%）", after_metric: "7 / 14（50.0%）｜LINE 7/7" },
    { id: "perplexity", label: "Perplexity", badge: "情境 14/27（51.9%）｜50% 露出", after_metric: "情境 51.9%｜LINE 7/7" },
    { id: "gemini", label: "Gemini", badge: "11/18–24 基準 0/14｜LINE 3/7", after_metric: "四價對齊｜LINE 3/7" },
  ],
};

const CREATE_LEADS_SQL = `
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  target_url TEXT NOT NULL,
  competitor_url TEXT,
  score INTEGER,
  competitor_score INTEGER,
  grade_light TEXT,
  summary_json TEXT,
  created_at TEXT NOT NULL
)
`.trim();

const CREATE_AUDITS_SQL = `
CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_name TEXT,
  target_url TEXT NOT NULL,
  target_score INTEGER NOT NULL,
  target_light TEXT NOT NULL,
  competitors_json TEXT,
  report_json TEXT,
  report_html TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
)
`.trim();

const CREATE_PARTNER_RATE_LIMITS_SQL = `
CREATE TABLE IF NOT EXISTS partner_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
)
`.trim();

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clampText(val, maxLen) {
  if (typeof val !== "string") return "";
  const cleaned = val.replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function toBase64Url(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    return null;
  }
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function constantTimeBytesEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function constantTimePasswordMatch(inputPassword, expectedPassword) {
  if (typeof inputPassword !== "string" || typeof expectedPassword !== "string") {
    return false;
  }
  if (!inputPassword || !expectedPassword) return false;
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(`anangeo-pw-v1:${inputPassword}`)),
    crypto.subtle.digest("SHA-256", encoder.encode(`anangeo-pw-v1:${expectedPassword}`)),
  ]);
  return constantTimeBytesEqual(new Uint8Array(hashA), new Uint8Array(hashB));
}

function getAdminPassword(env) {
  return typeof env?.GEO_ADMIN_PASSWORD === "string" ? env.GEO_ADMIN_PASSWORD.trim() : "";
}

function getPartnerAccessCode(env) {
  return typeof env?.PARTNER_ACCESS_CODE === "string" ? env.PARTNER_ACCESS_CODE.trim() : "";
}

function parsePositiveLimit(rawVal, fallback) {
  const num = Number(rawVal);
  if (Number.isFinite(num) && num >= 1) {
    return Math.floor(num);
  }
  return fallback;
}

function getPartnerSearchLimits(env) {
  const hourly = parsePositiveLimit(env?.PARTNER_SEARCH_HOURLY_LIMIT, DEFAULT_PARTNER_SEARCH_HOURLY_LIMIT);
  const daily = Math.max(
    hourly,
    parsePositiveLimit(env?.PARTNER_SEARCH_DAILY_LIMIT, DEFAULT_PARTNER_SEARCH_DAILY_LIMIT)
  );
  return { hourly, daily };
}

function getSessionSecretMaterial(env) {
  const custom = typeof env?.GEO_ADMIN_SESSION_SECRET === "string" ? env.GEO_ADMIN_SESSION_SECRET.trim() : "";
  const base = custom || getAdminPassword(env) || getPartnerAccessCode(env);
  if (!base) return "";
  return `anangeo-admin-session-v1:${base}`;
}

async function importHmacKey(secretMaterial) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secretMaterial),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function signSessionToken(
  env,
  { role = "admin", partnerName = "" } = {},
  nowSec = Math.floor(Date.now() / 1000)
) {
  const secretMaterial = getSessionSecretMaterial(env);
  if (!secretMaterial) return null;
  const normalizedRole = role === "partner" ? "partner" : "admin";
  const payload =
    normalizedRole === "partner"
      ? {
          v: 1,
          sub: "partner",
          role: "partner",
          partner_name: clampText(partnerName, 40),
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS,
        }
      : {
          v: 1,
          sub: "admin",
          role: "admin",
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SECONDS,
        };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secretMaterial);
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of String(cookieHeader).split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = v;
  }
  return map;
}

export async function verifySessionRequest(request, env, nowSec = Math.floor(Date.now() / 1000)) {
  const secretMaterial = getSessionSecretMaterial(env);
  if (!secretMaterial) {
    return { ok: false, reason: "not_configured" };
  }
  const cookies = parseCookies(request.headers.get("cookie"));
  let token = cookies[COOKIE_NAME];
  if (!token) {
    const authHeader = request.headers.get("authorization") || "";
    const m = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(authHeader.trim());
    if (m) token = m[1];
  }
  if (!token || typeof token !== "string") {
    return { ok: false, reason: "missing_cookie" };
  }
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx !== token.lastIndexOf(".")) {
    return { ok: false, reason: "malformed" };
  }
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const providedSig = fromBase64Url(sigB64);
  if (!providedSig) {
    return { ok: false, reason: "invalid_sig" };
  }

  const key = await importHmacKey(secretMaterial);
  const expectedSigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  const expectedSig = new Uint8Array(expectedSigBuf);
  if (!constantTimeBytesEqual(providedSig, expectedSig)) {
    return { ok: false, reason: "signature_mismatch" };
  }

  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) {
    return { ok: false, reason: "bad_payload" };
  }
  try {
    const payload = JSON.parse(decoder.decode(payloadBytes));
    if (payload?.v !== 1) {
      return { ok: false, reason: "bad_claims" };
    }
    if (!Number.isFinite(payload.exp) || payload.exp <= nowSec) {
      return { ok: false, reason: "expired" };
    }

    // 向下相容舊版站長 Session（無 role 欄位時 sub === "admin" 視為 admin）
    if (payload.sub === "admin" && (payload.role === undefined || payload.role === "admin")) {
      if (!getAdminPassword(env)) {
        return { ok: false, reason: "admin_not_configured" };
      }
      return { ok: true, payload, role: "admin", partner_name: "" };
    }

    if (payload.sub === "partner" && payload.role === "partner") {
      // 若管理員已移除 PARTNER_ACCESS_CODE，既有合夥人 Cookie 應立即失效
      if (!getPartnerAccessCode(env)) {
        return { ok: false, reason: "partner_revoked" };
      }
      return {
        ok: true,
        payload,
        role: "partner",
        partner_name: clampText(typeof payload.partner_name === "string" ? payload.partner_name : "", 40),
      };
    }

    return { ok: false, reason: "bad_claims" };
  } catch {
    return { ok: false, reason: "bad_json" };
  }
}

export async function isAdminAuthorized(request, env, nowSec = Math.floor(Date.now() / 1000)) {
  const auth = await verifySessionRequest(request, env, nowSec);
  return Boolean(auth.ok && auth.role === "admin");
}

export async function requireAdminSession(request, env, nowSec = Math.floor(Date.now() / 1000)) {
  const auth = await verifySessionRequest(request, env, nowSec);
  if (!auth.ok) {
    return {
      ok: false,
      auth,
      response: jsonResponse(
        {
          ok: false,
          code: "UNAUTHORIZED",
          error: "請先輸入管理密碼或合夥人口令登入。",
          password_configured: Boolean(getAdminPassword(env)),
          partner_enabled: Boolean(getPartnerAccessCode(env)),
        },
        401
      ),
    };
  }
  return { ok: true, auth, response: null };
}

function getPartnerRateBuckets(nowMs) {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const d = new Date(safeNow);
  const iso = d.toISOString();
  const hourKey = `partner-search:hr:${iso.slice(0, 13)}`;
  const dayKey = `partner-search:day:${iso.slice(0, 10)}`;
  const nextHourMs = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCHours() + 1,
    0,
    0,
    0
  );
  const nextDayMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return {
    iso,
    hourKey,
    dayKey,
    retryHourSec: Math.max(1, Math.ceil((nextHourMs - safeNow) / 1000)),
    retryDaySec: Math.max(1, Math.ceil((nextDayMs - safeNow) / 1000)),
  };
}

function prunePartnerRateMemory(keepHourKey, keepDayKey) {
  if (partnerRateMemory.size <= 120) return;
  for (const k of partnerRateMemory.keys()) {
    if (k !== keepHourKey && k !== keepDayKey) {
      partnerRateMemory.delete(k);
    }
  }
}

async function readPartnerRateCounts(env, hourKey, dayKey) {
  if (env?.DB && typeof env.DB.prepare === "function") {
    try {
      await env.DB.prepare(CREATE_PARTNER_RATE_LIMITS_SQL).run();
      const [hRow, dRow] = await Promise.all([
        env.DB.prepare("SELECT count FROM partner_rate_limits WHERE bucket_key = ?").bind(hourKey).first(),
        env.DB.prepare("SELECT count FROM partner_rate_limits WHERE bucket_key = ?").bind(dayKey).first(),
      ]);
      return {
        hourCount: Number(hRow?.count || 0),
        dayCount: Number(dRow?.count || 0),
        backend: "d1",
      };
    } catch {
      // D1 暫時不可用時安全降級回記憶體計數器
    }
  }
  return {
    hourCount: Number(partnerRateMemory.get(hourKey) || 0),
    dayCount: Number(partnerRateMemory.get(dayKey) || 0),
    backend: "memory",
  };
}

async function incrementPartnerRateCounts(env, hourKey, dayKey, isoNow) {
  if (env?.DB && typeof env.DB.prepare === "function") {
    try {
      await env.DB.prepare(CREATE_PARTNER_RATE_LIMITS_SQL).run();
      const upsertSql =
        "INSERT INTO partner_rate_limits (bucket_key, count, updated_at) VALUES (?, 1, ?) " +
        "ON CONFLICT(bucket_key) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at";
      await Promise.all([
        env.DB.prepare(upsertSql).bind(hourKey, isoNow).run(),
        env.DB.prepare(upsertSql).bind(dayKey, isoNow).run(),
      ]);
      return;
    } catch {
      // D1 寫入異常時改用記憶體計數
    }
  }
  prunePartnerRateMemory(hourKey, dayKey);
  partnerRateMemory.set(hourKey, Number(partnerRateMemory.get(hourKey) || 0) + 1);
  partnerRateMemory.set(dayKey, Number(partnerRateMemory.get(dayKey) || 0) + 1);
}

async function peekPartnerSearchQuota(env, nowMs = Date.now()) {
  const limits = getPartnerSearchLimits(env);
  const { hourKey, dayKey } = getPartnerRateBuckets(nowMs);
  const { hourCount, dayCount } = await readPartnerRateCounts(env, hourKey, dayKey);
  return {
    hourly_limit: limits.hourly,
    hourly_used: hourCount,
    hourly_remaining: Math.max(0, limits.hourly - hourCount),
    daily_limit: limits.daily,
    daily_used: dayCount,
    daily_remaining: Math.max(0, limits.daily - dayCount),
  };
}

async function consumePartnerSearchQuota(env, nowMs = Date.now()) {
  const limits = getPartnerSearchLimits(env);
  const { iso, hourKey, dayKey, retryHourSec, retryDaySec } = getPartnerRateBuckets(nowMs);
  const { hourCount, dayCount } = await readPartnerRateCounts(env, hourKey, dayKey);

  if (hourCount >= limits.hourly) {
    return {
      allowed: false,
      scope: "hourly",
      retryAfterSeconds: retryHourSec,
      hourly_limit: limits.hourly,
      hourly_used: hourCount,
      hourly_remaining: 0,
      daily_limit: limits.daily,
      daily_used: dayCount,
      daily_remaining: Math.max(0, limits.daily - dayCount),
    };
  }

  if (dayCount >= limits.daily) {
    return {
      allowed: false,
      scope: "daily",
      retryAfterSeconds: retryDaySec,
      hourly_limit: limits.hourly,
      hourly_used: hourCount,
      hourly_remaining: Math.max(0, limits.hourly - hourCount),
      daily_limit: limits.daily,
      daily_used: dayCount,
      daily_remaining: 0,
    };
  }

  await incrementPartnerRateCounts(env, hourKey, dayKey, iso);
  const nextHourCount = hourCount + 1;
  const nextDayCount = dayCount + 1;
  return {
    allowed: true,
    scope: null,
    retryAfterSeconds: 0,
    hourly_limit: limits.hourly,
    hourly_used: nextHourCount,
    hourly_remaining: Math.max(0, limits.hourly - nextHourCount),
    daily_limit: limits.daily,
    daily_used: nextDayCount,
    daily_remaining: Math.max(0, limits.daily - nextDayCount),
  };
}

function buildCookieHeader(request, value, maxAgeSeconds) {
  const reqUrl = new URL(request.url);
  const isSecure = reqUrl.protocol === "https:";
  const attrs = [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecure) attrs.push("Secure");
  return attrs.join("; ");
}

async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  let text = "";
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400, code: "INVALID_BODY", error: "無法讀取請求內容。" };
  }
  if (encoder.encode(text).byteLength > maxBytes) {
    return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE", error: "請求資料量超過上限。" };
  }
  if (!text.trim()) {
    return { ok: false, status: 400, code: "INVALID_JSON", error: "請求內容不可為空。" };
  }
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, status: 400, code: "INVALID_JSON", error: "請求格式需為 JSON 物件。" };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", error: "JSON 格式解析失敗。" };
  }
}

async function loadBaselineStats(request, env) {
  try {
    if (env?.ASSETS && typeof env.ASSETS.fetch === "function") {
      const origin = new URL(request.url).origin;
      const resp = await env.ASSETS.fetch(new Request(`${origin}/data/case-cccnan.json`));
      if (resp.ok) {
        const raw = await resp.json();
        const m = raw?.metrics || {};
        const b = raw?.brand || {};
        const engines = Array.isArray(raw?.engines)
          ? raw.engines
              .filter((e) => e && e.id !== "overview")
              .slice(0, 4)
              .map((e) => ({
                id: String(e.id || ""),
                label: String(e.label || ""),
                badge: String(e.badge || ""),
                after_metric: String(e.after_metric || ""),
              }))
          : FALLBACK_BASELINE.engines;
        return {
          version: raw?.version || FALLBACK_BASELINE.version,
          brand_name: b.name || FALLBACK_BASELINE.brand_name,
          domain: b.domain || FALLBACK_BASELINE.domain,
          window: b.window || FALLBACK_BASELINE.window,
          total_samples: Number(m.total_samples) || FALLBACK_BASELINE.total_samples,
          test_days: Number(m.test_days) || FALLBACK_BASELINE.test_days,
          content_assets: Number(m.content_assets) || FALLBACK_BASELINE.content_assets,
          publish_records: Number(m.publish_records) || FALLBACK_BASELINE.publish_records,
          site_pages_audited: Number(m.site_pages_audited) || FALLBACK_BASELINE.site_pages_audited,
          site_pages_current: Number(m.site_pages_current) || FALLBACK_BASELINE.site_pages_current,
          audit_score_before: Number(m.audit_score_before) || FALLBACK_BASELINE.audit_score_before,
          audit_score_after: Number(m.audit_score_after) || FALLBACK_BASELINE.audit_score_after,
          before_natural_mention: m.before_natural_mention || FALLBACK_BASELINE.before_natural_mention,
          after_natural_mention: m.after_natural_mention || FALLBACK_BASELINE.after_natural_mention,
          before_line_accuracy: m.before_line_accuracy || FALLBACK_BASELINE.before_line_accuracy,
          after_line_accuracy: m.after_line_accuracy || FALLBACK_BASELINE.after_line_accuracy,
          source: "data/case-cccnan.json",
          engines,
        };
      }
    }
  } catch {
    // 靜默降級回內建基準
  }
  return { ...FALLBACK_BASELINE };
}

async function ensureAdminTables(db) {
  await db.prepare(CREATE_LEADS_SQL).run();
  await db.prepare(CREATE_AUDITS_SQL).run();
}

function getHostLabel(urlHref) {
  try {
    return new URL(urlHref).hostname;
  } catch {
    return String(urlHref || "");
  }
}

export function extractRootDomain(hostname) {
  const clean = String(hostname || "")
    .toLowerCase()
    .trim()
    .replace(/\.+$/, "");
  if (!clean) return "";
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

function normalizeExcludeDomain(rawExclude) {
  if (typeof rawExclude !== "string") return null;
  const trimmed = rawExclude.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
    if (!host) return null;
    return { host, rootDomain: extractRootDomain(host) };
  } catch {
    const host = trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split(/[/?#]/)[0]
      .replace(/:\d+$/, "")
      .replace(/\.+$/, "");
    if (!host) return null;
    return { host, rootDomain: extractRootDomain(host) };
  }
}

function isExcludedCompetitorHost(hostname, excludeInfo) {
  const host = String(hostname || "")
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host) return true;
  for (const blocked of EXCLUDED_COMPETITOR_DOMAINS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  if (excludeInfo) {
    const rootDomain = extractRootDomain(host);
    if (
      (excludeInfo.rootDomain && rootDomain === excludeInfo.rootDomain) ||
      host === excludeInfo.host ||
      host.endsWith(`.${excludeInfo.host}`)
    ) {
      return true;
    }
  }
  return false;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripHtmlTags(str) {
  return decodeHtmlEntities(
    String(str || "")
      .replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function unwrapDuckDuckGoUrl(rawHref) {
  const decodedHref = decodeHtmlEntities(String(rawHref || "").trim());
  if (!decodedHref) return "";
  let fullHref = decodedHref;
  if (fullHref.startsWith("//")) {
    fullHref = `https:${fullHref}`;
  } else if (fullHref.startsWith("/")) {
    fullHref = `https://duckduckgo.com${fullHref}`;
  }
  try {
    const parsed = new URL(fullHref);
    if (
      (parsed.hostname === "duckduckgo.com" || parsed.hostname.endsWith(".duckduckgo.com")) &&
      parsed.pathname.startsWith("/l/")
    ) {
      const target = parsed.searchParams.get("uddg");
      return target ? target.trim() : "";
    }
    return parsed.href;
  } catch {
    return "";
  }
}

export function parseDuckDuckGoHtml(htmlText) {
  const items = [];
  const html = String(htmlText || "");
  const anchorRe = /<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const anchorReAlt = /<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;

  const matches = [];
  let m;
  while ((m = anchorRe.exec(html)) !== null) {
    matches.push({ index: m.index, end: anchorRe.lastIndex, href: m[1], titleHtml: m[2] });
  }
  if (matches.length === 0) {
    while ((m = anchorReAlt.exec(html)) !== null) {
      matches.push({ index: m.index, end: anchorReAlt.lastIndex, href: m[1], titleHtml: m[2] });
    }
  }

  for (let i = 0; i < matches.length; i += 1) {
    const cur = matches[i];
    const nextIdx = i + 1 < matches.length ? matches[i + 1].index : Math.min(html.length, cur.end + 1800);
    const windowSlice = html.slice(cur.end, nextIdx);
    const snippetMatch = /class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i.exec(
      windowSlice
    );
    const url = unwrapDuckDuckGoUrl(cur.href);
    const title = stripHtmlTags(cur.titleHtml);
    const snippet = snippetMatch ? stripHtmlTags(snippetMatch[1]) : "";
    if (url) {
      items.push({ title, url, snippet, source: "duckduckgo_html" });
    }
  }
  return items;
}

function collectFilteredCompetitors(rawItems, { excludeInfo, limit, seenRootDomains, results }) {
  let filteredOutCount = 0;
  for (const item of rawItems) {
    if (results.length >= limit) break;
    const rawUrl = typeof item?.url === "string" ? item.url.trim() : "";
    if (!rawUrl) {
      filteredOutCount += 1;
      continue;
    }
    const check = validatePublicUrl(rawUrl);
    if (!check.ok) {
      filteredOutCount += 1;
      continue;
    }
    const host = check.url.hostname.toLowerCase().replace(/\.+$/, "");
    if (isExcludedCompetitorHost(host, excludeInfo)) {
      filteredOutCount += 1;
      continue;
    }
    const rootDomain = extractRootDomain(host);
    if (!rootDomain || seenRootDomains.has(rootDomain)) {
      filteredOutCount += 1;
      continue;
    }
    seenRootDomains.add(rootDomain);
    results.push({
      title: clampText(item.title || rootDomain, 100) || rootDomain,
      url: check.url.href,
      domain: rootDomain,
      snippet: clampText(item.snippet || "", 200),
      source: String(item.source || "web"),
    });
  }
  return filteredOutCount;
}

async function fetchJsonWithTimeout(fetchFn, url, init, timeoutMs = SEARCH_TIMEOUT_MS) {
  const signal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  const resp = await fetchFn(url, { ...init, ...(signal ? { signal } : {}) });
  if (!resp.ok) {
    return { ok: false, status: resp.status, data: null };
  }
  const data = await resp.json();
  return { ok: true, status: resp.status, data };
}

async function searchCompetitorsViaSerper(query, serperKey, { fetchFn, excludeInfo, limit }) {
  const results = [];
  const seenRootDomains = new Set();
  let filteredOutCount = 0;
  let anySucceeded = false;

  // 1. 主要 Google 搜尋（台灣繁中）
  try {
    const searchRes = await fetchJsonWithTimeout(
      fetchFn,
      "https://google.serper.dev/search",
      {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          q: query,
          gl: "tw",
          hl: "zh-tw",
          num: 15,
        }),
      },
      SEARCH_TIMEOUT_MS
    );
    if (searchRes.ok && searchRes.data) {
      anySucceeded = true;
      const organic = Array.isArray(searchRes.data.organic) ? searchRes.data.organic : [];
      const mapped = organic.map((o) => ({
        title: o?.title || "",
        url: o?.link || "",
        snippet: o?.snippet || "",
        source: "google_organic",
      }));
      filteredOutCount += collectFilteredCompetitors(mapped, {
        excludeInfo,
        limit,
        seenRootDomains,
        results,
      });
    }
  } catch {
    // 交由下方 places 或降級流程處理
  }

  // 2. 視需要補查 Google Maps 商家官網（當有機結果未達 limit 時）
  if (results.length < limit) {
    try {
      const placesRes = await fetchJsonWithTimeout(
        fetchFn,
        "https://google.serper.dev/places",
        {
          method: "POST",
          headers: {
            "X-API-KEY": serperKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            q: query,
            gl: "tw",
            hl: "zh-tw",
            num: 15,
          }),
        },
        SEARCH_TIMEOUT_MS
      );
      if (placesRes.ok && placesRes.data) {
        anySucceeded = true;
        const places = Array.isArray(placesRes.data.places) ? placesRes.data.places : [];
        const mappedPlaces = places
          .filter((p) => typeof p?.website === "string" && p.website.trim())
          .map((p) => {
            const parts = [];
            if (p.category) parts.push(String(p.category));
            if (p.address) parts.push(String(p.address));
            if (p.rating != null) parts.push(`評分 ${p.rating}`);
            return {
              title: p.title || p.name || "",
              url: p.website,
              snippet: parts.join("｜"),
              source: "google_places",
            };
          });
        filteredOutCount += collectFilteredCompetitors(mappedPlaces, {
          excludeInfo,
          limit,
          seenRootDomains,
          results,
        });
      }
    } catch {
      // places 失敗不影響已取得的有機結果
    }
  }

  return {
    ok: anySucceeded,
    results,
    filteredOutCount,
  };
}

async function searchCompetitorsViaDuckDuckGo(query, { fetchFn, excludeInfo, limit }) {
  const results = [];
  const seenRootDomains = new Set();
  const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=tw-tzh`;

  try {
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(SEARCH_TIMEOUT_MS)
        : undefined;
    const resp = await fetchFn(ddgUrl, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.5",
      },
      ...(signal ? { signal } : {}),
    });

    if (!resp.ok) {
      return {
        ok: false,
        degraded: true,
        results: [],
        filteredOutCount: 0,
        warning: `免 Key 備用搜尋暫時無法取得結果（HTTP ${resp.status}），建議於 Cloudflare 設定 SERPER_API_KEY 或直接手動貼上對手網址。`,
      };
    }

    const html = await resp.text();
    const rawItems = parseDuckDuckGoHtml(html);
    const filteredOutCount = collectFilteredCompetitors(rawItems, {
      excludeInfo,
      limit,
      seenRootDomains,
      results,
    });

    const looksChallenge = rawItems.length === 0 && /anomaly|captcha|bot/i.test(html);
    return {
      ok: true,
      degraded: looksChallenge,
      results,
      filteredOutCount,
      warning: looksChallenge
        ? "免 Key 備用搜尋目前受到流量驗證限制，建議於 Cloudflare 設定 SERPER_API_KEY 取得穩定結果，或直接手動輸入對手網址。"
        : null,
    };
  } catch (err) {
    const isTimeout =
      err?.name === "TimeoutError" ||
      err?.name === "AbortError" ||
      /timeout|aborted/i.test(String(err?.message || ""));
    return {
      ok: false,
      degraded: true,
      results: [],
      filteredOutCount: 0,
      warning: isTimeout
        ? "免 Key 備用搜尋逾時（超過 8 秒），建議於 Cloudflare 設定 SERPER_API_KEY 以獲得穩定高速搜尋，或直接手動輸入對手網址。"
        : "免 Key 備用搜尋暫時連線失敗，請稍後再試或改於下方手動輸入對手網址。",
    };
  }
}

function buildSinglePageAuditHtml({ clientName, targetReport, competitorReports, notes, generatedAt }) {
  return buildBossReportHtml({
    clientName,
    targetReport,
    competitorReports,
    notes,
    generatedAt,
  });
}

export async function onRequest(context) {
  const { request, env = {} } = context || {};
  const fetchFn = typeof context?.fetch === "function" ? context.fetch : globalThis.fetch;
  const nowMs = Number.isFinite(context?.now) ? context.now : Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const reqUrl = new URL(request.url);
  const pathname = reqUrl.pathname.replace(/\/+$/, "") || "/api/admin";

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  // 0. GET /api/admin/session（永遠回 200，讓前端檢查登入狀態不產生瀏覽器 401 console 雜訊）
  if (pathname === "/api/admin/session") {
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
    }
    const authCheck = await verifySessionRequest(request, env, nowSec);
    return jsonResponse({
      ok: true,
      authenticated: authCheck.ok,
      role: authCheck.ok ? authCheck.role : null,
      partner_name: authCheck.ok && authCheck.role === "partner" ? authCheck.partner_name : null,
      password_configured: Boolean(getAdminPassword(env)),
      partner_enabled: Boolean(getPartnerAccessCode(env)),
      db_connected:
        authCheck.ok && authCheck.role === "admin"
          ? Boolean(env?.DB && typeof env.DB.prepare === "function")
          : false,
    });
  }

  // 1. POST /api/admin/login（雙角色：站長 GEO_ADMIN_PASSWORD / 合夥人 PARTNER_ACCESS_CODE）
  if (pathname === "/api/admin/login") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "登入端點僅支援 POST。" }, 405);
    }

    const configuredPw = getAdminPassword(env);
    const partnerCode = getPartnerAccessCode(env);
    if (!configuredPw && !partnerCode) {
      return jsonResponse(
        {
          ok: false,
          code: "ADMIN_PASSWORD_NOT_CONFIGURED",
          error:
            "雲端後台尚未設定管理密碼。請前往 Cloudflare Workers & Pages 後台 → Settings → Variables and Secrets 新增 Secret 變數 GEO_ADMIN_PASSWORD 後重新部署。",
        },
        503
      );
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }

    const inputPw = typeof parsed.data.password === "string" ? parsed.data.password : "";
    const adminMatched = configuredPw ? await constantTimePasswordMatch(inputPw, configuredPw) : false;
    const partnerMatched =
      !adminMatched && partnerCode ? await constantTimePasswordMatch(inputPw, partnerCode) : false;

    if (!adminMatched && !partnerMatched) {
      return jsonResponse(
        {
          ok: false,
          code: "INVALID_PASSWORD",
          error: partnerCode ? "管理密碼或合夥人口令不正確，請重新確認。" : "管理密碼不正確，請重新確認。",
        },
        401
      );
    }

    const role = adminMatched ? "admin" : "partner";
    const partnerName =
      role === "partner"
        ? clampText(typeof parsed.data.partner_name === "string" ? parsed.data.partner_name : "", 40)
        : "";
    const token = await signSessionToken(env, { role, partnerName }, nowSec);
    const setCookie = buildCookieHeader(request, token, SESSION_TTL_SECONDS);
    return jsonResponse(
      {
        ok: true,
        authenticated: true,
        role,
        partner_name: role === "partner" ? partnerName : null,
        db_connected:
          role === "admin" ? Boolean(env?.DB && typeof env.DB.prepare === "function") : false,
        message: role === "partner" ? "已進入合夥人工作台。" : "登入成功。",
      },
      200,
      { "Set-Cookie": setCookie }
    );
  }

  // 2. POST /api/admin/logout
  if (pathname === "/api/admin/logout") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "登出端點僅支援 POST。" }, 405);
    }
    const clearCookie = buildCookieHeader(request, "", 0);
    return jsonResponse(
      { ok: true, authenticated: false, message: "已安全登出。" },
      200,
      { "Set-Cookie": clearCookie }
    );
  }

  // 以下端點全部需要有效登入 Session
  const sessionGate = await requireAdminSession(request, env, nowSec);
  if (!sessionGate.ok) {
    return sessionGate.response;
  }
  const auth = sessionGate.auth;

  // 嚴格角色隔離：合夥人僅允許呼叫白名單端點，其餘總名單／管理員端點一律回 403 FORBIDDEN
  if (auth.role === "partner" && !PARTNER_ALLOWED_ENDPOINTS.has(pathname)) {
    return jsonResponse(
      {
        ok: false,
        code: "FORBIDDEN",
        error: "合夥人權限僅開放關鍵字找對手與免費看網站分數，無法存取總名單或站長管理端點。",
      },
      403
    );
  }

  // 2.5 GET /api/admin/me（站長與合夥人皆可呼叫，回傳目前角色、署名與可用權限／額度）
  if (pathname === "/api/admin/me") {
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
    }
    if (auth.role === "partner") {
      const rateLimit = await peekPartnerSearchQuota(env, nowMs);
      // geo-share-1：合夥人分享連結要自動帶他的推薦碼。用登入署名對照簽約夥伴名單（名稱或 Email），
      // 查得到且有推薦碼才回傳；查不到（或帳本未設定）就回 null，前端維持原網址分享。
      let refCode = "";
      try {
        const hub =
          context?.pointsHub !== undefined
            ? context.pointsHub
            : createPointsHubClientFromEnv(env, { fetcher: fetchFn });
        if (hub) {
          const partnersRes = await hub.listPartners({ limit: 100 });
          if (partnersRes.ok && Array.isArray(partnersRes.partners)) {
            const needle = String(auth.partner_name || "").trim().toLowerCase();
            const match = partnersRes.partners.find((p) => {
              const display = String(p.partner_display_name || "").trim().toLowerCase();
              const email = String(p.email_norm || "").trim().toLowerCase();
              return Boolean(needle) && (display === needle || email === needle);
            });
            if (match && typeof match.ref_code === "string" && match.ref_code.trim()) {
              refCode = match.ref_code.trim();
            }
          }
        }
      } catch {
        // 查不到推薦碼就不帶，維持原網址
      }
      return jsonResponse({
        ok: true,
        authenticated: true,
        role: "partner",
        partner_name: auth.partner_name,
        partner_display_name: auth.partner_name || "特約合夥人",
        ref_code: refCode || null,
        permissions: {
          search_competitors: true,
          public_check: true,
          boss_report_download: true,
          view_leads: false,
          view_overview: false,
          export_leads: false,
        },
        rate_limit: rateLimit,
      });
    }
    return jsonResponse({
      ok: true,
      authenticated: true,
      role: "admin",
      partner_name: null,
      permissions: {
        search_competitors: true,
        public_check: true,
        boss_report_download: true,
        view_leads: true,
        view_overview: true,
        export_leads: true,
      },
    });
  }

  // 2.8 GET /api/admin/overview-summary（受 requireAdminSession 保護：站長讀公開基準＋D1 真實統計；合夥人僅讀公開基準、隔離內部名單統計）
  if (pathname === "/api/admin/overview-summary") {
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
    }

    const baseline = await loadBaselineStats(request, env);
    const vipDelivery = {
      title: "實體店網路吸客 5 堂實戰微課（VIP 結案交付專屬頁）",
      path: "/guides/store-owner-vip/",
      url: `${reqUrl.origin}/guides/store-owner-vip/`,
      lessons_count: 5,
      line_id: LINE_ID,
      line_url: LINE_URL,
    };

    if (auth.role === "partner") {
      return jsonResponse({
        ok: true,
        authenticated: true,
        role: "partner",
        db_connected: false,
        stats_restricted: true,
        stats: null,
        baseline,
        vip_delivery: vipDelivery,
        generated_at: new Date(nowMs).toISOString(),
      });
    }

    const emptyStats = {
      leads_total: 0,
      leads_last_7d: 0,
      leads_avg_score: null,
      latest_lead_at: null,
      audits_total: 0,
      audits_last_7d: 0,
      audits_avg_score: null,
      audits_green_count: 0,
      audits_yellow_count: 0,
      audits_red_count: 0,
      latest_audit_at: null,
      total_records: 0,
    };

    const hasDb = Boolean(env?.DB && typeof env.DB.prepare === "function");
    if (!hasDb) {
      return jsonResponse({
        ok: true,
        authenticated: true,
        role: "admin",
        db_connected: false,
        stats: emptyStats,
        baseline,
        vip_delivery: vipDelivery,
        generated_at: new Date(nowMs).toISOString(),
      });
    }

    try {
      await ensureAdminTables(env.DB);
      const since7dIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [leadAgg, lead7dRow, auditAgg, audit7dRow] = await Promise.all([
        env.DB.prepare(
          "SELECT COUNT(*) AS cnt, AVG(score) AS avg_score, MAX(created_at) AS latest_at FROM leads"
        ).first(),
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM leads WHERE created_at >= ?").bind(since7dIso).first(),
        env.DB.prepare(
          `SELECT
             COUNT(*) AS cnt,
             AVG(target_score) AS avg_score,
             MAX(created_at) AS latest_at,
             SUM(CASE WHEN target_light = 'green' THEN 1 ELSE 0 END) AS green_cnt,
             SUM(CASE WHEN target_light = 'yellow' THEN 1 ELSE 0 END) AS yellow_cnt,
             SUM(CASE WHEN target_light = 'red' THEN 1 ELSE 0 END) AS red_cnt
           FROM audits`
        ).first(),
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM audits WHERE created_at >= ?").bind(since7dIso).first(),
      ]);

      const leadsTotal = Number(leadAgg?.cnt || 0);
      const auditsTotal = Number(auditAgg?.cnt || 0);
      const leadsAvg =
        leadsTotal > 0 && Number.isFinite(Number(leadAgg?.avg_score))
          ? Math.round(Number(leadAgg.avg_score))
          : null;
      const auditsAvg =
        auditsTotal > 0 && Number.isFinite(Number(auditAgg?.avg_score))
          ? Math.round(Number(auditAgg.avg_score))
          : null;

      return jsonResponse({
        ok: true,
        authenticated: true,
        role: "admin",
        db_connected: true,
        stats: {
          leads_total: leadsTotal,
          leads_last_7d: Number(lead7dRow?.cnt || 0),
          leads_avg_score: leadsAvg,
          latest_lead_at: leadAgg?.latest_at || null,
          audits_total: auditsTotal,
          audits_last_7d: Number(audit7dRow?.cnt || 0),
          audits_avg_score: auditsAvg,
          audits_green_count: Number(auditAgg?.green_cnt || 0),
          audits_yellow_count: Number(auditAgg?.yellow_cnt || 0),
          audits_red_count: Number(auditAgg?.red_cnt || 0),
          latest_audit_at: auditAgg?.latest_at || null,
          total_records: leadsTotal + auditsTotal,
        },
        baseline,
        vip_delivery: vipDelivery,
        generated_at: new Date(nowMs).toISOString(),
      });
    } catch {
      return jsonResponse({
        ok: true,
        authenticated: true,
        role: "admin",
        db_connected: false,
        db_error: true,
        stats: emptyStats,
        baseline,
        vip_delivery: vipDelivery,
        generated_at: new Date(nowMs).toISOString(),
      });
    }
  }

  // 3. GET /api/admin/overview
  if (pathname === "/api/admin/overview") {
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
    }

    const baseline = await loadBaselineStats(request, env);
    const hasDb = Boolean(env?.DB && typeof env.DB.prepare === "function");

    if (!hasDb) {
      return jsonResponse({
        ok: true,
        authenticated: true,
        db_connected: false,
        db_notice:
          "目前尚未綁定 Cloudflare D1 資料庫（DB）。以下顯示 1,298 筆公開基準統計；您仍可直接用手機做即時健檢與下載單頁簡報，於 Cloudflare 後台綁定 D1（變數名 DB）後即自動啟用雲端名單與歷史紀錄儲存。",
        config_status: {
          password_configured: true,
          partner_configured: Boolean(getPartnerAccessCode(env)),
          db_bound: false,
          resend_configured: Boolean(typeof env?.RESEND_API_KEY === "string" && env.RESEND_API_KEY.trim()),
          serper_configured: Boolean(typeof env?.SERPER_API_KEY === "string" && env.SERPER_API_KEY.trim()),
          relay_admin_configured: Boolean(
            typeof env?.RELAY_ADMIN_TOKEN === "string" && env.RELAY_ADMIN_TOKEN.trim()
          ),
        },
        kpi: {
          leads_count: 0,
          audits_count: 0,
          baseline_samples: baseline.total_samples,
          baseline_score_before: baseline.audit_score_before,
          baseline_score_after: baseline.audit_score_after,
        },
        baseline,
        leads: [],
        audits: [],
        server_time: new Date().toISOString(),
      });
    }

    try {
      await ensureAdminTables(env.DB);
      const [leadCountRow, auditCountRow, leadsRes, auditsRes] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM leads").first(),
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM audits").first(),
        env.DB.prepare(
          `SELECT id, email, target_url, competitor_url, score, competitor_score, grade_light, created_at
           FROM leads ORDER BY id DESC LIMIT 50`
        ).all(),
        env.DB.prepare(
          `SELECT id, client_name, target_url, target_score, target_light, competitors_json, notes, created_at
           FROM audits ORDER BY id DESC LIMIT 30`
        ).all(),
      ]);

      const leads = Array.isArray(leadsRes?.results) ? leadsRes.results : [];
      const audits = (Array.isArray(auditsRes?.results) ? auditsRes.results : []).map((row) => {
        let competitors = [];
        try {
          const parsed = JSON.parse(row.competitors_json || "[]");
          if (Array.isArray(parsed)) competitors = parsed;
        } catch {}
        return {
          id: row.id,
          client_name: row.client_name || "",
          target_url: row.target_url,
          target_score: row.target_score,
          target_light: row.target_light,
          competitors_count: competitors.length,
          competitors,
          notes: row.notes || "",
          created_at: row.created_at,
        };
      });

      return jsonResponse({
        ok: true,
        authenticated: true,
        db_connected: true,
        db_notice: null,
        config_status: {
          password_configured: true,
          partner_configured: Boolean(getPartnerAccessCode(env)),
          db_bound: true,
          resend_configured: Boolean(typeof env?.RESEND_API_KEY === "string" && env.RESEND_API_KEY.trim()),
          serper_configured: Boolean(typeof env?.SERPER_API_KEY === "string" && env.SERPER_API_KEY.trim()),
          relay_admin_configured: Boolean(
            typeof env?.RELAY_ADMIN_TOKEN === "string" && env.RELAY_ADMIN_TOKEN.trim()
          ),
        },
        kpi: {
          leads_count: Number(leadCountRow?.cnt || 0),
          audits_count: Number(auditCountRow?.cnt || 0),
          baseline_samples: baseline.total_samples,
          baseline_score_before: baseline.audit_score_before,
          baseline_score_after: baseline.audit_score_after,
        },
        baseline,
        leads,
        audits,
        server_time: new Date().toISOString(),
      });
    } catch {
      return jsonResponse({
        ok: true,
        authenticated: true,
        db_connected: false,
        db_notice:
          "偵測到 D1 綁定但暫時無法完成查詢，已自動切換為唯讀基準模式（1,298 筆公開統計）。請於 Cloudflare 後台檢查 DB 綁定狀態。",
        config_status: {
          password_configured: true,
          partner_configured: Boolean(getPartnerAccessCode(env)),
          db_bound: false,
          resend_configured: Boolean(typeof env?.RESEND_API_KEY === "string" && env.RESEND_API_KEY.trim()),
          serper_configured: Boolean(typeof env?.SERPER_API_KEY === "string" && env.SERPER_API_KEY.trim()),
          relay_admin_configured: Boolean(
            typeof env?.RELAY_ADMIN_TOKEN === "string" && env.RELAY_ADMIN_TOKEN.trim()
          ),
        },
        kpi: {
          leads_count: 0,
          audits_count: 0,
          baseline_samples: baseline.total_samples,
          baseline_score_before: baseline.audit_score_before,
          baseline_score_after: baseline.audit_score_after,
        },
        baseline,
        leads: [],
        audits: [],
        server_time: new Date().toISOString(),
      });
    }
  }

  // 4. POST /api/admin/audit
  if (pathname === "/api/admin/audit") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "健檢端點僅支援 POST。" }, 405);
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }

    const body = parsed.data;
    const targetCheck = validatePublicUrl(body.target_url);
    if (!targetCheck.ok) {
      return jsonResponse({ ok: false, code: targetCheck.code, error: targetCheck.error }, 400);
    }

    // 整理對手網址（支援 competitor_urls 陣列或單一 competitor_url 字串，最多 3 個）
    const rawCompetitors = [];
    if (Array.isArray(body.competitor_urls)) {
      for (const item of body.competitor_urls) {
        if (typeof item === "string" && item.trim()) rawCompetitors.push(item.trim());
      }
    } else if (typeof body.competitor_urls === "string" && body.competitor_urls.trim()) {
      for (const item of body.competitor_urls.split(/[\r\n,]+/)) {
        if (item.trim()) rawCompetitors.push(item.trim());
      }
    }
    if (typeof body.competitor_url === "string" && body.competitor_url.trim()) {
      rawCompetitors.push(body.competitor_url.trim());
    }

    const uniqueCompUrls = [];
    const seenHref = new Set([targetCheck.url.href]);
    for (const rawComp of rawCompetitors.slice(0, MAX_COMPETITORS + 2)) {
      if (uniqueCompUrls.length >= MAX_COMPETITORS) break;
      const compCheck = validatePublicUrl(rawComp);
      if (!compCheck.ok) {
        return jsonResponse(
          { ok: false, code: compCheck.code, error: `對手網址無效（${rawComp}）：${compCheck.error}` },
          400
        );
      }
      if (!seenHref.has(compCheck.url.href)) {
        seenHref.add(compCheck.url.href);
        uniqueCompUrls.push(compCheck.url);
      }
    }

    const clientName = clampText(body.client_name, 80);
    const notes = clampText(body.notes, 300);

    let targetReport;
    let competitorReports = [];
    try {
      const results = await Promise.all([
        runGeoBasicCheck(targetCheck.url, fetchFn),
        ...uniqueCompUrls.map((u) => runGeoBasicCheck(u, fetchFn)),
      ]);
      targetReport = results[0];
      competitorReports = results.slice(1);
    } catch {
      return jsonResponse(
        { ok: false, code: "AUDIT_FAILED", error: "雲端健檢連線暫時失敗，請稍後再試。" },
        502
      );
    }

    const generatedAt = new Date().toISOString();
    const reportHtml = buildSinglePageAuditHtml({
      clientName,
      targetReport,
      competitorReports,
      notes,
      generatedAt,
    });

    const compactCompetitors = competitorReports.map((c) => ({
      target_url: c.target_url,
      score: c.score,
      grade_light: c.grade_light,
      diff: targetReport.score - c.score,
      robots_score: c.checks?.robots?.score ?? 0,
      llms_score: c.checks?.llms?.score ?? 0,
      homepage_score: c.checks?.homepage?.score ?? 0,
    }));

    let storedInDb = false;
    let auditId = null;
    if (env?.DB && typeof env.DB.prepare === "function") {
      try {
        await ensureAdminTables(env.DB);
        const ins = await env.DB.prepare(
          `INSERT INTO audits (client_name, target_url, target_score, target_light, competitors_json, report_json, report_html, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            clientName || getHostLabel(targetReport.target_url),
            targetReport.target_url,
            targetReport.score,
            targetReport.grade_light,
            JSON.stringify(compactCompetitors),
            JSON.stringify({ target: targetReport, competitors: competitorReports }),
            reportHtml,
            notes,
            generatedAt
          )
          .run();
        storedInDb = true;
        auditId = ins?.meta?.last_row_id ?? null;
      } catch {
        storedInDb = false;
      }
    }

    const reportFilename = buildBossReportFilename({
      clientName,
      targetUrl: targetReport.target_url,
      competitorCount: competitorReports.length,
      generatedAt,
    });
    return jsonResponse({
      ok: true,
      audit_id: auditId,
      stored_in_db: storedInDb,
      storage_notice: storedInDb
        ? "已存入雲端 D1 健檢紀錄，可一鍵下載超炫老闆簡報傳進 LINE。"
        : "目前未綁定 D1，本次簡報僅即時產生；請立即點擊「下載超炫老闆簡報（HTML）」保存。",
      client_name: clientName || getHostLabel(targetReport.target_url),
      created_at: generatedAt,
      target: targetReport,
      competitors: competitorReports,
      competitors_summary: compactCompetitors,
      report_filename: reportFilename,
      report_html: reportHtml,
    });
  }

  // 5. GET /api/admin/audit-report?id=<id>
  if (pathname === "/api/admin/audit-report") {
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
    }
    if (!env?.DB || typeof env.DB.prepare !== "function") {
      return jsonResponse(
        { ok: false, code: "DB_NOT_BOUND", error: "尚未綁定 D1 資料庫，無法讀取歷史簡報。" },
        404
      );
    }
    const idNum = Number(reqUrl.searchParams.get("id"));
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return jsonResponse({ ok: false, code: "INVALID_ID", error: "請提供有效的健檢編號。" }, 400);
    }
    try {
      await ensureAdminTables(env.DB);
      const row = await env.DB.prepare(
        "SELECT id, client_name, target_url, report_html, created_at FROM audits WHERE id = ?"
      )
        .bind(idNum)
        .first();
      if (!row || !row.report_html) {
        return jsonResponse({ ok: false, code: "NOT_FOUND", error: "找不到對應的歷史簡報。" }, 404);
      }
      const download = reqUrl.searchParams.get("download") === "1";
      const safeHost = getHostLabel(row.target_url).replace(/[^a-z0-9.-]/gi, "-");
      const filename = `geo-audit-${safeHost}-${String(row.created_at || "").slice(0, 10) || row.id}.html`;
      const headers = {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      };
      if (download) {
        headers["Content-Disposition"] = `attachment; filename="${filename}"`;
      }
      return new Response(row.report_html, { status: 200, headers });
    } catch {
      return jsonResponse({ ok: false, code: "DB_ERROR", error: "讀取歷史簡報時發生暫時性錯誤。" }, 500);
    }
  }

  // 6. POST /api/admin/search-competitors
  if (pathname === "/api/admin/search-competitors") {
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "對手搜尋端點僅支援 POST。" }, 405);
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
    }

    const body = parsed.data;
    const query = clampText(typeof body.query === "string" ? body.query : "", 120);
    if (!query) {
      return jsonResponse(
        { ok: false, code: "MISSING_QUERY", error: "請輸入要搜尋的關鍵字（例如：高雄 牙醫）。" },
        400
      );
    }

    const excludeInfo = normalizeExcludeDomain(body.exclude_domain);
    const rawLimit = Number(body.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(MAX_SEARCH_LIMIT, Math.floor(rawLimit))
        : DEFAULT_SEARCH_LIMIT;

    // 合夥人搜尋防濫用上限（每小時／每日），避免免費 Serper 額度被刷爆
    let partnerRateLimit = null;
    if (auth.role === "partner") {
      const rl = await consumePartnerSearchQuota(env, nowMs);
      partnerRateLimit = {
        hourly_limit: rl.hourly_limit,
        hourly_used: rl.hourly_used,
        hourly_remaining: rl.hourly_remaining,
        daily_limit: rl.daily_limit,
        daily_used: rl.daily_used,
        daily_remaining: rl.daily_remaining,
      };
      if (!rl.allowed) {
        return jsonResponse(
          {
            ok: false,
            code: "RATE_LIMIT_EXCEEDED",
            error:
              rl.scope === "hourly"
                ? `合夥人搜尋額度已達本小時上限（每小時最多 ${rl.hourly_limit} 次），請稍後再試或改於下方手動輸入對手網址。`
                : `合夥人搜尋額度已達今日上限（每日最多 ${rl.daily_limit} 次），請明日再試或改於下方手動輸入對手網址。`,
            rate_limit: partnerRateLimit,
          },
          429,
          { "Retry-After": String(rl.retryAfterSeconds) }
        );
      }
    }

    const isPartner = auth.role === "partner";
    const serperKey = typeof env?.SERPER_API_KEY === "string" ? env.SERPER_API_KEY.trim() : "";

    if (serperKey) {
      const serperRes = await searchCompetitorsViaSerper(query, serperKey, {
        fetchFn,
        excludeInfo,
        limit,
      });
      if (serperRes.ok) {
        return jsonResponse({
          ok: true,
          query,
          engine: "serper",
          needs_serper_key: false,
          degraded: false,
          notice: null,
          warning:
            serperRes.results.length === 0
              ? "未找到符合條件的獨立同業官網（已自動排除社群與黃頁目錄），建議換組更精準的地區＋服務關鍵字。"
              : null,
          filtered_out_count: serperRes.filteredOutCount,
          total: serperRes.results.length,
          results: serperRes.results,
          ...(partnerRateLimit ? { rate_limit: partnerRateLimit } : {}),
        });
      }

      // Serper 暫時異常時安全降級至 DuckDuckGo，不回傳 500
      const fallbackRes = await searchCompetitorsViaDuckDuckGo(query, {
        fetchFn,
        excludeInfo,
        limit,
      });
      return jsonResponse({
        ok: true,
        query,
        engine: "duckduckgo_fallback",
        needs_serper_key: false,
        degraded: true,
        notice: "主要搜尋服務暫時無法回應，已自動切換為免額度備用搜尋。",
        warning: fallbackRes.warning,
        filtered_out_count: fallbackRes.filteredOutCount,
        total: fallbackRes.results.length,
        results: fallbackRes.results,
        ...(partnerRateLimit ? { rate_limit: partnerRateLimit } : {}),
      });
    }

    // 未設定 SERPER_API_KEY：安全降級呼叫 DuckDuckGo HTML 公開搜尋
    const ddgRes = await searchCompetitorsViaDuckDuckGo(query, {
      fetchFn,
      excludeInfo,
      limit,
    });
    return jsonResponse({
      ok: true,
      query,
      engine: "duckduckgo_fallback",
      needs_serper_key: true,
      degraded: Boolean(ddgRes.degraded),
      notice: isPartner
        ? "目前使用免額度備用搜尋；若查無結果，可直接於下方手動貼上同業網址進行比對。"
        : "目前尚未設定 SERPER_API_KEY，已自動切換免 Key 備用搜尋；於 Cloudflare 設定 SERPER_API_KEY Secret 可啟用 Google 搜尋＋地圖商家官網加速。",
      warning:
        ddgRes.warning ||
        (ddgRes.results.length === 0
          ? "目前免 Key 備用搜尋未抓到符合條件的獨立同業官網，建議調整關鍵字或改於下方手動貼上對手網址。"
          : null),
      filtered_out_count: ddgRes.filteredOutCount,
      total: ddgRes.results.length,
      results: ddgRes.results,
      ...(partnerRateLimit ? { rate_limit: partnerRateLimit } : {}),
    });
  }

  // 6.9 geo-pay-1：站長專屬線上付款（建立付款單、作廢、重新產生連結、訂單清單）(/api/admin/pay/*)
  if (pathname === "/api/admin/pay" || pathname.startsWith("/api/admin/pay/")) {
    // 雙重縱深防禦：只有站長能碰付款單與訂單
    if (auth.role !== "admin") {
      return jsonResponse({ ok: false, code: "FORBIDDEN", error: "合夥人權限無法存取線上付款與訂單。" }, 403);
    }
    const paySubPath = pathname.slice("/api/admin/pay".length) || "/orders";
    try {
      return await handleAdminPay({ ...context, env }, paySubPath);
    } catch {
      return jsonResponse({ ok: false, code: "SERVER_ERROR", error: "線上付款功能暫時無法使用，請稍後再試。" }, 500);
    }
  }

  // 7. 站長專屬共通點數、VIP 單次測試鑰匙、直播密語、簽約夥伴分潤與真實心得審核 (/api/admin/points/*)
  if (pathname === "/api/admin/points" || pathname.startsWith("/api/admin/points/")) {
    // 雙重縱深防禦：合夥人權限 (role === "partner") 一律 403 Forbidden
    if (auth.role !== "admin") {
      return jsonResponse(
        {
          ok: false,
          code: "FORBIDDEN",
          error: "合夥人權限無法存取靈感點、VIP 測試碼、直播密語與分潤帳本。",
        },
        403
      );
    }

    const pointsHub =
      context?.pointsHub !== undefined
        ? context.pointsHub
        : createPointsHubClientFromEnv(env, { fetcher: fetchFn });
    if (!pointsHub) {
      return jsonResponse(
        {
          ok: false,
          code: "POINTS_HUB_NOT_CONFIGURED",
          error:
            "尚未設定共通點數帳本連線（POINTS_HUB Service Binding 或 POINTS_HUB_BASE_URL ＋ POINTS_HUB_SHARED_SECRET），請於 Cloudflare Workers 設定後即可啟用。",
        },
        503
      );
    }

    const subPath = pathname.slice("/api/admin/points".length).replace(/\/+$/, "") || "/overview";
    const monthParam = (reqUrl.searchParams.get("month") || "").trim();

    if (subPath === "/overview") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
      }
      const [overviewRes, vouchersRes, passphrasesRes, partnersRes, commissionsRes, reviewsRes] =
        await Promise.all([
          pointsHub.getAdminOverview({ month: monthParam }),
          pointsHub.listVouchers({ limit: 50 }),
          pointsHub.listPassphrases({ limit: 30 }),
          pointsHub.listPartners({ limit: 100 }),
          pointsHub.listCommissions({ month: monthParam }),
          pointsHub.listReviews({ status: reqUrl.searchParams.get("review_status") || "", limit: 50 }),
        ]);
      if (!overviewRes.ok) {
        return jsonResponse(
          { ok: false, code: overviewRes.error, error: overviewRes.message },
          overviewRes.status || 502
        );
      }
      return jsonResponse({
        ok: true,
        month: overviewRes.month,
        default_partner_rate_bps: DEFAULT_PARTNER_RATE_BPS,
        voucher_types: VIP_VOUCHER_TYPES,
        stats: overviewRes.stats || {},
        points_totals: overviewRes.points_totals || null,
        vouchers: vouchersRes.ok ? vouchersRes.vouchers || [] : [],
        passphrases: passphrasesRes.ok ? passphrasesRes.passphrases || [] : [],
        partners: partnersRes.ok ? partnersRes.partners || [] : [],
        commissions: commissionsRes.ok ? commissionsRes.commissions || [] : [],
        partner_summaries: commissionsRes.ok
          ? commissionsRes.partner_summaries || []
          : overviewRes.partner_summaries || [],
        reviews: reviewsRes.ok ? reviewsRes.reviews || [] : [],
      });
    }

    if (subPath === "/vouchers") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
      }
      const res = await pointsHub.listVouchers({
        status: reqUrl.searchParams.get("status") || "",
        limit: Number(reqUrl.searchParams.get("limit")) || 50,
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
      }
      return jsonResponse({ ok: true, vouchers: res.vouchers || [] });
    }

    if (subPath === "/vouchers/issue") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const b = parsed.data;
      const voucherType = typeof b.voucher_type === "string" ? b.voucher_type.trim() : "";
      const pointsAmount = Number.parseInt(String(b.points_amount ?? 0), 10) || 0;
      const recipientNote = clampText(b.recipient_note, 200);
      const expiresDays =
        b.expires_days === null
          ? null
          : Number.isFinite(Number(b.expires_days)) && Number(b.expires_days) > 0
            ? Math.floor(Number(b.expires_days))
            : 30;

      const res = await pointsHub.issueVoucher({
        voucherType,
        pointsAmount,
        recipientNote,
        issuedFromAdmin: "anangeo_admin",
        expiresDays,
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      const greetingMessage = buildVipGreetingMessage({
        voucherType: res.voucher?.voucher_type || voucherType,
        rawCode: res.raw_code,
        pointsAmount: res.voucher?.points_amount ?? pointsAmount,
        recipientNote,
      });
      return jsonResponse({
        ok: true,
        raw_code: res.raw_code,
        voucher: res.voucher,
        greeting_message: greetingMessage,
      });
    }

    if (subPath === "/vouchers/revoke") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const voucherId = String(parsed.data.voucher_id ?? parsed.data.id ?? "").trim();
      const res = await pointsHub.revokeVoucher({ voucherId });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({ ok: true, voucher: res.voucher });
    }

    if (subPath === "/passphrases") {
      if (request.method === "GET") {
        const res = await pointsHub.listPassphrases({
          limit: Number(reqUrl.searchParams.get("limit")) || 30,
        });
        if (!res.ok) {
          return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
        }
        return jsonResponse({ ok: true, passphrases: res.passphrases || [] });
      }
      if (request.method === "POST") {
        const parsed = await readJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
        }
        const b = parsed.data;
        const res = await pointsHub.createPassphrase({
          keyword: typeof b.keyword === "string" ? b.keyword.trim() : "",
          pointsReward: Number.parseInt(String(b.points_reward ?? 15), 10) || 15,
          maxClaims: Number.parseInt(String(b.max_claims ?? 200), 10) || 200,
          validHours: Number(b.valid_hours ?? 4) || 4,
          createdBy: "anangeo_admin",
        });
        if (!res.ok) {
          return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
        }
        return jsonResponse({ ok: true, passphrase: res.passphrase });
      }
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET 或 POST。" }, 405);
    }

    if (subPath === "/passphrases/close") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const passphraseId = String(parsed.data.passphrase_id ?? parsed.data.id ?? "").trim();
      const res = await pointsHub.closePassphrase({ passphraseId });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({ ok: true, passphrase: res.passphrase });
    }

    if (subPath === "/partners") {
      if (request.method === "GET") {
        const res = await pointsHub.listPartners({ limit: 100 });
        if (!res.ok) {
          return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
        }
        return jsonResponse({
          ok: true,
          default_partner_rate_bps: DEFAULT_PARTNER_RATE_BPS,
          partners: res.partners || [],
        });
      }
      if (request.method === "POST") {
        const parsed = await readJsonBody(request);
        if (!parsed.ok) {
          return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
        }
        const b = parsed.data;
        let rateBps = DEFAULT_PARTNER_RATE_BPS;
        if (b.partner_rate_bps !== undefined && b.partner_rate_bps !== null && b.partner_rate_bps !== "") {
          rateBps = Number.parseInt(String(b.partner_rate_bps), 10);
        } else if (b.partner_rate_pct !== undefined && b.partner_rate_pct !== null && b.partner_rate_pct !== "") {
          rateBps = Math.round(Number(b.partner_rate_pct) * 100);
        }
        const res = await pointsHub.upsertPartner({
          accountId: typeof b.account_id === "string" ? b.account_id.trim() : "",
          email: typeof b.email === "string" ? b.email.trim() : "",
          partnerStatus: typeof b.partner_status === "string" && b.partner_status.trim() ? b.partner_status.trim() : "active",
          partnerDisplayName: clampText(b.partner_display_name, 100),
          partnerRateBps: rateBps,
          partnerContactNote: clampText(b.partner_contact_note, 300),
          partnerLegacyShopCode: typeof b.partner_legacy_shop_code === "string" && b.partner_legacy_shop_code.trim()
            ? b.partner_legacy_shop_code.trim()
            : null,
        });
        if (!res.ok) {
          return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
        }
        return jsonResponse({ ok: true, partner: res.partner });
      }
      return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET 或 POST。" }, 405);
    }

    if (subPath === "/offline-deal") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const b = parsed.data;
      const buyerEmail = typeof b.buyer_email === "string" ? b.buyer_email.trim() : "";
      const orderSource = typeof b.order_source === "string" && b.order_source.trim() ? b.order_source.trim() : "geo_project";
      const orderRef =
        typeof b.order_ref === "string" && b.order_ref.trim()
          ? b.order_ref.trim().slice(0, 64)
          : `OFFLINE-${Date.now()}`;
      const grossCashTwd = Number.parseInt(String(b.gross_cash_twd ?? 0), 10);
      const directCostTwd = Math.max(0, Number.parseInt(String(b.direct_cost_twd ?? 0), 10) || 0);
      const refCodeOrShop = typeof b.ref_code_or_shop === "string" ? b.ref_code_or_shop.trim() : "";

      if (!buyerEmail) {
        return jsonResponse({ ok: false, code: "MISSING_BUYER_EMAIL", error: "請填寫客戶 Email。" }, 400);
      }
      if (!Number.isInteger(grossCashTwd) || grossCashTwd <= 0) {
        return jsonResponse({ ok: false, code: "INVALID_GROSS_CASH", error: "請填寫大於 0 的實收金額（NT$）。" }, 400);
      }

      const res = await pointsHub.settleOfflineDeal({
        buyerEmail,
        orderSource,
        orderRef,
        grossCashTwd,
        directCostTwd,
        refCodeOrShop,
        idempotencyKey: `offline:${orderSource}:${orderRef}`,
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({
        ok: true,
        settlement: {
          ...res,
          commission_twd: res.commission?.commission_twd ?? res.commission_twd ?? 0,
        },
      });
    }

    if (subPath === "/commissions") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
      }
      const res = await pointsHub.listCommissions({
        month: monthParam,
        partnerAccountId: reqUrl.searchParams.get("partner_account_id") || "",
        status: reqUrl.searchParams.get("status") || "",
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
      }
      return jsonResponse({
        ok: true,
        month: res.month,
        commissions: res.commissions || [],
        partner_summaries: res.partner_summaries || [],
      });
    }

    // ref-bind-1：每位夥伴綁了誰、各產品成交與應付分潤、待審的可疑綁定
    if (subPath === "/bindings") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
      }
      const res = await pointsHub.listReferralBindings({
        partnerAccountId: reqUrl.searchParams.get("partner_account_id") || "",
        flagged: true,
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
      }
      const partners = (res.partners || []).map((p) => ({
        ...p,
        products: (p.products || []).map((row) => ({
          ...row,
          product_label: GEO_HUB_SOURCE_LABELS[row.order_source] || row.order_source,
        })),
      }));
      return jsonResponse({
        ok: true,
        mode: res.mode,
        term_days: res.term_days,
        hold_days: res.hold_days,
        partners,
        flagged: res.flagged || [],
      });
    }

    if (subPath === "/bindings/review") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const res = await pointsHub.reviewReferralBinding({
        refereeAccountId: String(parsed.data.referee_account_id || "").trim(),
        decision: String(parsed.data.decision || "").trim(),
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({ ok: true, self_promo_flag: res.self_promo_flag, reactivated_orders: res.reactivated_orders || 0 });
    }

    // ref-bind-1：夥伴領現金前的驗證（手機＋本人銀行帳戶）。完整帳號只送去帳本做雜湊，不落在這裡。
    if (subPath === "/payout-profile") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const d = parsed.data;
      const res = await pointsHub.upsertPayoutProfile({
        partnerAccountId: String(d.partner_account_id || "").trim(),
        legalName: clampText(d.legal_name, 60),
        bankHolderName: clampText(d.bank_holder_name, 60),
        bankCode: clampText(d.bank_code, 8),
        bankAccount: clampText(d.bank_account, 24),
        phone: clampText(d.phone, 20),
        phoneVerified: d.phone_verified === true,
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({ ok: true, profile: res.profile });
    }

    if (subPath === "/commissions/mark-paid") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const commissionId = String(parsed.data.commission_id ?? parsed.data.id ?? "").trim();
      const payoutNote = clampText(parsed.data.payout_note, 200);
      const res = await pointsHub.markCommissionPaid({ commissionId, payoutNote });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({ ok: true, idempotent: Boolean(res.idempotent), commission: res.commission });
    }

    if (subPath === "/commissions-csv") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
      }
      const res = await pointsHub.exportCommissionsCsv({
        month: monthParam,
        partnerAccountId: reqUrl.searchParams.get("partner_account_id") || "",
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
      }
      const filenameMonth = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 7);
      return new Response(res.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition":
            res.contentDisposition || `attachment; filename="partner-commissions-${filenameMonth}.csv"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (subPath === "/reviews") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET。" }, 405);
      }
      const res = await pointsHub.listReviews({
        status: reqUrl.searchParams.get("status") || "",
        limit: Number(reqUrl.searchParams.get("limit")) || 50,
      });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 502);
      }
      return jsonResponse({ ok: true, reviews: res.reviews || [] });
    }

    if (subPath === "/reviews/approve") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 POST。" }, 405);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, parsed.status);
      }
      const reviewId = String(parsed.data.review_id ?? parsed.data.id ?? "").trim();
      const reviewerNote = clampText(parsed.data.reviewer_note, 200);
      const res = await pointsHub.approveReview({ reviewId, reviewerNote });
      if (!res.ok) {
        return jsonResponse({ ok: false, code: res.error, error: res.message }, res.status || 400);
      }
      return jsonResponse({
        ok: true,
        points_awarded: res.points_awarded ?? 0,
        capped_monthly: Boolean(res.capped_monthly),
        review: res.review,
      });
    }

    return jsonResponse({ ok: false, code: "NOT_FOUND", error: "找不到對應的點數管理 API 路徑。" }, 404);
  }

  return jsonResponse({ ok: false, code: "NOT_FOUND", error: "找不到對應的雲端後台 API 路徑。" }, 404);
}
