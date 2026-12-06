// geo-desk-6（gd-06）：需求地圖分類器（6 類＋占比）。
// 驗收：20 句至少 16 句分類正確／占比合計 100%／測試過。
// 跑法：node --test --test-timeout=120000 test/geo-desk-6.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CATEGORIES,
  buildDemandMap,
  classifyDemand,
  toTopNeeds,
} from "../functions/lib/desk-demands.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");

// 20 句固定題組：4 價格、4 地點、3 適合誰、3 效果安全、3 預約時段、3 衛生環境。
// 句子是一般客人會問的說法，不對應任何一位客人的原文。
const CASES = [
  ["臉部保養一次多少錢？", "price"],
  ["做臉的課程怎麼收費", "price"],
  ["套票怎麼算", "price"],
  ["學生有比較便宜嗎", "price"],
  ["店在哪裡？怎麼去", "location"],
  ["附近有停車場嗎", "location"],
  ["從楠梓火車站走路會到嗎", "location"],
  ["有停車位嗎", "location"],
  ["男生可以做嗎", "fit"],
  ["孕婦適合嗎", "fit"],
  ["敏感肌可以來做臉嗎", "fit"],
  ["做完臉會不會紅腫", "effect"],
  ["痘疤做這個有效嗎", "effect"],
  ["做一次可以維持多久", "effect"],
  ["要提前預約嗎", "booking"],
  ["週末有開嗎", "booking"],
  ["晚上最晚幾點", "booking"],
  ["毛巾和床單有每天換嗎", "hygiene"],
  ["環境乾淨嗎", "hygiene"],
  ["器具會消毒嗎", "hygiene"],
];

const VALID_KEYS = new Set(CATEGORIES.map((c) => c.key));

test("G1 20 句至少 16 句分類正確，且只落在六類", () => {
  const wrong = [];
  for (const [text, expected] of CASES) {
    const got = classifyDemand(text);
    assert.ok(VALID_KEYS.has(got.key), `${text} 回傳非六類的 key：${got.key}`);
    assert.equal(typeof got.category, "string");
    if (got.key !== expected) wrong.push(`${text} → ${got.key}（應為 ${expected}）`);
  }
  const correct = CASES.length - wrong.length;
  assert.ok(correct >= 16, `只對 ${correct}/20：${wrong.join("；")}`);
});

test("G2 20 句占比合計剛好 100%，計數與題數一致", () => {
  const map = buildDemandMap(CASES.map(([text]) => text));
  assert.equal(map.total, 20);
  assert.equal(map.unknown_count, 0);
  assert.equal(map.coverage, 1);

  const countSum = map.categories.reduce((n, c) => n + c.count, 0);
  assert.equal(countSum, 20);

  for (const c of map.categories) {
    assert.ok(VALID_KEYS.has(c.key), `出現非六類：${c.key}`);
    assert.ok(Number.isInteger(c.share), `${c.key} 占比不是整數`);
    assert.ok(c.share >= 0 && c.share <= 100);
  }
  const shareSum = map.categories.reduce((n, c) => n + c.share, 0);
  assert.equal(shareSum, 100, `占比合計 ${shareSum}，不是 100`);

  assert.equal(map.categories[0].key, "price");
  assert.equal(map.categories[0].category, "價格方案");
  assert.equal(map.categories[5].category, "衛生環境");
});

test("G3 除不盡時用最大餘數法，合計仍是 100%", () => {
  const questions = [
    "多少錢",
    "收費怎麼算",
    "店在哪裡",
    "有停車位嗎",
    "男生可以做嗎",
    "痘疤有效嗎",
    "要預約嗎",
  ];
  const map = buildDemandMap(questions);
  assert.equal(map.total, 7);
  assert.deepEqual(
    map.categories.map((c) => c.count),
    [2, 2, 1, 1, 1, 0]
  );
  assert.deepEqual(
    map.categories.map((c) => c.share),
    [29, 29, 14, 14, 14, 0]
  );
  assert.equal(map.categories.reduce((n, c) => n + c.share, 0), 100);
});

test("G4 未分類另計、空輸入不除以零", () => {
  const mixed = buildDemandMap(["今天天氣如何", "你們幾點開門"]);
  assert.equal(mixed.total, 2);
  assert.equal(mixed.unknown_count, 1);
  assert.equal(mixed.coverage, 0.5);
  assert.equal(mixed.categories.reduce((n, c) => n + c.share, 0), 100);
  assert.match(mixed.note, /未分類/);

  const empty = buildDemandMap([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.coverage, 0);
  assert.equal(empty.status, "empty");
  for (const c of empty.categories) {
    assert.equal(c.count, 0);
    assert.equal(c.share, 0);
  }
  assert.ok(!Number.isNaN(empty.coverage));

  const skipped = buildDemandMap(["", null, "  ", "多少錢"]);
  assert.equal(skipped.total, 1);
  assert.equal(skipped.skipped, 3);

  assert.doesNotThrow(() => buildDemandMap(null));
});

test("G5 前 5 類給工作台 top_needs：降冪、每類唯一、合計不超過 100", () => {
  const map = buildDemandMap(CASES.map(([text]) => text));
  const top = toTopNeeds(map, 5);
  assert.equal(top.length, 5);
  const keys = top.map((t) => t.category);
  assert.equal(new Set(keys).size, 5);
  for (let i = 1; i < top.length; i += 1) {
    assert.ok(top[i - 1].share >= top[i].share, "沒有依占比降冪");
  }
  const sum = top.reduce((n, t) => n + t.share, 0);
  assert.ok(sum <= 100);
  assert.deepEqual(Object.keys(top[0]).sort(), ["category", "share"]);
});

test("G6 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const words = ["AI", "人工智慧", "優惠", "折扣", "限時"];
  const files = ["functions/lib/desk-demands.js", "desk/README.md"];
  for (const p of files) {
    const text = readText(p);
    for (const word of words) {
      assert.ok(!text.includes(word), `${p} 命中禁字「${word}」`);
    }
  }
});
