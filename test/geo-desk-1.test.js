// geo-desk-1（gd-01）：店家工作台 desk.json 契約＋範例＋schema。
// 驗收：五格齊／缺欄紅補齊綠／測試過。
// 跑法：node --test --test-timeout=120000 test/geo-desk-1.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CELL_LABELS,
  CELL_ORDER,
  REQUIRED_FIELDS,
  validateDesk,
} from "../functions/lib/desk-contract.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");

const EXAMPLE_PATH = "desk/_example/desk.json";
const SCHEMA_PATH = "desk/desk.schema.json";
const CONTRACT_PATH = "desk/README.md";

const clone = (v) => JSON.parse(JSON.stringify(v));

test("D1 五格齊：固定順序、標籤與範例都有", () => {
  assert.deepEqual(CELL_ORDER, [
    "researched",
    "published",
    "answers",
    "inquiries",
    "next",
  ]);
  assert.deepEqual(
    CELL_ORDER.map((k) => CELL_LABELS[k]),
    ["研究了什麼", "寫了什麼", "回答變化", "詢問來源", "下一步"],
  );

  const desk = readJson(EXAMPLE_PATH);
  for (const key of CELL_ORDER) {
    assert.ok(desk.cells[key], `範例缺格 ${key}`);
    assert.equal(desk.cells[key].label, CELL_LABELS[key], `${key} 標籤不符`);
  }
  assert.equal(Object.keys(desk.cells).length, 5, "只能有五格");
});

test("D2 範例完整時五格全綠", () => {
  const result = validateDesk(readJson(EXAMPLE_PATH));
  assert.equal(result.ok, true, JSON.stringify(result.cells, null, 2));
  assert.equal(result.cells.length, 5);
  for (const cell of result.cells) {
    assert.equal(cell.status, "green", `${cell.label} 應為綠：${cell.missing.concat(cell.invalid).join(", ")}`);
  }
});

test("D3 缺欄紅、補齊綠（逐格）", () => {
  const full = readJson(EXAMPLE_PATH);

  for (const key of CELL_ORDER) {
    const broken = clone(full);
    broken.cells[key] = {};
    const red = validateDesk(broken);
    const redCell = red.cells.find((c) => c.key === key);
    assert.equal(red.ok, false, `${key} 清空後 overall 應為紅`);
    assert.equal(redCell.status, "red", `${key} 清空後應為紅`);
    assert.ok(redCell.missing.length >= REQUIRED_FIELDS[key].length, `${key} 要列出缺欄`);
    assert.ok(
      redCell.missing.some((p) => p.startsWith(`cells.${key}.`)),
      `${key} 缺欄路徑要指向該格：${redCell.missing.join(", ")}`,
    );

    const fixed = validateDesk(full);
    assert.equal(
      fixed.cells.find((c) => c.key === key).status,
      "green",
      `${key} 補齊後應為綠`,
    );
  }
});

test("D4 缺 tenant 必填也紅，補上就綠", () => {
  const broken = clone(readJson(EXAMPLE_PATH));
  delete broken.tenant;
  const red = validateDesk(broken);
  assert.equal(red.ok, false);
  assert.ok(red.missing.includes("tenant"));
  assert.ok(red.cells.every((c) => c.status === "red"), "tenant 缺漏時五格都不可標綠");
});

test("D5 詢問來源未接通要標 N/A，不可填 0 假裝有資料", () => {
  const desk = clone(readJson(EXAMPLE_PATH));
  desk.cells.inquiries = { label: "詢問來源", status: "na" };
  const result = validateDesk(desk);
  const cell = result.cells.find((c) => c.key === "inquiries");
  assert.equal(cell.status, "green", `N/A 寫法應可過：${cell.missing.join(", ")}`);
  assert.equal(desk.cells.inquiries.count_30d, undefined, "N/A 時範例不填數字");

  const fakeZero = clone(readJson(EXAMPLE_PATH));
  fakeZero.cells.inquiries = { label: "詢問來源", status: "connected", count_30d: 0, sources: [] };
  const blocked = validateDesk(fakeZero);
  assert.equal(
    blocked.cells.find((c) => c.key === "inquiries").status,
    "red",
    "connected 卻沒有來源明細要紅",
  );
});

test("D6 schema 檔可解析，且列出五格與版本", () => {
  const schema = readJson(SCHEMA_PATH);
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema_version.const, "1.0");
  assert.deepEqual(schema.properties.cells.required, CELL_ORDER);
  assert.deepEqual(Object.keys(schema.properties.cells.properties), CELL_ORDER);
  assert.ok(schema.$defs.tenant, "schema 要有 tenant 定義");
  for (const key of CELL_ORDER) {
    assert.ok(schema.$defs[key], `schema 缺 $defs.${key}`);
  }
});

test("D7 契約文件寫明五格、紅綠規則與 N/A 規則", () => {
  const doc = readText(CONTRACT_PATH);
  for (const label of Object.values(CELL_LABELS)) {
    assert.ok(doc.includes(label), `契約缺「${label}」`);
  }
  assert.match(doc, /紅/);
  assert.match(doc, /綠/);
  assert.match(doc, /N\/A/);
  assert.match(doc, /desk\/<tenant>\/desk\.json/);
});

test("D8 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const words = ["AI", "人工智慧", "優惠", "折扣", "限時"];
  for (const p of [CONTRACT_PATH, SCHEMA_PATH, EXAMPLE_PATH]) {
    const text = readText(p);
    for (const word of words) {
      assert.ok(!text.includes(word), `${p} 命中禁字「${word}」`);
    }
  }
});
