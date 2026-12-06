// geo-desk-6（gd-06）：需求地圖分類器（6 類＋占比）。
//
// 把客人實際會問的句子歸成六類，算各類占比，給工作台「研究了什麼」用。
// 只用字詞規則，不連網、不呼叫外部服務、不寫檔。
//
// 六類（固定順序）：
//   價格方案／地點停車／適合誰／效果安全／預約時段／衛生環境
//
// 用法：
//   import { classifyDemand, buildDemandMap, toTopNeeds } from "./desk-demands.js";
//   classifyDemand("臉部保養一次多少錢？"); // { key: "price", category: "價格方案", ... }
//   const map = buildDemandMap(questions);
//   desk.cells.researched.top_needs = toTopNeeds(map, 5);

export const CATEGORIES = [
  { key: "price", category: "價格方案" },
  { key: "location", category: "地點停車" },
  { key: "fit", category: "適合誰" },
  { key: "effect", category: "效果安全" },
  { key: "booking", category: "預約時段" },
  { key: "hygiene", category: "衛生環境" },
];

// 每類關鍵字與權重。權重高的詞是明確訊號；低的詞只當輔助，
// 避免「附近環境好停車嗎」被「環境」拉去衛生類。
const RULES = {
  price: [
    ["多少錢", 3],
    ["多少", 2],
    ["價格", 3],
    ["價錢", 3],
    ["收費", 3],
    ["費用", 3],
    ["怎麼算", 2],
    ["套票", 3],
    ["便宜", 3],
    ["划算", 2],
    ["報價", 3],
    ["預算", 2],
    ["付現", 2],
    ["刷卡", 2],
    ["分期", 2],
    ["方案", 2],
  ],
  location: [
    ["在哪", 3],
    ["哪裡", 2],
    ["地址", 3],
    ["怎麼去", 3],
    ["停車", 3],
    ["捷運", 3],
    ["火車站", 3],
    ["公車", 2],
    ["附近", 2],
    ["走路", 2],
    ["地圖", 2],
    ["導航", 2],
    ["位置", 2],
    ["幾號", 2],
  ],
  fit: [
    ["男生", 3],
    ["男賓", 3],
    ["女賓", 2],
    ["孕婦", 3],
    ["懷孕", 3],
    ["敏感肌", 3],
    ["油性肌", 3],
    ["乾性肌", 3],
    ["膚質", 2],
    ["適合", 2],
    ["不適合", 3],
    ["年齡", 2],
    ["小孩", 2],
    ["體質", 2],
  ],
  effect: [
    ["效果", 3],
    ["有效", 3],
    ["維持", 3],
    ["改善", 2],
    ["紅腫", 3],
    ["過敏", 3],
    // gd-09 回饋：客人常直接問「會不會痛」「很痠」，原本落未分類（gd-06 判定 L3）。
    ["痛", 2],
    ["痠", 2],
    ["刺痛", 3],
    ["反黑", 3],
    ["副作用", 3],
    ["風險", 2],
    ["安全", 2],
    ["痘疤", 3],
    ["斑", 2],
    ["毛孔", 2],
    ["緊實", 2],
    ["拉提", 2],
    ["多久", 2],
  ],
  booking: [
    ["預約", 3],
    ["訂位", 3],
    ["改時間", 3],
    ["改期", 3],
    ["取消", 2],
    ["幾點", 3],
    ["營業", 3],
    ["有開", 2],
    ["週末", 3],
    ["假日", 2],
    ["公休", 3],
    ["休息", 2],
    ["時段", 2],
    ["空檔", 2],
    ["排隊", 2],
    ["等多久", 3],
    ["第一次", 2],
    ["準備", 1],
  ],
  hygiene: [
    ["消毒", 3],
    ["乾淨", 3],
    ["衛生", 3],
    ["毛巾", 2],
    ["床單", 2],
    ["每天換", 3],
    ["換洗", 3],
    ["器具", 2],
    ["環境整潔", 3],
    ["清潔", 2],
    ["環境", 1],
  ],
};

