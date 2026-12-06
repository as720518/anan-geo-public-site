// geo15-an-10b：anangeo.com 建每題 3 次抽樣紀錄模板
// 跑法：node --test --test-timeout=120000 test/geo15-an-10b.test.js
// 驗收：模板放 docs/；欄位含日期／引擎／登入狀態／原答／引用；每題固定 3 次抽樣。
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DOC_PATH = "docs/抽樣紀錄模板-20261203.md";
const BANK_PATH = "docs/題庫-15-20題-20261203.md";
const doc = existsSync(resolve(GEO_ROOT, DOC_PATH)) ? readFileSync(resolve(GEO_ROOT, DOC_PATH), "utf8") : "";
const bank = existsSync(resolve(GEO_ROOT, BANK_PATH)) ? readFileSync(resolve(GEO_ROOT, BANK_PATH), "utf8") : "";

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

const ENGINES = ["ChatGPT", "Perplexity", "Gemini"];

function bankQuestions() {
  const map = new Map();
  for (const line of bank.split("\n")) {
    if (!/^\|\s*Q\d{2}\s*\|/.test(line)) continue;
    const cells = line.split("|").map((s) => s.trim());
    map.set(cells[1], cells[4]);
  }
  return map;
}

function questionSections() {
  const sections = [];
  for (const line of doc.split("\n")) {
    const m = line.match(/^### (Q\d{2})｜(.+?)\s*$/);
    if (m) sections.push({ id: m[1], question: m[2] });
  }
  return sections;
}

function sampleBlocks() {
  const blocks = [];
  const lines = doc.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^#### (Q\d{2})-([123])｜(ChatGPT|Perplexity|Gemini)\s*$/);
    if (!m) continue;
    const body = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^#{1,4}\s/.test(lines[j])) break;
      body.push(lines[j]);
    }
    blocks.push({ id: m[1], seq: Number(m[2]), engine: m[3], body: body.join("\n") });
  }
  return blocks;
}

function field(block, label) {
  const line = block.body.split("\n").find((l) => l.trimStart().startsWith(`- ${label}`));
  if (!line) return null;
  const idx = line.indexOf("：");
  return idx === -1 ? "" : line.slice(idx + 1).trim();
}

test("驗收 1：模板檔放 docs/，20 題與題庫逐題對應", () => {
  assert.ok(doc.length > 0, `找不到抽樣紀錄模板 ${DOC_PATH}`);
  const bankMap = bankQuestions();
  assert.equal(bankMap.size, 20, `題庫應有 20 題，實際 ${bankMap.size}`);
  const sections = questionSections();
  assert.equal(sections.length, 20, `模板應有 20 個題目區塊，實際 ${sections.length}`);
  sections.forEach((section, i) => {
    const id = `Q${String(i + 1).padStart(2, "0")}`;
    assert.equal(section.id, id, `第 ${i + 1} 個題目區塊應為 ${id}`);
    assert.equal(section.question, bankMap.get(id), `${id} 題目文字要與題庫一致`);
  });
});

test("驗收 2：每題固定 3 次抽樣，引擎為 ChatGPT／Perplexity／Gemini 各一次", () => {
  const blocks = sampleBlocks();
  assert.equal(blocks.length, 60, `應有 20 題 × 3 次 = 60 筆抽樣區塊，實際 ${blocks.length}`);
  for (let n = 1; n <= 20; n += 1) {
    const id = `Q${String(n).padStart(2, "0")}`;
    const own = blocks.filter((b) => b.id === id).sort((a, b) => a.seq - b.seq);
    assert.equal(own.length, 3, `${id} 應有 3 筆抽樣，實際 ${own.length}`);
    assert.deepEqual(own.map((b) => b.seq), [1, 2, 3], `${id} 抽樣次序應為 1、2、3`);
    assert.deepEqual(own.map((b) => b.engine), ENGINES, `${id} 三次引擎應為 ChatGPT、Perplexity、Gemini`);
  }
});

test("驗收 3：每次抽樣都有日期／引擎／登入狀態／原答／引用等欄位，且尚未預填假資料", () => {
  const blocks = sampleBlocks();
  for (const block of blocks) {
    const tag = `${block.id}-${block.seq}（${block.engine}）`;
    for (const label of ["抽樣日期", "引擎", "登入狀態", "原始回答", "引用來源", "事實判定", "是否主動點名"]) {
      assert.ok(
        block.body.split("\n").some((l) => l.trimStart().startsWith(`- ${label}`)),
        `${tag} 缺少欄位「${label}」`,
      );
    }
    assert.match(field(block, "抽樣日期"), /^$/, `${tag} 抽樣日期應留白，抽完才填`);
    assert.equal(field(block, "引擎"), block.engine, `${tag} 引擎欄要與標題一致`);
    assert.match(field(block, "登入狀態"), /^未登入/, `${tag} 預設登入狀態應為未登入`);
    assert.match(field(block, "原始回答"), /^$/, `${tag} 原始回答應留白，不可預填或編造`);
    assert.match(field(block, "引用來源"), /^$/, `${tag} 引用來源應留白，不可預填或編造`);
  }
});

test("驗收 4：附每題彙總表與改前改後對照，分母都是 3", () => {
  const rows = doc.split("\n").filter((line) => /^\|\s*Q\d{2}\s*\|/.test(line));
  assert.equal(rows.length, 20, `每題彙總表應有 20 列，實際 ${rows.length}`);
  rows.forEach((row, i) => {
    const cells = row.split("|").map((s) => s.trim());
    assert.equal(cells[1], `Q${String(i + 1).padStart(2, "0")}`, `彙總表第 ${i + 1} 列題號不對`);
    assert.ok(cells.filter((c) => c.includes("／3")).length >= 4, `彙總表 ${cells[1]} 要用「／3」呈現三次抽樣`);
  });
  assert.match(doc, /改前/, "要有改前對照");
  assert.match(doc, /改後/, "要有改後對照");
  assert.match(doc, /／60/, "總計分母要是 60（20 題 × 3 次）");
});

test("驗收 5：對外文字主詞用阿男，不用我們／AI／人工智慧／優惠／折扣／限時，也不用舊價", () => {
  for (const word of BANNED_WORDS) {
    assert.equal(doc.includes(word), false, `模板不應出現「${word}」`);
  }
  assert.doesNotMatch(doc, /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/i, "模板不應出現獨立 AI 字樣");
  assert.match(doc, /阿男/, "模板主詞要出現阿男");
  assert.doesNotMatch(doc, /NT\$2,000(?!\d)/, "不可出現已廢除的 2,000／月");
  assert.doesNotMatch(doc, /開幕[^\n]*9\s*折/, "不可出現已廢除的開幕 9 折");
  assert.doesNotMatch(doc, /老客戶介紹減/, "不可出現已廢除的介紹減 2,000");
  assert.doesNotMatch(doc, /25%[～~-]40%/, "不可出現已廢除的 25%～40% 分潤");
  assert.doesNotMatch(doc, /877\s*筆/, "不可出現已汰換的 877 筆");
});
