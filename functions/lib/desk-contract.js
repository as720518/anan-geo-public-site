// geo-desk-1（gd-01）：店家工作台 desk.json 契約驗證。
//
// 目的：每週一頁工作台只認這一種資料形狀；五格固定順序，
// 缺欄或型別不對就標紅，補齊就標綠，讓 gd-02～gd-04 共用同一份判斷。
//
// 用法：
//   import { validateDesk } from "./desk-contract.js";
//   const r = validateDesk(desk); // { ok, missing, invalid, cells: [{ key,label,status,missing,invalid }] }

export const CELL_ORDER = [
  "researched",
  "published",
  "answers",
  "inquiries",
  "next",
];

export const CELL_LABELS = {
  researched: "研究了什麼",
  published: "寫了什麼",
  answers: "回答變化",
  inquiries: "詢問來源",
  next: "下一步",
};

// 每格至少要有的欄位（不含巢狀欄位；巢狀由 validateDesk 逐項檢查）。
export const REQUIRED_FIELDS = {
  researched: ["question_count", "platforms", "top_needs"],
  published: ["items"],
  answers: ["l1_mention", "l2_recommend", "dedupe_rule"],
  inquiries: ["status"],
  next: ["actions"],
};

export const SOURCE_TYPES = [
  "品牌自己說",
  "媒體說",
  "專家達人說",
  "客人說",
  "品牌方揭露",
];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isInt = (v) => Number.isInteger(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isUrl = (v) => typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim());
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function blankCell(key) {
  return {
    key,
    label: CELL_LABELS[key],
    status: "red",
    missing: [],
    invalid: [],
  };
}

function need(obj, field, path, cell) {
  const v = obj[field];
  if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) {
    cell.missing.push(`${path}.${field}`);
    return false;
  }
  return true;
}

function check(ok, path, message, cell) {
  if (!ok) cell.invalid.push(`${path}：${message}`);
  return ok;
}

function validateTenant(desk, missing, invalid) {
  if (!isObject(desk.tenant)) {
    missing.push("tenant");
    return false;
  }
  const t = desk.tenant;
  for (const f of ["slug", "name", "district", "generated_at", "period"]) {
    const v = t[f];
    if (v === undefined || v === null || v === "") missing.push(`tenant.${f}`);
  }
  if (isText(t.slug) && !/^[a-z0-9][a-z0-9-]*$/.test(t.slug)) {
    invalid.push("tenant.slug：只能用小寫英數與連字號");
  }
  if (t.period !== undefined) {
    if (!isObject(t.period)) {
      invalid.push("tenant.period：要是物件");
    } else {
      for (const f of ["start", "end"]) {
        if (!isDate(t.period[f])) invalid.push(`tenant.period.${f}：要用 YYYY-MM-DD`);
      }
      if (isDate(t.period.start) && isDate(t.period.end) && t.period.start > t.period.end) {
        invalid.push("tenant.period：start 不可晚於 end");
      }
    }
  }
  if (isText(t.generated_at) && Number.isNaN(Date.parse(t.generated_at))) {
    invalid.push("tenant.generated_at：不是可解析的時間");
  }
  return missing.length === 0 && invalid.length === 0;
}

function validateResearched(c, cell) {
  if (need(c, "question_count", "cells.researched", cell)) {
    check(isInt(c.question_count) && c.question_count >= 1, "cells.researched.question_count", "要是 >=1 的整數", cell);
  }
  if (need(c, "platforms", "cells.researched", cell)) {
    check(
      Array.isArray(c.platforms) && c.platforms.every(isText),
      "cells.researched.platforms",
      "要是至少一個平台名稱",
      cell,
    );
  }
  if (need(c, "top_needs", "cells.researched", cell)) {
    if (!Array.isArray(c.top_needs)) {
      check(false, "cells.researched.top_needs", "要是陣列", cell);
    } else {
      check(c.top_needs.length >= 1 && c.top_needs.length <= 5, "cells.researched.top_needs", "要有 1–5 項", cell);
      let sum = 0;
      c.top_needs.forEach((n, i) => {
        const p = `cells.researched.top_needs[${i}]`;
        if (!isObject(n)) {
          check(false, p, "要是物件", cell);
          return;
        }
        if (!isText(n.category)) cell.missing.push(`${p}.category`);
        if (n.share === undefined || n.share === null) cell.missing.push(`${p}.share`);
        else {
          check(isNum(n.share) && n.share >= 0 && n.share <= 100, `${p}.share`, "要是 0–100 的數字", cell);
          if (isNum(n.share)) sum += n.share;
        }
      });
      check(sum <= 100.001, "cells.researched.top_needs", `占比合計不可超過 100（目前 ${sum}）`, cell);
    }
  }
}

