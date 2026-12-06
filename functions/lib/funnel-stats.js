/**
 * GEO 官網諮詢（/api/lead）與成交（geo_pay_orders）去重彙整唯讀端點 (`functions/lib/funnel-stats.js`，單號 fs-08)
 *
 * POST /api/funnel/stats（只收 geo_weekly_monitor 有效 HMAC 簽章）
 * - 嚴格唯讀（僅 SELECT / PRAGMA），只讀最小必要欄位；客戶姓名、聯絡方式、備註、店名一律不讀也不輸出。
 * - Email 正規化與 anan-points-hub / cccnan.art 100% 一致（含 Gmail 去點號與 +tag），並以 FUNNEL_HASH_SALT 單向雜湊。
 * - 若設定 points-hub，透過 /v1/accounts/summary?email=... 歸併跨管道同一 account_id（對外一律單向雜湊）。
 * - 成交排除 is_stage=1 與管理員／測試帳，退款（refunded_at 或非 paid 狀態）自動標記並由成交淨數扣除。
 * - 自報來源一律收斂至安全列舉白名單，絕不原樣回傳自由輸入文字（杜絕個資外洩）。
 */

import { sha256Hex, verifyFunnelRequest } from "./funnel-auth.js";
import { createPointsHubClientFromEnv } from "./points-hub-client.js";

export const DEFAULT_ENTITY_ID = "anan-geo";
const MAX_WINDOW_DAYS = 90;
const TAIPEI_OFFSET_SEC = 8 * 3600;
const DEFAULT_MAX_HUB_LOOKUPS = 500;
const MAX_ALLOWED_HUB_LOOKUPS = 500;
const HUB_CONCURRENCY = 10;
const HUB_TIMEOUT_MS = 2500;
const REQUIRED_TABLES = ["leads", "geo_pay_orders"];
// geo_pay_orders.refunded_at 為 ref-bind-1 退款依據必要欄位；self_reported_source 尚未納入 geo-pay.js 主 schema，屬可選欄位。
const REQUIRED_ORDER_COLUMNS = ["id", "buyer_email", "status", "is_stage", "paid_at", "refunded_at"];

export class FunnelSchemaError extends Error {
  constructor(reason = "missing_required_schema") {
    super(reason);
    this.name = "FunnelSchemaError";
    this.reason = reason;
  }
}

function resolveMaxHubLookups(env) {
  const raw = env?.FUNNEL_MAX_HUB_LOOKUPS;
  if (raw === undefined || raw === null || String(raw).trim() === "") return DEFAULT_MAX_HUB_LOOKUPS;
  const n = Number(String(raw).trim());
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_ALLOWED_HUB_LOOKUPS) return DEFAULT_MAX_HUB_LOOKUPS;
  return n;
}

function classifyHubLookupResult(res) {
  if (res?.ok === true && typeof res?.account?.id === "string" && res.account.id.trim()) {
    return { state: "resolved", accountId: res.account.id.trim() };
  }
  const code = String(res?.error || res?.code || "").trim().toUpperCase();
  if (res?.ok === false && res?.status === 404 && (code === "ACCOUNT_NOT_FOUND" || res?.found === false)) {
    return { state: "unbound", accountId: null };
  }
  return { state: "failed", accountId: null };
}
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ENTITY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ALLOWED_BODY_KEYS = new Set(["entity_id", "brand_id", "from_date", "to_date", "window_days"]);

const SEARCH_OR_AI_SOURCES = new Set([
  "google",
  "chatgpt",
  "gemini",
  "perplexity",
  "claude",
  "grok",
  "search_or_ai",
]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export function normalizeEmail(raw) {
  if (typeof raw !== "string") return "";
  const e = raw.trim().toLowerCase();
  if (!e || /\s/.test(e)) return "";
  const at = e.indexOf("@");
  if (at <= 0 || at !== e.lastIndexOf("@")) return "";
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  if (!local || !domain || !domain.includes(".") || domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) {
    return "";
  }
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.split("+", 1)[0].replaceAll(".", "");
    domain = "gmail.com";
  }
  if (!local) return "";
  return `${local}@${domain}`;
}

export function normalizeSelfReportedSource(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("chatgpt") || s.includes("openai")) return "chatgpt";
  if (s.includes("perplexity")) return "perplexity";
  if (s.includes("gemini")) return "gemini";
  if (s.includes("claude")) return "claude";
  if (s.includes("grok")) return "grok";
  if (s.includes("google") || s.includes("搜尋") || s.includes("search") || s === "seo" || s === "geo") return "google";
  if (s.includes("助理") || s.includes("ai推薦") || s.includes("ai_assistant") || s === "search_or_ai" || s === "ai") {
    return "search_or_ai";
  }
  if (s.includes("threads") || s.includes("脆")) return "threads";
  if (s.includes("facebook") || s === "fb" || s.includes("臉書")) return "facebook";
  if (s.includes("instagram") || s === "ig") return "instagram";
  if (s.includes("youtube") || s === "yt") return "youtube";
  if (s.includes("line")) return "line";
  if (s.includes("朋友") || s.includes("介紹") || s.includes("推薦") || s.includes("friend") || s.includes("referral")) {
    return "friend";
  }
  return "other";
}

