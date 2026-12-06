// geo-desk-7（gd-07）：訪談 15 題產生器。
// 驗收：三角色各 5 題／零禁字／測試過。
// 跑法：node --test --test-timeout=120000 test/geo-desk-7.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  INTERVIEW_ROLES,
  TOTAL_QUESTIONS,
  buildInterview,
  formatInterview,
} from "../functions/lib/desk-interview.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const BANNED = ["AI", "人工智慧", "優惠", "折扣", "限時"];
const MEAT = ["肉", "牛", "豬", "雞", "羊", "海鮮", "葷"];

test("G1 三角色各有 5 題，合計 15 題", () => {
  assert.equal(INTERVIEW_ROLES.length, 3);
  assert.equal(TOTAL_QUESTIONS, 15);
  assert.deepEqual(
    INTERVIEW_ROLES.map((r) => r.key),
    ["owner", "staff", "booking"]
  );
  assert.deepEqual(
    INTERVIEW_ROLES.map((r) => r.label),
    ["老闆／店長", "服務人員", "預約客服"]
  );
  for (const role of INTERVIEW_ROLES) {
    assert.equal(role.questions.length, 5, `${role.label} 不是 5 題`);
    for (const q of role.questions) {
      assert.equal(typeof q, "string");
      assert.ok(q.trim().length > 0, `${role.label} 有空題`);
    }
  }
});

test("G2 產生器回傳固定順序、編號 1–15，題目不重複", () => {
  const out = buildInterview();
  assert.equal(out.total, 15);
  assert.equal(out.roles.length, 3);

  const all = [];
  let expectedNo = 1;
  for (const role of out.roles) {
    assert.equal(role.questions.length, 5);
    for (const q of role.questions) {
      assert.equal(q.no, expectedNo, `第 ${expectedNo} 題編號不對`);
      assert.equal(q.role, role.key);
      assert.equal(typeof q.text, "string");
      assert.ok(q.text.trim().length > 0);
      all.push(q.text);
      expectedNo += 1;
    }
  }
  assert.equal(all.length, 15);
  assert.equal(new Set(all).size, 15, "15 題有重複");
});

test("G3 可帶店名與行政區，只影響標頭，不動題目", () => {
  const plain = buildInterview();
  const named = buildInterview({ tenantName: "夏朵 SPA 美容美體", district: "楠梓區" });
  assert.equal(named.tenant, "夏朵 SPA 美容美體");
  assert.equal(named.district, "楠梓區");
  assert.deepEqual(
    named.roles.map((r) => r.questions.map((q) => q.text)),
    plain.roles.map((r) => r.questions.map((q) => q.text))
  );

  const blank = buildInterview({ tenantName: "  ", district: "" });
  assert.equal(blank.tenant, null);
  assert.equal(blank.district, null);
});

test("G4 可輸出可列印純文字，三角色與 15 題都在", () => {
  const text = formatInterview(buildInterview({ tenantName: "夏朵 SPA 美容美體" }));
  assert.match(text, /訪談題目/);
  assert.match(text, /夏朵 SPA 美容美體/);
  for (const role of INTERVIEW_ROLES) {
    assert.ok(text.includes(role.label), `純文字少了角色 ${role.label}`);
    for (const q of role.questions) {
      assert.ok(text.includes(q), `純文字少了題目 ${q}`);
    }
  }
  const numbered = text.match(/^\s*\d+\. /gm) || [];
  assert.equal(numbered.length, 15);
  assert.ok(text.endsWith("\n"));
});

test("G5 產生結果與對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const out = buildInterview({ tenantName: "夏朵 SPA 美容美體" });
  const text = formatInterview(out);
  const blobs = [
    ["functions/lib/desk-interview.js", readText("functions/lib/desk-interview.js")],
    ["desk/README.md", readText("desk/README.md")],
    ["產生的 15 題", JSON.stringify(out) + text],
  ];
  for (const [name, blob] of blobs) {
    for (const word of BANNED) {
      assert.ok(!blob.includes(word), `${name} 命中禁字「${word}」`);
    }
  }
});

test("G6 範例題目不放肉類（阿男吃素）", () => {
  const text = formatInterview(buildInterview());
  for (const word of MEAT) {
    assert.ok(!text.includes(word), `題目出現肉類字「${word}」`);
  }
});
