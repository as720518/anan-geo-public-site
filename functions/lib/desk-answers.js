// geo-desk-2（gd-02）：把每週監測結果整理成工作台「回答變化」那一格。
//
// 規則：
// - 同週 × 同平台 × 同題只算一次，取該題最高層級（L2 推薦 > L1 提及 > 無）。
// - L1 提及＝有提及（含被推薦）；L2 推薦＝明確被列入推薦。
// - 只比本週與上週「共同」的去重題目；兩週題數不同時在 note 說明。
// - 任一邊缺資料就整格 N/A（status: "na"），不填 0 假裝有量。
//
// 用法：
//   import { buildAnswersCell } from "./desk-answers.js";
//   desk.cells.answers = buildAnswersCell({ current, previous, brandId: "showdou" });

export const DEDUPE_RULE = "同週×平台×題去重";

export const TIER_ORDER = { none: 0, mention: 1, recommendation: 2 };

const TIERS = new Set(Object.keys(TIER_ORDER));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 與 anan-geo-workbench/scripts/weekly_monitor.py 的降級規則對齊（舊 raw 沒有 tier 時用）。
const NON_RECOMMENDATION_CUE_RE =
  /(?:未列入推薦|不列入推薦|暫不列入推薦|不在推薦名單|並非推薦|不是推薦|僅順帶提到|順便一提|僅供參考但不推薦|暫不推薦|不建議選擇)/;
const POSITIVE_REC_CUE_RE =
  /(?:推薦|首選|可以找|不妨考慮|適合|方案|提供|快速版|手作|預約|NT\$|\$\d|官方\s*LINE|@[a-z0-9_]{4,})/i;
