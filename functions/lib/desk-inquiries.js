// geo-desk-10（gd-10）：接諮詢來源統計，產出工作台「詢問來源」這一格。
//
// 資料來源是 fs-08 的唯讀統計輸出（POST /api/funnel/stats 回傳的 JSON）。
// 那份輸出已在來源端做過身分去重，並帶自報來源；本模組只吃結果，
// 不連資料庫、不寫檔、不連網，可在 Workers 執行。
//
// 用法：
//   import { buildInquiriesCell } from "./desk-inquiries.js";
//   desk.cells.inquiries = buildInquiriesCell({ stats, tenantSlug: "showdou-spa" });
//
// 規則：
//   1. 未接通（沒有統計、ok 不為 true）一律 N/A，不填 0、不列來源。
//   2. 只認 30 天區間；不是 30 天或去重未完成，先 N/A，不拿別的區間冒充。
//   3. 同一身分（account_id 優先，其次 actor_hash）只算一次。
//   4. 自報來源明細合計等於 count_30d；沒有來源的歸「未說明」。
//   5. 別家店的統計不顯示，避免混入與外洩。

export const INQUIRIES_WINDOW_DAYS = 30;

export const UNKNOWN_SOURCE_LABEL = "未說明";

// 對外標籤；不寫禁字。同一個對外標籤可對應多個來源代碼。
export const INQUIRY_SOURCE_LABELS = Object.freeze({
  ai_assistant: "問答工具（ChatGPT／Gemini 等）",
  google_search: "Google 搜尋",
  google_maps: "Google 地圖",
  social: "Threads／IG／FB",
  youtube: "YouTube",
  friend: "親友介紹",
  other: "其他（自填）",
});

// 來源代碼 → 對外標籤。未知但非空的代碼歸「其他（自填）」。
const CODE_TO_LABEL = new Map([
  ["ai_assistant", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["chatgpt", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["gemini", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["perplexity", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["claude", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["grok", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["search_or_ai", INQUIRY_SOURCE_LABELS.ai_assistant],
  ["google_search", INQUIRY_SOURCE_LABELS.google_search],
  ["google", INQUIRY_SOURCE_LABELS.google_search],
  ["google_maps", INQUIRY_SOURCE_LABELS.google_maps],
  ["social", INQUIRY_SOURCE_LABELS.social],
  ["youtube", INQUIRY_SOURCE_LABELS.youtube],
  ["friend", INQUIRY_SOURCE_LABELS.friend],
  ["other", INQUIRY_SOURCE_LABELS.other],
]);

// 固定顯示順序：同名次時不因輸入順序而跳動；「未說明」永遠排最後。
const LABEL_ORDER = new Map(
  [
    INQUIRY_SOURCE_LABELS.ai_assistant,
    INQUIRY_SOURCE_LABELS.google_search,
    INQUIRY_SOURCE_LABELS.google_maps,
    INQUIRY_SOURCE_LABELS.social,
    INQUIRY_SOURCE_LABELS.youtube,
    INQUIRY_SOURCE_LABELS.friend,
    INQUIRY_SOURCE_LABELS.other,
    UNKNOWN_SOURCE_LABEL,
  ].map((label, index) => [label, index]),
);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim().length > 0;

function na(note) {
  return { label: "詢問來源", status: "na", note };
}

function labelOf(code) {
  const key = isText(code) ? code.trim().toLowerCase() : "";
  if (!key) return UNKNOWN_SOURCE_LABEL;
  return CODE_TO_LABEL.get(key) || INQUIRY_SOURCE_LABELS.other;
}

function identityOf(item) {
  if (!isObject(item)) return "";
  if (isText(item.account_id)) return `acct:${item.account_id.trim()}`;
  if (isText(item.actor_hash)) return `hash:${item.actor_hash.trim()}`;
  return "";
}

function sortedSources(counts) {
  const known = [...counts.entries()].filter(([label]) => label !== UNKNOWN_SOURCE_LABEL);
  known.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return (LABEL_ORDER.get(a[0]) ?? 99) - (LABEL_ORDER.get(b[0]) ?? 99);
  });
  const sources = known.map(([name, count]) => ({ name, count }));
  const unknown = counts.get(UNKNOWN_SOURCE_LABEL);
  if (unknown) sources.push({ name: UNKNOWN_SOURCE_LABEL, count: unknown });
  return sources;
}

/**
 * 讀 fs-08 的諮詢統計，產出 desk.json 的「詢問來源」。
 *
 * @param {{stats?: unknown, tenantSlug?: string}} opts
 * @returns {{label: string, status: string, count_30d?: number, sources?: Array<{name: string, count: number}>, note?: string}}
 */
export function buildInquiriesCell({ stats, tenantSlug } = {}) {
  if (!isObject(stats) || stats.ok !== true) {
    return na("尚未接通詢問資料，先顯示 N/A，不填 0。");
  }

  const want = isText(tenantSlug) ? tenantSlug.trim().toLowerCase() : "";
  const entity = isText(stats.entity_id) ? stats.entity_id.trim().toLowerCase() : "";
  if (want && entity && want !== entity) {
    return na("這份詢問資料不是本店，先不顯示。");
  }

  const windowDays = stats.window_days;
  if (windowDays !== INQUIRIES_WINDOW_DAYS) {
    const shown = Number.isFinite(windowDays) ? `${windowDays} 天` : "未標示";
    return na(`統計區間不是 ${INQUIRIES_WINDOW_DAYS} 天（目前 ${shown}），先不顯示。`);
  }

  if (
    stats.dedup_complete === false ||
    (isObject(stats.identity_resolution) && stats.identity_resolution.complete === false)
  ) {
    return na("詢問身分去重尚未完成，先不顯示數字。");
  }

  // 同一身分只留一筆；重複出現時以第一個有來源的為準。
  const byIdentity = new Map();
  const rows = Array.isArray(stats.inquiries) ? stats.inquiries : [];
  for (const item of rows) {
    const id = identityOf(item);
    if (!id) continue;
    const code = isText(item.self_reported_source) ? item.self_reported_source.trim() : "";
    const prev = byIdentity.get(id);
    if (prev === undefined) byIdentity.set(id, code);
    else if (!prev && code) byIdentity.set(id, code);
  }

  const count = byIdentity.size;
  if (count === 0) {
    return na("已接通，近 30 天 0 筆詢問；先顯示 N/A，不填 0。");
  }

  const counts = new Map();
  for (const code of byIdentity.values()) {
    const label = labelOf(code);
    counts.set(label, (counts.get(label) || 0) + 1);
  }

  return {
    label: "詢問來源",
    status: "connected",
    count_30d: count,
    sources: sortedSources(counts),
  };
}