function validatePublished(c, cell) {
  if (!need(c, "items", "cells.published", cell)) return;
  if (!Array.isArray(c.items)) {
    check(false, "cells.published.items", "要是陣列", cell);
    return;
  }
  c.items.forEach((it, i) => {
    const p = `cells.published.items[${i}]`;
    if (!isObject(it)) {
      check(false, p, "要是物件", cell);
      return;
    }
    for (const f of ["channel", "title", "url", "source_type"]) {
      if (!isText(it[f])) cell.missing.push(`${p}.${f}`);
    }
    if (isText(it.url)) check(isUrl(it.url), `${p}.url`, "要是 http(s) 連結", cell);
    if (isText(it.source_type)) {
      check(SOURCE_TYPES.includes(it.source_type), `${p}.source_type`, `只接受：${SOURCE_TYPES.join("／")}`, cell);
    }
    if (it.published_at !== undefined && !isDate(it.published_at)) {
      check(false, `${p}.published_at`, "要用 YYYY-MM-DD", cell);
    }
    if (it.platform !== undefined) {
      check(isText(it.platform), `${p}.platform`, "要是平台鍵文字", cell);
    }
    if (it.count !== undefined) {
      check(isInt(it.count) && it.count >= 1, `${p}.count`, "要是 >=1 的整數", cell);
    }
  });
}

function validateRate(c, field, cell) {
  const p = `cells.answers.${field}`;
  if (!need(c, field, "cells.answers", cell)) return;
  const v = c[field];
  if (!isObject(v)) {
    check(false, p, "要是物件", cell);
    return;
  }
  for (const f of ["current", "previous", "of"]) {
    if (v[f] === undefined || v[f] === null) cell.missing.push(`${p}.${f}`);
  }
  if (isInt(v.of) && v.of >= 1) {
    for (const f of ["current", "previous"]) {
      if (isInt(v[f])) check(v[f] >= 0 && v[f] <= v.of, `${p}.${f}`, `要在 0–${v.of}`, cell);
    }
  } else if (v.of !== undefined) {
    check(false, `${p}.of`, "要是 >=1 的整數", cell);
  }
}

function validateAnswers(c, cell) {
  if (c.status !== undefined) {
    check(c.status === "ok" || c.status === "na", "cells.answers.status", "只接受 ok 或 na", cell);
  }

  // 缺監測資料：整格 N/A，不可填 0 假裝有量（gd-02）。
  if (c.status === "na") {
    if (need(c, "dedupe_rule", "cells.answers", cell)) {
      check(isText(c.dedupe_rule), "cells.answers.dedupe_rule", "要是文字", cell);
    }
    for (const f of ["l1_mention", "l2_recommend"]) {
      if (c[f] !== undefined) {
        check(false, `cells.answers.${f}`, "缺資料時不可填數字（N/A 不補 0）", cell);
      }
    }
    return;
  }

  validateRate(c, "l1_mention", cell);
  validateRate(c, "l2_recommend", cell);
  if (need(c, "dedupe_rule", "cells.answers", cell)) {
    check(isText(c.dedupe_rule), "cells.answers.dedupe_rule", "要是文字", cell);
  }
}

