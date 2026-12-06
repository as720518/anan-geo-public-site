// geo15-an-10a：anangeo.com 建 15–20 題固定題庫清單（品牌／非品牌）
// 跑法：node --test --test-timeout=120000 test/geo15-an-10a.test.js
// 驗收：題庫表放 docs/；分品牌／非品牌；題數 15–20；價格與事實母稿一致。
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DOC_PATH = "docs/題庫-15-20題-20261203.md";
const doc = existsSync(resolve(GEO_ROOT, DOC_PATH)) ? readFileSync(resolve(GEO_ROOT, DOC_PATH), "utf8") : "";

// 以碼位組禁字，避免測試檔本身出現字面禁詞
const W = (...cps) => String.fromCodePoint(...cps);
const BANNED_WORDS = [
  W(0x6211, 0x5011), // 我們
  W(0x512a, 0x60e0), // 優惠
  W(0x6298, 0x6263), // 折扣
  W(0x9650, 0x6642), // 限時
  W(0x4eba, 0x5de5, 0x667a, 0x6167), // 人工智慧
  W(0x4eba, 0x5de5, 0x667a, 0x80fd), // 人工智能
];

function questionRows() {
  return doc
    .split("\n")
    .filter((line) => /^\|\s*Q\d{2}\s*\|/.test(line))
    .map((line) => {
      const cells = line.split("|").map((s) => s.trim());
      return { id: cells[1], stage: cells[2], type: cells[3], q: cells[4], note: cells[5] };
    });
}

test("驗收 1：題庫檔放在 docs/，題數 15–20，題號連續且不重複", () => {
  assert.ok(doc.length > 0, `找不到題庫檔 ${DOC_PATH}`);
  const rows = questionRows();
  assert.ok(rows.length >= 15 && rows.length <= 20, `題數應為 15–20，實際 ${rows.length}`);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "題號不可重複");
  rows.forEach((row, i) => {
    assert.equal(row.id, `Q${String(i + 1).padStart(2, "0")}`, `第 ${i + 1} 列題號應為 Q${String(i + 1).padStart(2, "0")}`);
  });
});

test("驗收 2：分品牌／非品牌，兩類都有且加總等於總題數", () => {
  const rows = questionRows();
  const types = [...new Set(rows.map((r) => r.type))].sort();
  assert.deepEqual(types, ["品牌", "非品牌"].sort(), `類型只能有品牌／非品牌，實際 ${types.join("、")}`);
  const brand = rows.filter((r) => r.type === "品牌").length;
  const nonBrand = rows.filter((r) => r.type === "非品牌").length;
  assert.ok(brand >= 5, `品牌題至少 5 題，實際 ${brand}`);
  assert.ok(nonBrand >= 5, `非品牌題至少 5 題，實際 ${nonBrand}`);
  assert.equal(brand + nonBrand, rows.length, "品牌＋非品牌要等於總題數");
  assert.match(doc, new RegExp(`品牌[^\\n]*${brand}|${brand}[^\\n]*品牌`), "摘要要寫出品牌題數");
  assert.match(doc, new RegExp(`非品牌[^\\n]*${nonBrand}|${nonBrand}[^\\n]*非品牌`), "摘要要寫出非品牌題數");
});

test("驗收 3：三階段題庫，每階段至少 4 題，每題都是問句", () => {
  const rows = questionRows();
  const stages = [...new Set(rows.map((r) => r.stage))];
  assert.equal(stages.length, 3, `應有三個階段，實際 ${stages.length}`);
  for (const stage of stages) {
    const n = rows.filter((r) => r.stage === stage).length;
    assert.ok(n >= 4, `階段「${stage}」至少 4 題，實際 ${n}`);
  }
  for (const row of rows) {
    assert.match(row.q, /？$/, `${row.id} 題目要是問句：「${row.q}」`);
    assert.ok(row.q.length >= 8, `${row.id} 題目太短`);
    assert.ok(row.note.length >= 20, `${row.id} 抽樣觀察點太短，無法驗收`);
  }
});

test("驗收 4：價格與聯絡事實只用事實母稿現行版本，沒有舊價", () => {
  const all = doc;
  for (const fact of [
    "NT$3,800",
    "20 題",
    "5 個工作天",
    "NT$18,000",
    "NT$14,200",
    "NT$28,000",
    "NT$25,000",
    "NT$16,800",
    "NT$4,800",
    "NT$6,800",
    "NT$590",
    "@954pwtpz",
    "張簡俊男",
  ]) {
    assert.ok(all.includes(fact), `題庫缺少事實母稿現行資料：${fact}`);
  }
  assert.doesNotMatch(all, /NT\$2,000(?!\d)/, "不可出現已廢除的 2,000／月");
  assert.doesNotMatch(all, /開幕[^\n]*9\s*折/, "不可出現已廢除的開幕 9 折");
  assert.doesNotMatch(all, /老客戶介紹減/, "不可出現已廢除的介紹減 2,000");
  assert.doesNotMatch(all, /25%[～~-]40%/, "不可出現已廢除的 25%～40% 分潤");
  assert.doesNotMatch(all, /877\s*筆/, "不可出現已汰換的 877 筆");
  assert.ok(all.includes("不保證排名第一"), "要保留不保證排名的免責句");
});

test("驗收 5：對外文字主詞用阿男，不用我們／AI／人工智慧／優惠／折扣／限時", () => {
  for (const word of BANNED_WORDS) {
    assert.equal(doc.includes(word), false, `題庫不應出現「${word}」`);
  }
  assert.doesNotMatch(doc, /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/i, "題庫不應出現獨立 AI 字樣");
  assert.match(doc, /阿男/, "題庫主詞要出現阿男");
});
