// geo-desk-9（gd-09）：夏朵第一輪實跑。
//
// 只做三件事，且全部由資料算出來，不手填數字：
//   ① 需求地圖 v1：20 句真題 → 六類占比（沿用 gd-06）
//   ② 回寫題庫：把前 12 題寫回工作台題庫，保留原 2 題並記歷史
//   ③ 12 題前後測：同一組 12 題、同平台、同模型，兩輪各自去重取最高層級
//
// 不連網、不呼叫模型、不寫檔；時間與資料由呼叫端傳入。

import { CATEGORIES, buildDemandMap, classifyDemand, toTopNeeds } from "./desk-demands.js";
import { TIER_ORDER, classifyEntryTier } from "./desk-answers.js";

// 12 題固定名單（來自夏朵 30 題基準題庫 showdou-geo-carbon-1／01-prompt-map-30.json）：
// P1 2 題、P2 2 題、P3 3 題、P4 2 題、P5 3 題；unbranded 6、scenario 3、brand_fact 3。
export const TWELVE_IDS = [
  "Q01",
  "Q02",
  "Q07",
  "Q08",
  "Q13",
  "Q14",
  "Q18",
  "Q19",
  "Q22",
  "Q25",
  "Q26",
  "Q30",
];

const GAP_ACTION = {
  價格方案: "官網已有價目頁；下一輪把最常被問的三項做成獨立問答。",
  地點停車: "官網已有交通與停車說明；下一輪補上各站實際車程。",
  適合誰: "官網已有男賓與膚況說明；下一輪補「哪些人不適合」。",
  效果安全: "官網較少效果與風險題；下一輪向店家取得現場問題句，補成問答。",
  預約時段: "官網已有營業與預約說明；下一輪補臨時取消與改期規則。",
  衛生環境: "官網目前沒有衛生題；下一輪向店家取得毛巾、器具消毒等現場問題句，或補成問答。",
};

function roundNumber(n, digits = 4) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * 需求地圖 v1。分母是已分類題數，未分類另列；不把「其他」硬塞進六類。
 * @param {object} src questions-20.json
 */
export function buildDemandMapV1(src) {
  if (!src || !Array.isArray(src.questions)) throw new Error("需求地圖來源格式不對");
  const map = buildDemandMap(src.questions.map((q) => q.text));

  const questions = src.questions.map((q) => {
    const r = classifyDemand(q.text);
    return {
      id: q.id,
      text: q.text,
      source: q.source,
      category: r.category,
    };
  });

  const gaps = map.categories
    .filter((c) => c.count === 0)
    .map((c) => ({ category: c.category, count: 0, action: GAP_ACTION[c.category] }));

  return {
    schema_version: "1.0",
    tenant: src.tenant,
    brand: src.brand,
    version: "v1",
    generated_at: src.generated_at,
    sources: src.sources,
    method: "gd-06 分類器（buildDemandMap）：字詞規則、占比分母為已分類題數、未分類另列。",
    total: map.total,
    classified: map.classified,
    unknown_count: map.unknown_count,
    coverage: roundNumber(map.coverage),
    status: map.status,
    note: map.note,
    questions,
    categories: map.categories,
    top_needs: toTopNeeds(map, 5),
    next_round_top3: toTopNeeds(map, 3).map((n) => n.category),
    gaps,
    caveats: src.caveats,
  };
}

function groupRuns(entries) {
  const byId = new Map();
  for (const e of entries || []) {
    if (!e || !e.id) continue;
    if (!byId.has(e.id)) byId.set(e.id, []);
    byId.get(e.id).push(e);
  }
  return byId;
}

function bestRun(runs) {
  let best = null;
  for (const r of runs) {
    const tier = classifyEntryTier(r);
    if (!best || TIER_ORDER[tier] > TIER_ORDER[best.tier]) best = { tier, entry: r };
  }
  return best;
}

/**
 * 單一輪：同一題的兩次重複取最高層級，不累加；事實錯誤取兩次最多的那次。
 * @param {Array<object>} entries
 * @returns {Record<string, object>}
 */