const NUMBERED_LIST_RE = /^(?:#{1,4}\s*|\*\*\s*)?\d+[\.、\)]\s+/m;

/**
 * 單則回答的漏斗層級。
 * 新 raw 直接有 tier 就用；舊 raw 依 mentioned／rank／branded_prompt 等欄位回推，
 * 規則對齊 weekly_monitor.py 的 classify_answer_tier，避免把舊資料全算成「無」。
 * @param {object} entry
 * @returns {"none"|"mention"|"recommendation"}
 */
export function classifyEntryTier(entry) {
  if (entry && TIERS.has(entry.tier)) return entry.tier;
  if (!entry || entry.ok === false || entry.brand_not_found) return "none";

  const mentioned = Boolean(entry.mentioned);
  const ownSiteCited = Boolean(entry.own_site_cited);
  if (!mentioned && !ownSiteCited) return "none";

  const branded = Boolean(entry.branded_prompt);
  const factErrors = Array.isArray(entry.fact_errors) ? entry.fact_errors : [];
  if (branded || !mentioned || factErrors.length > 0) return "mention";

  const text = String(entry.response_text || "");
  let listedRank = entry.listed_rank;
  if ((listedRank === null || listedRank === undefined) && NUMBERED_LIST_RE.test(text)) {
    listedRank = entry.rank;
  }

  const pos = Number.isInteger(entry.entity_pos) && entry.entity_pos >= 0 ? entry.entity_pos : -1;
  const window = pos >= 0 ? text.slice(Math.max(0, pos - 80), Math.min(text.length, pos + 160)) : text;
  if (NON_RECOMMENDATION_CUE_RE.test(window)) return "mention";
  if (listedRank !== null && listedRank !== undefined) return "recommendation";
  if (entry.bulleted_entry) return "recommendation";
  if (POSITIVE_REC_CUE_RE.test(window)) return "recommendation";
  return "mention";
}

/**
 * ISO 8601 週別（例：2026-12-03 → 2026-W49）。
 * @param {string} dateStr YYYY-MM-DD
 * @returns {string} YYYY-Www；日期格式不對回空字串
 */
export function isoWeekLabel(dateStr) {
  const s = String(dateStr || "").trim();
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) return "";
  const d = new Date(`${s}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function entryWeek(entry) {
  const w = String(entry.week_label || "").trim();
  if (w) return w;
  const d = String(entry.run_date || "").trim();
  return DATE_RE.test(d) ? isoWeekLabel(d) : "";
}

/**
 * 把監測原始檔（run-*.json）攤平成單則回答紀錄。
 * 支援：
 * - { meta, brands: { <brandId>: { results: [...] } }, openrouter: { meta, platforms } }
 * - 陣列（已是單則紀錄）
 * 缺 question_id 的紀錄會跳過；tier 不合法一律當 none。
 * @param {unknown} doc
 * @param {string} [brandId]
 * @returns {Array<object>}
 */
export function normalizeMonitorDoc(doc, brandId) {
  const out = [];

  const push = (r, platform, week, runDate) => {
    if (!r || typeof r !== "object") return;
    const qid = String(r.question_id || r.id || "").trim();
    if (!qid) return;
    out.push({
      week_label: String(r.week_label || week || "").trim(),
      platform: String(r.platform || platform || "gemini").trim().toLowerCase(),
      question_id: qid,
      tier: classifyEntryTier(r),
      branded_prompt: Boolean(r.branded_prompt),
      ok: r.ok !== false,
      run_date: String(r.run_date || runDate || ""),
    });
  };

  if (Array.isArray(doc)) {
    for (const r of doc) push(r, "gemini", "", "");
    return out;
  }
  if (!doc || typeof doc !== "object") return out;

  const meta = doc.meta || {};
  const runDate = String(meta.run_date || "").trim();
  const week = String(meta.week_label || "").trim() || (runDate ? isoWeekLabel(runDate) : "");

  const brands = doc.brands;
  if (brands && typeof brands === "object") {
    for (const [bid, bdata] of Object.entries(brands)) {
      if (brandId && bid !== brandId) continue;
      if (!bdata || !Array.isArray(bdata.results)) continue;
      for (const r of bdata.results) push(r, "gemini", week, runDate);
    }
  }

  const or = doc.openrouter;
  if (or && typeof or === "object") {
    const orBrand = String((or.meta || {}).brand_id || "cccnan").trim();
    if (!brandId || orBrand === brandId) {
      for (const [plat, pdata] of Object.entries(or.platforms || {})) {
        if (!pdata || !Array.isArray(pdata.results)) continue;
        for (const r of pdata.results) push(r, plat, week, runDate);
      }
    }
  }

  return out;
}

/**
 * 同週×同平台×同題去重，取最高層級。
 * @param {Array<object>} runs
 * @returns {Map<string, {platform:string, question_id:string, tier:string, branded_prompt:boolean}>}
 */
export function dedupeWeek(runs) {
  const slots = new Map();
  for (const e of runs || []) {
    if (!e || typeof e !== "object") continue;
    const qid = String(e.question_id || e.id || "").trim();
    if (!qid) continue;
    const platform = String(e.platform || "gemini").trim().toLowerCase();
    const tier = classifyEntryTier(e);
    const key = `${platform}|${qid}`;
    const slot = slots.get(key);
    if (!slot) {
      slots.set(key, { platform, question_id: qid, tier, branded_prompt: Boolean(e.branded_prompt) });
    } else {
      if (TIER_ORDER[tier] > TIER_ORDER[slot.tier]) slot.tier = tier;
      if (e.branded_prompt) slot.branded_prompt = true;
    }
  }
  return slots;
}

function toEntries(input, brandId) {
  if (Array.isArray(input)) {
    return input.filter((e) => e && typeof e === "object");
  }
  if (input && typeof input === "object") return normalizeMonitorDoc(input, brandId);
  return [];
}

function weeksOf(entries) {
  return [...new Set(entries.map(entryWeek).filter(Boolean))].sort();
}

function filterWeek(entries, week) {
  if (!week) return entries;
  return entries.filter((e) => {
    const w = entryWeek(e);
    return !w || w === week;
  });
}

function naCell(dedupeRule, note) {
  return {
    label: "回答變化",
    status: "na",
    dedupe_rule: dedupeRule,
    note,
  };
}

/**
 * 產出 desk.json 的 cells.answers。
 * @param {object} opts
 * @param {unknown} [opts.current] 本週監測原始檔或單則紀錄陣列
 * @param {unknown} [opts.previous] 上週監測原始檔或單則紀錄陣列
 * @param {unknown} [opts.currentRuns] opts.current 的別名
 * @param {unknown} [opts.previousRuns] opts.previous 的別名
 * @param {string} [opts.brandId] 讀原始檔時只取這個品牌
 * @param {string} [opts.currentWeek] 明確指定本週（YYYY-Www）
 * @param {string} [opts.previousWeek] 明確指定上週（YYYY-Www）
 * @param {string} [opts.dedupeRule]
 * @returns {object} 完整的 answers 格；缺資料時為 status: "na"
 */
export function buildAnswersCell(opts = {}) {
  const {
    brandId,
    dedupeRule = DEDUPE_RULE,
    currentWeek,
    previousWeek,
  } = opts;
  const curAll = toEntries(opts.current !== undefined ? opts.current : opts.currentRuns, brandId);
  const prevAll = toEntries(opts.previous !== undefined ? opts.previous : opts.previousRuns, brandId);

  const curWeeks = weeksOf(curAll);
  const prevWeeks = weeksOf(prevAll);
  const cw = currentWeek || curWeeks[curWeeks.length - 1] || "";
  const pw =
    previousWeek ||
    prevWeeks.filter((w) => !cw || w < cw).slice(-1)[0] ||
    prevWeeks[prevWeeks.length - 1] ||
    "";

  const curSlots = dedupeWeek(filterWeek(curAll, cw));
  const prevSlots = dedupeWeek(filterWeek(prevAll, pw));
  const common = [...curSlots.keys()].filter((k) => prevSlots.has(k));

  if (curSlots.size === 0 || prevSlots.size === 0 || common.length === 0) {
    const missing = [];
    if (curSlots.size === 0) missing.push(`本週${cw ? `（${cw}）` : ""}0 題`);
    if (prevSlots.size === 0) missing.push(`上週${pw ? `（${pw}）` : ""}0 題`);
    if (curSlots.size > 0 && prevSlots.size > 0) missing.push("兩週沒有共同題目");
    return naCell(dedupeRule, `${missing.join("、")}，缺監測資料，回答以 N/A 表示，不以 0 代替。`);
  }

  let l1Cur = 0;
  let l1Prev = 0;
  let l2Cur = 0;
  let l2Prev = 0;
  for (const key of common) {
    const tCur = curSlots.get(key).tier;
    const tPrev = prevSlots.get(key).tier;
    if (TIER_ORDER[tCur] >= TIER_ORDER.mention) l1Cur += 1;
    if (TIER_ORDER[tPrev] >= TIER_ORDER.mention) l1Prev += 1;
    if (tCur === "recommendation") l2Cur += 1;
    if (tPrev === "recommendation") l2Prev += 1;
  }

  const cell = {
    label: "回答變化",
    status: "ok",
    l1_mention: { current: l1Cur, previous: l1Prev, of: common.length },
    l2_recommend: { current: l2Cur, previous: l2Prev, of: common.length },
    dedupe_rule: dedupeRule,
  };

  if (curSlots.size !== common.length || prevSlots.size !== common.length) {
    cell.note = `本週 ${curSlots.size} 題、上週 ${prevSlots.size} 題，只比兩週共同 ${common.length} 題；其餘題目不列入比較。`;
  }

  return cell;
}
