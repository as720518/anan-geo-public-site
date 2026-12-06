#!/usr/bin/env node
// 店家工作台：對外禁字掃描。
// 用法：node scripts/desk-forbidden-check.mjs <檔案...>
//   - 逐檔逐行找禁用詞，印出「檔案:行:詞」。
//   - 模組與測試本身必須寫出禁用詞才能檢查，不要拿來掃它們。
// 離開碼：0＝零命中；1＝有命中；2＝用法錯誤或讀不到檔。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { findForbidden } from "../functions/lib/desk-forbidden.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("用法：node scripts/desk-forbidden-check.mjs <檔案...>");
  process.exit(2);
}

let total = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(resolve(process.cwd(), file), "utf8");
  } catch (err) {
    console.error(`讀不到：${file}`);
    console.error(String(err && err.message ? err.message : err));
    process.exit(2);
  }

  text.split(/\r?\n/).forEach((line, i) => {
    for (const hit of findForbidden(line)) {
      total += 1;
      console.log(`${file}:${i + 1}: ${hit.term}（第 ${hit.index + 1} 字）`);
    }
  });
}

console.log(`${files.length} 個檔，${total} 命中`);
process.exit(total > 0 ? 1 : 0);