export function summarizeRound(entries) {
  const out = {};
  for (const [id, runs] of groupRuns(entries)) {
    const best = bestRun(runs);
    out[id] = {
      ok: runs.every((r) => r.ok === true),
      tier: best.tier,
      mentioned: runs.some((r) => r.mentioned === true),
      rank: best.entry.rank ?? null,
      fact_error_count: runs.reduce(
        (m, r) => Math.max(m, Array.isArray(r.fact_errors) ? r.fact_errors.length : 0),
        0
      ),
      runs: runs.map((r) => ({
        run: r.run ?? null,
        ok: r.ok === true,
        tier: classifyEntryTier(r),
        mentioned: r.mentioned === true,
        rank: r.rank ?? null,
        fact_error_count: Array.isArray(r.fact_errors) ? r.fact_errors.length : 0,
      })),
    };
  }
  return out;
}

function sideSummary(questions, side) {
  const l1 = questions.filter((q) => q[side].tier !== "none").length;
  const l2 = questions.filter((q) => q[side].tier === "recommendation").length;
  const errors = questions.filter((q) => q[side].fact_error_count > 0).length;
  return {
    l1_mention: { count: l1, of: questions.length },
    l2_recommend: { count: l2, of: questions.length },
    fact_error_questions: errors,
  };
}

/**
 * 12 題前後測。before／after 都是真實監測原始檔的同一個子集，不補值、不猜。
 * @param {{before:object, after:object, map:object}} input
 */
export function buildPrePostReport({ before, after, map }) {
  if (!before || !after || !map) throw new Error("前後測資料不完整");
  const b = summarizeRound(before.entries);
  const a = summarizeRound(after.entries);

  const questions = map.questions.map((q) => {
    if (!b[q.id]) throw new Error(`前測缺 ${q.id}`);
    if (!a[q.id]) throw new Error(`後測缺 ${q.id}`);
    return {
      id: q.id,
      text: q.text,
      persona: q.persona,
      type: q.type,
      category: q.category,
      before: b[q.id],
      after: a[q.id],
    };
  });

  const sb = sideSummary(questions, "before");
  const sa = sideSummary(questions, "after");

  return {
    schema_version: "1.0",
    tenant: after.tenant,
    brand: after.brand,
    platform: after.platform,
    model: after.model,
    dedupe_rule: "同平台同題的兩次重複取最高層級（推薦＞提及＞無），不累加。",
    rounds: {
      before: {
        date: before.date,
        platform: before.platform,
        model: before.model,
        source: before.source,
      },
      after: {
        date: after.date,
        platform: after.platform,
        model: after.model,
        source: after.source,
      },
    },
    questions,
    summary: {
      before: sb,
      after: sa,
      delta: {
        l1_mention: sa.l1_mention.count - sb.l1_mention.count,
        l2_recommend: sa.l2_recommend.count - sb.l2_recommend.count,
      },
      changed_question_ids: questions
        .filter((q) => q.before.tier !== q.after.tier)
        .map((q) => q.id),
      note:
        "兩輪都在 2026-W49，且尚未投放任何新內容；前後差異只代表模型回答的基準變動，不代表內容或投放成效。投放後要用同一組 12 題、同平台再跑一次，才可比較。",
    },
  };
}

/**
 * 回寫題庫：保留原題、附加新題、版號 +1，並記下修改前後的完整快照。
 * 形狀沿用 anan-geo-workbench/app/features.py 的 save_document（before／after／reason）。
 */
export function buildLibraryRevision({ current, additions, reason, at }) {
  if (!current || !Array.isArray(current.entries)) throw new Error("原題庫格式不對");
  if (!Array.isArray(additions) || additions.length === 0) throw new Error("沒有要回寫的題目");
  if (!reason || !String(reason).trim()) throw new Error("回寫題庫要寫理由");

  const seen = new Set(current.entries.map((e) => e.id));
  for (const add of additions) {
    if (!add || !add.id || !add.text) throw new Error("新題目缺題號或題文");
    if (!/^[A-Z][0-9]{2,4}$/.test(add.id)) throw new Error(`題號格式不對：${add.id}`);
    if (!["brand", "unbranded"].includes(add.type)) throw new Error(`題型不對：${add.type}`);
    if (!CATEGORIES.some((c) => c.category === add.category)) {
      throw new Error(`分類不在六類：${add.category}`);
    }
    if (seen.has(add.id)) throw new Error(`題號重複：${add.id}`);
    seen.add(add.id);
  }

  const entries = current.entries.concat(additions);
  return {
    revision: Number(current.revision || 0) + 1,
    entries,
    history: (current.history || []).concat({
      at,
      before: current.entries,
      after: entries,
      reason: String(reason),
    }),
  };
}

