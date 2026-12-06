#!/usr/bin/env node
// gd-12 提案輸出：把事實包套成可直接寄出的媒體／達人提案。
//
// 用法：
//   node scripts/desk-pitch.mjs <media|creator> [事實包.json] [--recipient 稱謂]
//   預設事實包：test/fixtures/pitch-showdou-spa.json
//
// 離開碼：0＝成功；1＝讀檔或產生失敗；2＝用法錯誤；3＝命中對外禁字（不輸出）。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { findForbidden } from "../functions/lib/desk-forbidden.js";
import { PITCH_KINDS, buildPitch, formatPitch } from "../functions/lib/desk-pitch.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_FACTS = "test/fixtures/pitch-showdou-spa.json";
const KINDS = PITCH_KINDS.map((k) => k.key);

function usage(message) {
  if (message) console.error(message);
  console.error("用法：node scripts/desk-pitch.mjs <media|creator> [事實包.json] [--recipient 稱謂]");
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length || args[0] === "--help") {
    usage();
    process.exit(2);
  }

  const kind = args[0];
  if (!KINDS.includes(kind)) {
    usage(`不認得的提案類型：${kind}（可用：${KINDS.join("、")}）`);
    process.exit(2);
  }

  let factsPath = DEFAULT_FACTS;
  let recipient = "";
  for (let i = 1; i < args.length; i += 1) {
    if (args[i] === "--recipient") {
      if (!args[i + 1]) {
        usage("--recipient 後面要接稱謂");
        process.exit(2);
      }
      recipient = args[i + 1];
      i += 1;
    } else if (args[i].startsWith("--")) {
      usage(`不認得的參數：${args[i]}`);
      process.exit(2);
    } else {
      factsPath = args[i];
    }
  }

  let facts;
  try {
    facts = JSON.parse(readFileSync(resolve(ROOT, factsPath), "utf8"));
  } catch (err) {
    console.error(`讀不到事實包：${factsPath}（${err.message}）`);
    process.exit(1);
  }

  let text;
  try {
    text = formatPitch(buildPitch(kind, { facts, recipient }));
  } catch (err) {
    console.error(`產生提案失敗：${err.message}`);
    process.exit(1);
  }

  const hits = findForbidden(text);
  if (hits.length) {
    for (const hit of hits) {
      console.error(`命中禁字：${hit.term}（第 ${hit.index + 1} 字）`);
    }
    console.error("提案含對外禁字，已停止輸出；請改寫後重跑。");
    process.exit(3);
  }

  process.stdout.write(text);
}

main();
