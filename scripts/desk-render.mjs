#!/usr/bin/env node
// 店家工作台：把 desk.json 排成一頁 HTML。
// 用法：node scripts/desk-render.mjs <desk.json> [index.html]
//   - 給輸出路徑：寫檔（資料夾不存在會建立），並印出目標路徑。
//   - 沒給路徑：把 HTML 印到標準輸出。
// 離開碼：0＝成功；1＝讀不到或解析失敗；2＝用法錯誤；3＝命中對外禁字。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { assertCleanText } from "../functions/lib/desk-forbidden.js";
import { renderDeskPage } from "../functions/lib/desk-page.js";

const [, , input, output] = process.argv;
if (!input) {
  console.error("用法：node scripts/desk-render.mjs <desk.json> [index.html]");
  process.exit(2);
}

let desk;
try {
  desk = JSON.parse(readFileSync(resolve(process.cwd(), input), "utf8"));
} catch (err) {
  console.error(`讀不到或解析失敗：${input}`);
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
}

let html;
try {
  html = renderDeskPage(desk);
  // 產頁後再掃一次，連樣板與未來新增文字一起守。
  assertCleanText(html, "工作台頁面");
} catch (err) {
  if (err && err.code === "FORBIDDEN_TERM") {
    console.error(`對外禁字檢查未通過，已停止產頁：${input}`);
    console.error(err.message);
    process.exit(3);
  }
  throw err;
}

if (output) {
  const target = resolve(process.cwd(), output);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html, "utf8");
  console.log(`已寫入 ${target}（${Buffer.byteLength(html, "utf8")} bytes）`);
} else {
  process.stdout.write(html);
}