const ENTRY_ID_RE = /^[A-Z][0-9]{2,4}$/;
const ENTRY_TYPES = new Set(["brand", "unbranded"]);
const ISO_TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function deepEqualJson(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualJson(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqualJson(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function isValidIsoTimestamp(raw) {
  if (typeof raw !== "string") return false;
  const m = ISO_TS_RE.exec(raw.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const tz = m[8];
  if (month < 1 || month > 12) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > maxDay) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (tz !== "Z") {
    const tzH = Number(tz.slice(1, 3));
    const tzM = Number(tz.slice(4, 6));
    if (tzH > 23 || tzM > 59) return false;
  }
  return true;
}

/**
 * 檢查工作台現行題庫（applied）是否確實承接 gd-09 第一輪回寫副本（baseline）：
 * - 若版號與歷史筆數與第一輪相同，必須逐位元完全一致（mode="exact"）；
 * - 若工作台已依後續工單升版演進（mode="evolved"），必須完整保留第一輪歷史紀錄（history[0]）、
 *   保留全數第一輪題號、全部條目格式合法且不重複，且所有相對於第一輪被改寫的題目，
 *   都必須在後續歷史的 before 清單中找得到原題文與有效時間／理由，防堵未登記的靜默漂移。
 */
export function checkWorkbenchLibrarySync(applied, baseline) {
  const errors = [];

  if (
    !isPlainObject(baseline) ||
    !Number.isInteger(baseline.revision) ||
    baseline.revision < 1 ||
    !Array.isArray(baseline.entries) ||
    baseline.entries.length === 0 ||
    !Array.isArray(baseline.history) ||
    baseline.history.length === 0
  ) {
    return {
      ok: false,
      errors: ["第一輪基準題庫格式不對"],
      mode: "invalid",
      revision: null,
      entryCount: 0,
      historyCount: 0,
      modifiedIds: [],
      addedIds: [],
    };
  }

  if (
    !isPlainObject(applied) ||
    !Number.isInteger(applied.revision) ||
    applied.revision < 0 ||
    !Array.isArray(applied.entries) ||
    !Array.isArray(applied.history)
  ) {
    return {
      ok: false,
      errors: ["工作台題庫格式不對（缺 revision／entries／history 或型別錯誤）"],
      mode: "invalid",
      revision: null,
      entryCount: 0,
      historyCount: 0,
      modifiedIds: [],
      addedIds: [],
    };
  }

  if (applied.revision < baseline.revision) {
    errors.push(`工作台題庫版號（${applied.revision}）低於第一輪基準（${baseline.revision}）`);
  }
  if (applied.history.length < baseline.history.length) {
    errors.push(
      `工作台題庫歷史筆數（${applied.history.length}）少於第一輪基準（${baseline.history.length}）`,
    );
  } else {
    for (let i = 0; i < baseline.history.length; i += 1) {
      if (!deepEqualJson(applied.history[i], baseline.history[i])) {
        errors.push(`工作台題庫 history[${i}] 與第一輪回寫紀錄不一致`);
      }
    }
  }

  const appliedById = new Map();
  for (let i = 0; i < applied.entries.length; i += 1) {
    const e = applied.entries[i];
    if (!isPlainObject(e)) {
      errors.push(`工作台題庫 entries[${i}] 不是物件`);
      continue;
    }
    if (typeof e.id !== "string" || !ENTRY_ID_RE.test(e.id)) {
      errors.push(`工作台題庫 entries[${i}] 題號格式不對：${String(e.id)}`);
      continue;
    }
    if (appliedById.has(e.id)) {
      errors.push(`工作台題庫題號重複：${e.id}`);
      continue;
    }
    if (typeof e.text !== "string" || !e.text.trim()) {
      errors.push(`工作台題庫題目 ${e.id} 缺少題文`);
    }
    if (!ENTRY_TYPES.has(e.type)) {
      errors.push(`工作台題庫題目 ${e.id} 題型不對：${String(e.type)}`);
    }
    appliedById.set(e.id, e);
  }

  const isExactRevision =
    applied.revision === baseline.revision && applied.history.length === baseline.history.length;
  if (isExactRevision) {
    if (!deepEqualJson(applied, baseline)) {
      errors.push(`工作台題庫同為第 ${baseline.revision} 版，但內容與第一輪副本不一致`);
    }
    return {
      ok: errors.length === 0,
      errors,
      mode: "exact",
      revision: applied.revision,
      entryCount: applied.entries.length,
      historyCount: applied.history.length,
      modifiedIds: [],
      addedIds: [],
    };
  }

  const laterHistory = applied.history.slice(baseline.history.length);
  const recordedBeforeTexts = new Map();
  const recordedModifiedIds = new Set();

  for (let i = 0; i < laterHistory.length; i += 1) {
    const idx = baseline.history.length + i;
    const h = laterHistory[i];
    if (!isPlainObject(h)) {
      errors.push(`工作台題庫 history[${idx}] 不是物件`);
      continue;
    }
    if (!isValidIsoTimestamp(h.at)) {
      errors.push(`工作台題庫 history[${idx}] 時間格式不對：${String(h.at)}`);
    }
    if (typeof h.reason !== "string" || !h.reason.trim()) {
      errors.push(`工作台題庫 history[${idx}] 缺少改動理由`);
    }
    if (Array.isArray(h.before)) {
      const hasAfter = Array.isArray(h.after);
      const afterById = new Map();
      if (hasAfter) {
        for (const a of h.after) {
          if (isPlainObject(a) && typeof a.id === "string") afterById.set(a.id, a);
        }
      }
      for (const b of h.before) {
        if (!isPlainObject(b) || typeof b.id !== "string") continue;
        if (!hasAfter) {
          recordedModifiedIds.add(b.id);
          if (typeof b.text === "string") {
            if (!recordedBeforeTexts.has(b.id)) recordedBeforeTexts.set(b.id, new Set());
            recordedBeforeTexts.get(b.id).add(b.text);
          }
        } else {
          const afterEntry = afterById.get(b.id);
          const textChanged =
            typeof b.text === "string" && (!afterEntry || afterEntry.text !== b.text);
          const metaChanged =
            !afterEntry ||
            (b.type !== undefined && afterEntry.type !== undefined && afterEntry.type !== b.type) ||
            (b.category !== undefined &&
              afterEntry.category !== undefined &&
              afterEntry.category !== b.category) ||
            (b.source !== undefined &&
              afterEntry.source !== undefined &&
              afterEntry.source !== b.source);
          if (textChanged) {
            recordedModifiedIds.add(b.id);
            if (!recordedBeforeTexts.has(b.id)) recordedBeforeTexts.set(b.id, new Set());
            recordedBeforeTexts.get(b.id).add(b.text);
          } else if (metaChanged) {
            recordedModifiedIds.add(b.id);
          }
        }
      }
    }
  }

  const lastHistory = laterHistory[laterHistory.length - 1];
  if (isPlainObject(lastHistory) && Array.isArray(lastHistory.after)) {
    for (const afterEntry of lastHistory.after) {
      if (!isPlainObject(afterEntry) || typeof afterEntry.id !== "string") continue;
      const cur = appliedById.get(afterEntry.id);
      if (!cur) {
        errors.push(`工作台題庫缺少最新歷史紀錄中的題目 ${afterEntry.id}`);
      } else if (typeof afterEntry.text === "string" && cur.text !== afterEntry.text) {
        errors.push(`工作台題庫題目 ${afterEntry.id} 題文與最新歷史 after 不一致`);
      }
    }
  }

  const baselineIds = new Set();
  const modifiedIds = [];
  for (const b of baseline.entries) {
    baselineIds.add(b.id);
    const a = appliedById.get(b.id);
    if (!a) {
      errors.push(`工作台題庫遺失第一輪題目 ${b.id}`);
      continue;
    }
    let modified = false;
    if (a.text !== b.text) {
      const seenTexts = recordedBeforeTexts.get(b.id);
      if (!seenTexts || !seenTexts.has(b.text)) {
        errors.push(`工作台題庫題目 ${b.id} 題文已改動，但後續歷史未記錄原題文`);
      }
      modified = true;
    }
    if (a.type !== b.type) {
      if (!recordedModifiedIds.has(b.id)) {
        errors.push(`工作台題庫題目 ${b.id} 題型已改動，但後續歷史未記錄`);
      }
      modified = true;
    }
    if (b.category !== undefined && a.category !== b.category) {
      if (!recordedModifiedIds.has(b.id)) {
        errors.push(`工作台題庫題目 ${b.id} 分類已改動，但後續歷史未記錄`);
      }
      modified = true;
    }
    if (b.source !== undefined && a.source !== b.source) {
      if (!recordedModifiedIds.has(b.id)) {
        errors.push(`工作台題庫題目 ${b.id} 來源已改動，但後續歷史未記錄`);
      }
      modified = true;
    }
    if (modified) modifiedIds.push(b.id);
  }

  const addedIds = applied.entries
    .filter((e) => isPlainObject(e) && typeof e.id === "string" && !baselineIds.has(e.id))
    .map((e) => e.id);

  return {
    ok: errors.length === 0,
    errors,
    mode: "evolved",
    revision: applied.revision,
    entryCount: applied.entries.length,
    historyCount: applied.history.length,
    modifiedIds,
    addedIds,
  };
}

/**
 * 決定 --write-library 是否可安全寫回工作台題庫，防止誤將已演進的較新版降版覆蓋。
 * @returns {{ action: "write"|"noop"|"skip_newer"|"reject", reason: string }}
 */
export function planLibraryWriteback(input) {
  if (!isPlainObject(input)) {
    return { action: "reject", reason: "回寫計畫參數格式不對" };
  }
  const { targetDoc, nextLibrary } = input;
  if (
    !isPlainObject(nextLibrary) ||
    !Number.isInteger(nextLibrary.revision) ||
    nextLibrary.revision < 1 ||
    !Array.isArray(nextLibrary.entries) ||
    nextLibrary.entries.length === 0 ||
    !Array.isArray(nextLibrary.history) ||
    nextLibrary.history.length === 0
  ) {
    return { action: "reject", reason: "待寫入題庫格式不對" };
  }
  if (
    !isPlainObject(targetDoc) ||
    !Number.isInteger(targetDoc.revision) ||
    targetDoc.revision < 0 ||
    !Array.isArray(targetDoc.entries) ||
    !Array.isArray(targetDoc.history)
  ) {
    return { action: "reject", reason: "工作台題庫格式不對" };
  }
  if (deepEqualJson(targetDoc, nextLibrary)) {
    return { action: "noop", reason: "工作台題庫已是第一輪版本，無需重複寫入" };
  }
  if (targetDoc.revision > nextLibrary.revision || targetDoc.history.length > nextLibrary.history.length) {
    const sync = checkWorkbenchLibrarySync(targetDoc, nextLibrary);
    if (sync.ok) {
      return {
        action: "skip_newer",
        reason: `工作台題庫已演進至較新版（revision ${targetDoc.revision}，${targetDoc.entries.length} 題，${targetDoc.history.length} 筆歷史），拒絕降版覆蓋`,
      };
    }
    return {
      action: "reject",
      reason: `工作台題庫版號較新但承接檢查未過，拒絕覆蓋：${sync.errors.join("；")}`,
    };
  }
  if (targetDoc.revision === 0 && targetDoc.history.length === 0) {
    return { action: "write", reason: "工作台題庫為初始版，可寫回第一輪版本" };
  }
  return { action: "reject", reason: "工作台題庫同版號或狀態不一致，拒絕覆蓋以免遺失變更" };
}
