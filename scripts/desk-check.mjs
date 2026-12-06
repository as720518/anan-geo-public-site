#!/usr/bin/env node
// 店家工作台 desk.json 檢查：逐格印紅／綠，缺欄直接列路徑。
// 用法：node scripts/desk-check.mjs desk/_example/desk.json
// 離開碼：0＝全綠；1＝有紅或缺檔；2＝用法錯誤。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { validateDesk } from "../functions/lib/desk-contract.js";

const file = process.argv[2];
if (!file) {
  console.error("用法：node scripts/desk-check.mjs <desk.json>");
  process.exit(2);
}

let desk;
try {
  desk = JSON.parse(readFileSync(resolve(process.cwd(), file), "utf8"));
} catch (err) {
  console.error(`讀不到或解析失敗：${file}`);
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
}

const result = validateDesk(desk);
const tenant = desk && desk.tenant ? desk.tenant : {};
console.log(`${tenant.slug || "(未填 slug)"} ／ ${tenant.name || "(未填店名)"}`);
if (tenant.period) console.log(`${tenant.period.start || "?"}～${tenant.period.end || "?"}`);
if (desk && desk.sample === true) console.log("（範例資料，不是店家實績）");

for (const cell of result.cells) {
  const mark = cell.status === "green" ? "綠" : "紅";
  console.log(`${mark} ${cell.label}`);
  for (const p of cell.missing) console.log(`   缺 ${p}`);
  for (const p of cell.invalid) console.log(`   錯 ${p}`);
}

if (result.missing.length || result.invalid.length) {
  console.log("整份：紅");
  for (const p of result.missing) console.log(`   缺 ${p}`);
  for (const p of result.invalid) console.log(`   錯 ${p}`);
}

process.exit(result.ok ? 0 : 1);
