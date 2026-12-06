// geo-desk-3（gd-03）：讀發布台帳，產出工作台「寫了什麼」這一格。
//
// 台帳來源是 relay 的 publish_deliveries，由 fs-07 的
// scripts/export_publish_ledger.mjs 以唯讀方式匯出成「發布台帳.json」。
// 本模組只吃那份 JSON，不連資料庫、不寫檔、不連網，可在 Workers 執行。
//
// 用法：
//   import { buildPublishedCell } from "./desk-published.js";
//   const { cell, skipped } = buildPublishedCell({ ledger, tenantSlug: "showdou-spa" });
//   desk.cells.published = cell;
//
// 規則：
//   1. 只列 status 為 published 或 replied_correction 的項目。
//   2. 只列 tenant_slug 與呼叫端相同的項目，避免別家店混入。
//   3. 壞連結不列：沒有網址、不是 http(s)、url_http_status 為 0 或 >=400。
//   4. 同平台多篇合成一列，取最新一篇的標題／網址／日期，並記 count。

import { SOURCE_TYPES } from "./desk-contract.js";

export const PUBLISHED_PLATFORM_LABELS = Object.freeze({
  website: "官網",
  threads: "Threads",
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X",
  linkedin: "LinkedIn",
  gbp: "商家動態",
});

export const PUBLISHED_PLATFORMS = Object.freeze(Object.keys(PUBLISHED_PLATFORM_LABELS));

const PLATFORM_ORDER = new Map(PUBLISHED_PLATFORMS.map((p, i) => [p, i]));
const LIVE_STATUSES = new Set(["published", "replied_correction"]);
const EMPTY_NOTE = "本週台帳沒有可列的已發布項目。";

const isText = (v) => typeof v === "string" && v.trim().length > 0;
const URL_RE = /^https?:\/\/\S+$/i;

function textOr(v, fallback = "") {
  return isText(v) ? v.trim() : fallback;
}

// 平台別名對齊 relay 的 normalizeDeliveryPlatform()，未知平台回 null。
export function normalizePublishedPlatform(platform) {
  const key = String(platform || "").trim().toLowerCase();
  if (key === "fb") return "facebook";
  if (key === "ig") return "instagram";
  if (key === "blog" || key === "site" || key === "web") return "website";
  if (key === "google_business" || key === "google_business_profile") return "gbp";
  return PLATFORM_ORDER.has(key) ? key : null;
}

function pickUrl(item) {
  return textOr(item.url) || textOr(item.canonical_url) || textOr(item.permalink);
}

function urlProblem(item) {
  const url = pickUrl(item);
  if (!url) return "no_url";
  if (!URL_RE.test(url)) return "bad_url";
  const status = item.url_http_status;
  if (status !== undefined && status !== null && status !== "") {
    const n = Number(status);
    if (!Number.isFinite(n) || n === 0 || n >= 400) return "http_error";
  }
  return null;
}

// 台帳的 published_at 可能是日期或帶時間；一律輸出 YYYY-MM-DD，解析不了就略過。
function dateOnly(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const head = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (head && !Number.isNaN(Date.parse(head[1]))) return head[1];
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function timeOf(item) {
  for (const field of ["published_at", "updated_at", "created_at"]) {
    const value = item && item[field];
    if (!value) continue;
    const ms = Date.parse(String(value));
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

function pickSourceType(item) {
  const given = textOr(item.source_type);
  return SOURCE_TYPES.includes(given) ? given : "品牌自己說";
}

function toItem(platform, group) {
  const latest = group.slice().sort((a, b) => {
    const diff = timeOf(b) - timeOf(a);
    if (diff !== 0) return diff;
    return String(b.id || "").localeCompare(String(a.id || ""));
  })[0];
  const label = PUBLISHED_PLATFORM_LABELS[platform];
  const title = textOr(latest.title) || textOr(latest.summary) || `${label}發布`;

  const item = {
    channel: label,
    platform,
    title,
    url: pickUrl(latest),
    source_type: pickSourceType(latest),
    count: group.length,
  };
  const publishedAt = dateOnly(latest.published_at);
  if (publishedAt) item.published_at = publishedAt;
  return item;
}

/**
 * 讀一份發布台帳（fs-07 匯出的 JSON），產出 desk.json 的「寫了什麼」。
 *
 * @param {{ledger?: unknown, tenantSlug?: string}} opts
 * @returns {{
 *   cell: {label: string, items: Array<object>, note?: string},
 *   skipped: Array<{id: string, platform: string, reason: string}>,
 *   counts: Record<string, number>
 * }}
 */
export function buildPublishedCell({ ledger, tenantSlug } = {}) {
  const tenant = textOr(tenantSlug);
  const items = ledger && Array.isArray(ledger.items) ? ledger.items : [];
  const groups = new Map();
  const skipped = [];

  for (const raw of items) {
    if (!raw || typeof raw !== "object") {
      skipped.push({ id: "", platform: "", reason: "not_object" });
      continue;
    }
    const id = textOr(raw.id);
    const platform = normalizePublishedPlatform(raw.platform);
    if (!platform) {
      skipped.push({ id, platform: textOr(raw.platform), reason: "unknown_platform" });
      continue;
    }
    if (tenant && textOr(raw.tenant_slug).toLowerCase() !== tenant.toLowerCase()) {
      skipped.push({ id, platform, reason: "other_tenant" });
      continue;
    }
    const status = textOr(raw.status).toLowerCase() || "draft";
    if (!LIVE_STATUSES.has(status)) {
      skipped.push({ id, platform, reason: `status:${status}` });
      continue;
    }
    const problem = urlProblem(raw);
    if (problem) {
      skipped.push({ id, platform, reason: problem });
      continue;
    }
    if (!groups.has(platform)) groups.set(platform, []);
    groups.get(platform).push(raw);
  }

  const cellItems = [];
  const counts = {};
  for (const platform of PUBLISHED_PLATFORMS) {
    const group = groups.get(platform);
    if (!group || group.length === 0) continue;
    cellItems.push(toItem(platform, group));
    counts[platform] = group.length;
  }

  const cell = { label: "寫了什麼", items: cellItems };
  if (cellItems.length === 0) cell.note = EMPTY_NOTE;

  return { cell, skipped, counts };
}
