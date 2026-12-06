// geo-desk-11（gd-11）：對外禁字檢查。
//
// 工作台的頁面、範例與說明都是對外文字，命中任一禁用詞就停止產頁，
// 不自動改字、不跳過，交給寫的人改掉再重跑。
//
// 用法：
//   import { findForbidden, scanForbidden, assertDeskClean } from "./desk-forbidden.js";
//   assertDeskClean(desk);            // 整份 desk.json，錯誤會帶欄位路徑
//   findForbidden("一句話");           // [{ term, index }]

// 總經理禁字清單（工作台系列）。改清單要同步更新測試與 desk/README.md。
// 英文「AI」只在獨立成詞時才算，避免 MAIL、PAINT、AIGC 這類字誤判。
export const FORBIDDEN_TERMS = Object.freeze(["AI", "人工智慧", "優惠", "折扣", "限時"]);

const AI_PATTERN = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/g;

export class DeskForbiddenError extends Error {
  constructor(hits) {
    const list = hits.map((h) => `${h.path} → ${h.term}`).join("；");
    super(`對外文字命中禁字，已停止產頁：${list}`);
    this.name = "DeskForbiddenError";
    this.code = "FORBIDDEN_TERM";
    this.hits = hits;
  }
}

export function findForbidden(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const hits = [];

  for (const term of FORBIDDEN_TERMS) {
    if (term === "AI") {
      for (const match of text.matchAll(AI_PATTERN)) {
        hits.push({ term, index: match.index });
      }
      continue;
    }
    let from = 0;
    for (;;) {
      const index = text.indexOf(term, from);
      if (index < 0) break;
      hits.push({ term, index });
      from = index + term.length;
    }
  }

  return hits.sort((a, b) => a.index - b.index || a.term.localeCompare(b.term));
}

export function scanForbidden(value, path = "") {
  if (typeof value === "string") {
    const where = path || "(root)";
    return findForbidden(value).map((hit) => ({ ...hit, path: where }));
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => scanForbidden(item, `${path}[${i}]`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      scanForbidden(item, path ? `${path}.${key}` : key),
    );
  }
  return [];
}

export function assertCleanText(text, label = "文字") {
  const hits = findForbidden(text).map((hit) => ({ ...hit, path: label }));
  if (hits.length > 0) throw new DeskForbiddenError(hits);
  return text;
}

export function assertDeskClean(desk) {
  const hits = scanForbidden(desk);
  if (hits.length > 0) throw new DeskForbiddenError(hits);
  return desk;
}