export function isSearchOrAiSource(tag) {
  return typeof tag === "string" && SEARCH_OR_AI_SOURCES.has(tag);
}

function parseCalendarDate(str) {
  if (typeof str !== "string") return null;
  const m = DATE_RE.exec(str.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return {
    str: `${m[1]}-${m[2]}-${m[3]}`,
    startSec: Math.floor(dt.getTime() / 1000) - TAIPEI_OFFSET_SEC,
    nextDayStartSec: Math.floor(Date.UTC(y, mo - 1, d + 1) / 1000) - TAIPEI_OFFSET_SEC,
  };
}

export function parseFunnelRange(rawBody, defaultEntityId = DEFAULT_ENTITY_ID) {
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(rawBody));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  for (const key of Object.keys(data)) {
    if (!ALLOWED_BODY_KEYS.has(key)) return null;
  }
  const from = parseCalendarDate(data.from_date);
  const to = parseCalendarDate(data.to_date);
  if (!from || !to || from.startSec > to.startSec) return null;

  const spanDays = Math.round((to.nextDayStartSec - from.startSec) / 86400);
  if (spanDays < 1 || spanDays > MAX_WINDOW_DAYS) return null;

  let windowDays = spanDays;
  if (data.window_days !== undefined) {
    if (!Number.isSafeInteger(data.window_days) || data.window_days < 1 || data.window_days > MAX_WINDOW_DAYS) {
      return null;
    }
    windowDays = data.window_days;
  }

  let entityId = defaultEntityId;
  if (data.entity_id !== undefined) {
    if (typeof data.entity_id !== "string" || !ENTITY_RE.test(data.entity_id.trim())) return null;
    entityId = data.entity_id.trim();
  }

  if (data.brand_id !== undefined && (typeof data.brand_id !== "string" || !ENTITY_RE.test(data.brand_id.trim()))) {
    return null;
  }

  return {
    entityId,
    fromDate: from.str,
    toDate: to.str,
    fromSec: from.startSec,
    toSec: to.nextDayStartSec,
    windowDays,
  };
}

function buildExcludedEmails(env) {
  const out = new Set();
  for (const raw of [env?.ADMIN_NOTIFY_EMAIL, env?.ADMIN_EMAIL, env?.FUNNEL_EXCLUDE_EMAILS]) {
    for (const part of String(raw || "").split(",")) {
      const norm = normalizeEmail(part);
      if (norm) out.add(norm);
    }
  }
  return out;
}

function isExcludedEmail(emailNorm, excludedSet) {
  if (!emailNorm) return true;
  if (excludedSet.has(emailNorm)) return true;
  const domain = emailNorm.slice(emailNorm.lastIndexOf("@") + 1);
  return domain.endsWith(".invalid") || domain.endsWith(".test");
}

function extractLeadSelfSource(summaryJson) {
  if (typeof summaryJson !== "string" || !summaryJson.trim()) return null;
  try {
    const obj = JSON.parse(summaryJson);
    if (!obj || typeof obj !== "object") return null;
    return normalizeSelfReportedSource(obj.self_reported_source ?? obj.heard_from ?? obj.how_found ?? null);
  } catch {
    return null;
  }
}

