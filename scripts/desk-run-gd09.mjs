#!/usr/bin/env node
// gd-09 第一輪實跑：由來源檔產生三份交件資料。
//   1) desk/showdou-spa/demand-map-v1.json
//   2) desk/showdou-spa/pre-post-12.json
//   3) desk/showdou-spa/question-library.json（題庫回寫副本）
//
// 用法：
//   node scripts/desk-run-gd09.mjs
//   node scripts/desk-run-gd09.mjs --write-library   # 同步寫回工作台題庫
//
// 離開碼：0＝成功；1＝讀檔或產生失敗；2＝用法錯誤。
// 全程不連網、不呼叫模型；數字只由來源檔算出來。
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildDemandMapV1,
  buildLibraryRevision,
  buildPrePostReport,
  planLibraryWriteback,
} from "../functions/lib/desk-run-gd09.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_DIR = resolve(ROOT, "desk/showdou-spa");
const OUT_DIR = process.env.DESK_GD09_OUT_DIR ? resolve(process.env.DESK_GD09_OUT_DIR) : DEFAULT_DIR;
const SRC = resolve(DEFAULT_DIR, "source");
const LIBRARY_TARGET = process.env.DESK_GD09_LIBRARY_TARGET
  ? resolve(process.env.DESK_GD09_LIBRARY_TARGET)
  : resolve(ROOT, "../anan-geo-workbench/work/showdou-spa/question_library.json");
const REASON = "gd-09 第一輪實跑：需求地圖 v1 前 12 題回寫題庫";
const AT = "2026-12-04T12:00:00+08:00";

function readJson(p) {
  return JSON.parse(readFileSync(p, "utf8"));
}

function writeJsonAtomic(p, obj) {
  const dir = dirname(p);
  mkdirSync(dir, { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
    renameSync(tmp, p);
  } catch (err) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // 清除暫存失敗不蓋過原本的寫入錯誤
    }
    throw err;
  }
}

function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--write-library");
  if (unknown.length) {
    console.error(`不認得的參數：${unknown.join(" ")}`);
    console.error("用法：node scripts/desk-run-gd09.mjs [--write-library]");
    process.exit(2);
  }

  const questions = readJson(resolve(SRC, "questions-20.json"));
  const twelve = readJson(resolve(SRC, "twelve-questions.json"));
  const before = readJson(resolve(SRC, "pre-post-before.json"));
  const after = readJson(resolve(SRC, "pre-post-after.json"));
  const original = readJson(resolve(SRC, "question-library-original.json"));

  const demandMap = buildDemandMapV1(questions);
  writeJsonAtomic(resolve(OUT_DIR, "demand-map-v1.json"), demandMap);

  const prePost = buildPrePostReport({ before, after, map: twelve });
  writeJsonAtomic(resolve(OUT_DIR, "pre-post-12.json"), prePost);

  const additions = twelve.questions.map((q) => ({
    id: q.library_id,
    text: q.text,
    type: q.library_type,
    category: q.category,
    source: q.source,
  }));
  const library = buildLibraryRevision({ current: original, additions, reason: REASON, at: AT });
  writeJsonAtomic(resolve(OUT_DIR, "question-library.json"), library);

  if (args.includes("--write-library")) {
    if (!existsSync(LIBRARY_TARGET)) throw new Error(`找不到工作台題庫：${LIBRARY_TARGET}`);
    const targetDoc = readJson(LIBRARY_TARGET);
    const plan = planLibraryWriteback({ targetDoc, nextLibrary: library });
    if (plan.action === "noop") {
      console.log(plan.reason);
    } else if (plan.action === "write") {
      const bak = `${LIBRARY_TARGET}.bak-20261204-gd-09`;
      if (!existsSync(bak)) copyFileSync(LIBRARY_TARGET, bak);
      writeJsonAtomic(LIBRARY_TARGET, library);
      console.log(`已回寫工作台題庫：${LIBRARY_TARGET}`);
    } else {
      throw new Error(plan.reason);
    }
  }

  console.log(`需求地圖 v1：${demandMap.total} 句／已分類 ${demandMap.classified} 句／`
    + `未分類 ${demandMap.unknown_count} 句／覆蓋率 ${(demandMap.coverage * 100).toFixed(1)}%`);
  console.log(`占比：${demandMap.categories.map((c) => `${c.category} ${c.share}%`).join("、")}`);
  console.log(`前 12 題（前／後）：L1 ${prePost.summary.before.l1_mention.count}→`
    + `${prePost.summary.after.l1_mention.count}、L2 ${prePost.summary.before.l2_recommend.count}→`
    + `${prePost.summary.after.l2_recommend.count}、事實錯誤題數 `
    + `${prePost.summary.before.fact_error_questions}→${prePost.summary.after.fact_error_questions}`);
  console.log(`變動題：${prePost.summary.changed_question_ids.join("、") || "無"}`);
  process.exit(0);
}

try {
  main();
} catch (err) {
  console.error(String(err && err.stack ? err.stack : err));
  process.exit(1);
}