function validateInquiries(c, cell) {
  if (!need(c, "status", "cells.inquiries", cell)) return;
  check(c.status === "connected" || c.status === "na", "cells.inquiries.status", "只接受 connected 或 na", cell);

  if (c.status === "na") {
    if (c.count_30d !== undefined && c.count_30d !== null) {
      check(false, "cells.inquiries.count_30d", "未接通時要留空或 null，不可填 0", cell);
    }
    if (Array.isArray(c.sources) && c.sources.length > 0) {
      check(false, "cells.inquiries.sources", "未接通時不可列來源明細", cell);
    }
    return;
  }

  if (c.status === "connected") {
    if (c.count_30d === undefined || c.count_30d === null) cell.missing.push("cells.inquiries.count_30d");
    else check(isInt(c.count_30d) && c.count_30d >= 0, "cells.inquiries.count_30d", "要是 >=0 的整數", cell);

    if (!Array.isArray(c.sources) || c.sources.length === 0) {
      cell.missing.push("cells.inquiries.sources");
    } else {
      let sum = 0;
      c.sources.forEach((s, i) => {
        const p = `cells.inquiries.sources[${i}]`;
        if (!isObject(s)) {
          check(false, p, "要是物件", cell);
          return;
        }
        if (!isText(s.name)) cell.missing.push(`${p}.name`);
        if (s.count === undefined || s.count === null) cell.missing.push(`${p}.count`);
        else if (isInt(s.count) && s.count >= 0) sum += s.count;
        else check(false, `${p}.count`, "要是 >=0 的整數", cell);
      });
      if (isInt(c.count_30d)) {
        check(sum === c.count_30d, "cells.inquiries.sources", `來源合計 ${sum} 要等於 count_30d ${c.count_30d}`, cell);
      }
    }
  }
}

function validateNext(c, cell) {
  if (!need(c, "actions", "cells.next", cell)) return;
  if (!Array.isArray(c.actions)) {
    check(false, "cells.next.actions", "要是陣列", cell);
    return;
  }
  check(c.actions.length === 3, "cells.next.actions", "要剛好 3 條", cell);
  c.actions.forEach((a, i) => {
    const p = `cells.next.actions[${i}]`;
    if (!isObject(a)) {
      check(false, p, "要是物件", cell);
      return;
    }
    for (const f of ["action", "owner", "due"]) {
      if (!isText(a[f])) cell.missing.push(`${p}.${f}`);
    }
    if (isText(a.due)) check(isDate(a.due), `${p}.due`, "要用 YYYY-MM-DD", cell);
  });
}

const VALIDATORS = {
  researched: validateResearched,
  published: validatePublished,
  answers: validateAnswers,
  inquiries: validateInquiries,
  next: validateNext,
};

/**
 * 驗證一份 desk.json。
 * @param {unknown} desk
 * @returns {{ok:boolean,missing:string[],invalid:string[],cells:Array<{key:string,label:string,status:"red"|"green",missing:string[],invalid:string[]}>}}
 */
export function validateDesk(desk) {
  const missing = [];
  const invalid = [];

  if (!isObject(desk)) {
    return {
      ok: false,
      missing: ["desk"],
      invalid: [],
      cells: CELL_ORDER.map((key) => {
        const cell = blankCell(key);
        cell.missing.push("desk");
        return cell;
      }),
    };
  }

  if (desk.schema_version !== "1.0") {
    if (desk.schema_version === undefined) missing.push("schema_version");
    else invalid.push("schema_version：只接受 1.0");
  }

  const tenantOk = validateTenant(desk, missing, invalid);
  const cells = [];
  const cellsObj = isObject(desk.cells) ? desk.cells : {};

  if (!isObject(desk.cells)) {
    missing.push("cells");
  } else if (Object.keys(cellsObj).length !== CELL_ORDER.length) {
    invalid.push(`cells：只能有五格（目前 ${Object.keys(cellsObj).length} 格）`);
  }

  for (const key of CELL_ORDER) {
    const cell = blankCell(key);
    const c = cellsObj[key];
    if (!isObject(c)) {
      cell.missing.push(`cells.${key}`);
    } else {
      if (c.label !== CELL_LABELS[key]) {
        cell.invalid.push(`cells.${key}.label：要是「${CELL_LABELS[key]}」`);
      }
      VALIDATORS[key](c, cell);
    }
    // tenant 不完整時，五格都不能標綠（避免把沒店家資料的頁當完成）。
    if (!tenantOk) {
      cell.missing.push("tenant");
    }
    cell.status = cell.missing.length === 0 && cell.invalid.length === 0 ? "green" : "red";
    cells.push(cell);
  }

  for (const key of Object.keys(cellsObj)) {
    if (!CELL_ORDER.includes(key)) {
      invalid.push(`cells.${key}：不在五格內`);
    }
  }

  const ok =
    missing.length === 0 &&
    invalid.length === 0 &&
    cells.every((c) => c.status === "green");

  return { ok, missing, invalid, cells };
}