const UNKNOWN = { key: "unknown", category: "未分類", score: 0, matches: [] };

function normalize(text) {
  return String(text ?? "").replace(/[\u3000\s]+/g, " ").trim().toLowerCase();
}

/**
 * 單句分類。沒有任何關鍵字時回「未分類」，不硬猜。
 * @param {unknown} text
 * @returns {{key:string, category:string, score:number, matches:string[]}}
 */
export function classifyDemand(text) {
  const s = normalize(text);
  if (!s) return { ...UNKNOWN };

  let best = null;
  for (const c of CATEGORIES) {
    let score = 0;
    const matches = [];
    for (const [word, weight] of RULES[c.key]) {
      if (s.includes(word)) {
        score += weight;
        matches.push(word);
      }
    }
    if (!best || score > best.score) {
      best = { key: c.key, category: c.category, score, matches };
    }
  }
  if (!best || best.score === 0) return { ...UNKNOWN };
  return best;
}

// 最大餘數法：先取整數，剩下的百分點依小數部分由大到小補，
// 保證占比合計剛好 100（除不盡時不會停在 99 或 101）。
function splitShares(counts, total) {
  const sumCounts = counts.reduce((a, b) => a + b, 0);
  if (!total || sumCounts === 0) return counts.map(() => 0);

  const raw = counts.map((c) => (c * 100) / total);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < left; k += 1) floors[order[k % order.length].i] += 1;
  return floors;
}

/**
 * 一批問題 → 六類計數與占比。
 * 空白或非字串項目跳過，記在 skipped；未分類另計，不混進六類占比。
 * @param {unknown} questions
 * @returns {object}
 */
export function buildDemandMap(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.key, 0]));
  let total = 0;
  let unknownCount = 0;
  let skipped = 0;

  for (const q of list) {
    if (typeof q !== "string" || q.trim() === "") {
      skipped += 1;
      continue;
    }
    total += 1;
    const { key } = classifyDemand(q);
    if (key === "unknown") unknownCount += 1;
    else counts[key] += 1;
  }

  const classified = total - unknownCount;
  const shares = splitShares(
    CATEGORIES.map((c) => counts[c.key]),
    classified
  );
  const categories = CATEGORIES.map((c, i) => ({
    key: c.key,
    category: c.category,
    count: counts[c.key],
    share: shares[i],
  }));

  let status = "ok";
  if (total === 0) status = "empty";
  else if (classified === 0) status = "unclassified";

  let note;
  if (status === "empty") {
    note = "沒有可分類的題目，占比不給數字。";
  } else if (status === "unclassified") {
    note = `${total} 題全部未分類，占比暫不提供；請補關鍵字或人工歸類。`;
  } else if (unknownCount > 0) {
    note = `${unknownCount} 題未分類，占比只算已分類 ${classified} 題（共 ${total} 題）。`;
  } else {
    note = `${classified} 題全數歸入六類，占比以已分類題數為分母。`;
  }

  return {
    total,
    classified,
    unknown_count: unknownCount,
    skipped,
    coverage: total === 0 ? 0 : Number((classified / total).toFixed(4)),
    status,
    categories,
    note,
  };
}

/**
 * 取前幾類給 desk.json 的 top_needs（契約上限 5 類）。
 * 回傳的 share 是原占比，不重新放大，合計自然不超過 100。
 * @param {ReturnType<typeof buildDemandMap>} map
 * @param {number} [limit]
 * @returns {Array<{category:string, share:number}>}
 */
export function toTopNeeds(map, limit = 5) {
  const n = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 5) : 5;
  return map.categories
    .filter((c) => c.count > 0)
    .sort((a, b) => b.share - a.share || b.count - a.count)
    .slice(0, n)
    .map((c) => ({ category: c.category, share: c.share }));
}