async function resolvePointsAccountIds(emails, env) {
  const map = new Map();
  const maxLookups = resolveMaxHubLookups(env);
  const client = createPointsHubClientFromEnv(env, { timeoutMs: HUB_TIMEOUT_MS });
  if (!client) {
    return {
      accountMap: map,
      resolution: {
        complete: false,
        status: "incomplete",
        reason: "points_hub_not_configured",
        hub_configured: false,
        max_lookups: maxLookups,
        total_identities: emails.length,
        looked_up_count: 0,
        resolved_count: 0,
        unbound_count: 0,
        failed_count: 0,
        skipped_count: emails.length,
      },
    };
  }

  const targets = emails.slice(0, maxLookups);
  const skippedCount = Math.max(0, emails.length - targets.length);
  let resolvedCount = 0;
  let unboundCount = 0;
  let failedCount = 0;

  for (let i = 0; i < targets.length; i += HUB_CONCURRENCY) {
    const batch = targets.slice(i, i + HUB_CONCURRENCY);
    await Promise.all(
      batch.map(async (emailNorm) => {
        try {
          const res = await client.getAccountSummary({ email: emailNorm });
          const cls = classifyHubLookupResult(res);
          if (cls.state === "resolved") {
            map.set(emailNorm, cls.accountId);
            resolvedCount += 1;
          } else if (cls.state === "unbound") {
            unboundCount += 1;
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      })
    );
  }

  const reason =
    failedCount > 0
      ? "points_hub_lookup_failed"
      : skippedCount > 0
        ? "hub_lookup_limit_exceeded"
        : null;
  const complete = failedCount === 0 && skippedCount === 0;
  return {
    accountMap: map,
    resolution: {
      complete,
      status: complete ? "complete" : "incomplete",
      reason,
      hub_configured: true,
      max_lookups: maxLookups,
      total_identities: emails.length,
      looked_up_count: targets.length,
      resolved_count: resolvedCount,
      unbound_count: unboundCount,
      failed_count: failedCount,
      skipped_count: skippedCount,
    },
  };
}

export async function readGeoFunnelStats(db, env, range, salt) {
  const tablesRes = await db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name IN ('leads', 'geo_pay_orders')`
    )
    .all();
  const tables = new Set((tablesRes?.results || []).map((r) => r.name));
  for (const requiredTable of REQUIRED_TABLES) {
    if (!tables.has(requiredTable)) {
      throw new FunnelSchemaError("missing_required_table");
    }
  }

  const infoRes = await db.prepare("PRAGMA table_info(geo_pay_orders)").all();
  const cols = new Set((infoRes?.results || []).map((r) => r.name));
  for (const requiredCol of REQUIRED_ORDER_COLUMNS) {
    if (!cols.has(requiredCol)) {
      throw new FunnelSchemaError("missing_required_column");
    }
  }

  const excludedEmails = buildExcludedEmails(env);

  // 1. 讀取 L3 留單諮詢（leads）
  const leadByEmail = new Map(); // emailNorm -> { selfReportedSource }
  const leadsRes = await db
    .prepare(
      `SELECT email, summary_json
       FROM leads
       WHERE CAST(strftime('%s', created_at) AS INTEGER) >= ?1
         AND CAST(strftime('%s', created_at) AS INTEGER) < ?2`
    )
    .bind(range.fromSec, range.toSec)
    .all();
  for (const row of leadsRes?.results || []) {
    const emailNorm = normalizeEmail(row?.email);
    if (isExcludedEmail(emailNorm, excludedEmails)) continue;
    const src = extractLeadSelfSource(row?.summary_json);
    const prev = leadByEmail.get(emailNorm);
    if (!prev) {
      leadByEmail.set(emailNorm, { selfReportedSource: src });
    } else if (!isSearchOrAiSource(prev.selfReportedSource) && (isSearchOrAiSource(src) || (!prev.selfReportedSource && src))) {
      prev.selfReportedSource = src;
    }
  }

  // 2. 讀取 L4 成交（geo_pay_orders）；refunded_at 為必要欄位，self_reported_source 為可選欄位
  const rawOrders = [];
  const sourceExpr = cols.has("self_reported_source") ? "self_reported_source" : "NULL AS self_reported_source";

  const ordersRes = await db
    .prepare(
      `SELECT id, buyer_email, status, is_stage, paid_at, refunded_at, ${sourceExpr}
       FROM geo_pay_orders
       WHERE is_stage = 0
         AND paid_at IS NOT NULL
         AND paid_at >= ?1
         AND paid_at < ?2
         AND status IN ('paid', 'refunded', 'cancelled', 'canceled', 'void', 'voided')`
    )
    .bind(range.fromSec, range.toSec)
    .all();

  for (const row of ordersRes?.results || []) {
    const orderIdRaw = typeof row?.id === "string" ? row.id.trim() : "";
    if (!orderIdRaw) continue;
    const emailNorm = normalizeEmail(row?.buyer_email);
    if (emailNorm && isExcludedEmail(emailNorm, excludedEmails)) continue;
    const status = String(row?.status || "").trim().toLowerCase();
    const refunded = Boolean(row?.refunded_at) || status !== "paid";
    rawOrders.push({
      orderIdRaw,
      emailNorm,
      refunded,
      selfReportedSource: normalizeSelfReportedSource(row?.self_reported_source),
    });
  }

  // 3. 彙整所有需查詢 points-hub 的不重複 Email
  const allEmailsSet = new Set(leadByEmail.keys());
  for (const o of rawOrders) {
    if (o.emailNorm) allEmailsSet.add(o.emailNorm);
  }
  const { accountMap, resolution } = await resolvePointsAccountIds([...allEmailsSet].sort(), env);

  // 4. 雜湊並去重 L3 inquiries
  const inquiryMap = new Map();
  for (const [emailNorm, info] of leadByEmail.entries()) {
    const rawAcct = accountMap.get(emailNorm) || null;
    const anchor = rawAcct ? `acct:${rawAcct}` : `email:${emailNorm}`;
    const actorHash = await sha256Hex(`${salt}|${range.entityId}|${anchor}`);
    const accountId = rawAcct
      ? `acct_${(await sha256Hex(`${salt}|acct|${range.entityId}|${rawAcct}`)).slice(0, 32)}`
      : null;
    const dedupKey = accountId || actorHash;
    const prev = inquiryMap.get(dedupKey);
    if (!prev) {
      inquiryMap.set(dedupKey, {
        actor_hash: actorHash,
        account_id: accountId,
        self_reported_source: info.selfReportedSource,
      });
    } else if (!isSearchOrAiSource(prev.self_reported_source) && isSearchOrAiSource(info.selfReportedSource)) {
      prev.self_reported_source = info.selfReportedSource;
    }
  }
  const inquiries = [...inquiryMap.values()].sort((a, b) => (a.actor_hash < b.actor_hash ? -1 : 1));

  // 5. 雜湊並去重 L4 deals（以唯一 order_id 計單、退款標記 refunded:true 並從淨數扣除）
  const dealMap = new Map();
  for (const o of rawOrders) {
    const orderId = `ord_${(await sha256Hex(`${salt}|order|${range.entityId}|${o.orderIdRaw}`)).slice(0, 32)}`;
    const rawAcct = o.emailNorm ? accountMap.get(o.emailNorm) || null : null;
    const anchor = rawAcct
      ? `acct:${rawAcct}`
      : o.emailNorm
        ? `email:${o.emailNorm}`
        : `order:${o.orderIdRaw}`;
    const actorHash = await sha256Hex(`${salt}|${range.entityId}|${anchor}`);
    const accountId = rawAcct
      ? `acct_${(await sha256Hex(`${salt}|acct|${range.entityId}|${rawAcct}`)).slice(0, 32)}`
      : null;
    const leadSrc = o.emailNorm ? leadByEmail.get(o.emailNorm)?.selfReportedSource || null : null;
    const selfSrc = o.selfReportedSource || leadSrc;
    const prev = dealMap.get(orderId);
    if (!prev) {
      dealMap.set(orderId, {
        order_id: orderId,
        actor_hash: actorHash,
        account_id: accountId,
        refunded: o.refunded,
        self_reported_source: selfSrc,
      });
    } else {
      if (o.refunded) prev.refunded = true;
      if (!isSearchOrAiSource(prev.self_reported_source) && isSearchOrAiSource(selfSrc)) {
        prev.self_reported_source = selfSrc;
      }
    }
  }
  const deals = [...dealMap.values()].sort((a, b) => (a.order_id < b.order_id ? -1 : 1));

  const validDeals = deals.filter((d) => !d.refunded);
  const validBuyerKeys = new Set(validDeals.map((d) => d.account_id || d.actor_hash));

  return {
    ok: true,
    source: "geo_site",
    entity_id: range.entityId,
    from_date: range.fromDate,
    to_date: range.toDate,
    window_days: range.windowDays,
    dedup_complete: resolution.complete,
    identity_resolution: resolution,
    inquiries,
    deals,
    inquiries_count: inquiries.length,
    deals_count: validDeals.length,
    deal_buyers_count: validBuyerKeys.size,
    self_reported_search_inquiries: inquiries.filter((x) => isSearchOrAiSource(x.self_reported_source)).length,
    self_reported_search_deals: validDeals.filter((x) => isSearchOrAiSource(x.self_reported_source)).length,
  };
}

export async function handleFunnelStatsRequest(request, env, nowMs = Date.now()) {
  const log = (event, reason) => console.error(JSON.stringify({ event, source: "geo", reason }));

  const auth = await verifyFunnelRequest(request, env, Math.floor(nowMs / 1000));
  if (!auth.ok) {
    log("funnel_auth_failed", auth.reason);
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const range = parseFunnelRange(auth.rawBody, DEFAULT_ENTITY_ID);
  if (!range) {
    return jsonResponse({ ok: false, error: "invalid_range" }, 400);
  }

  if (!env?.DB) {
    log("funnel_read_failed", "no_db");
    return jsonResponse({ ok: false, error: "unavailable" }, 500);
  }

  try {
    const body = await readGeoFunnelStats(env.DB, env, range, auth.salt);
    return jsonResponse(body, 200);
  } catch (err) {
    if (err instanceof FunnelSchemaError) {
      log("funnel_schema_incomplete", err.reason);
      return jsonResponse({ ok: false, error: "schema_unavailable" }, 503);
    }
    log("funnel_read_failed", "query_failed");
    return jsonResponse({ ok: false, error: "unavailable" }, 500);
  }
}
