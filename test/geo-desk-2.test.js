// geo-desk-2（gd-02）：由每週監測產出 L1／L2 並與上週比。
// 驗收：同題去重／缺資料 N/A／測試過。
// 跑法：node --test --test-timeout=120000 test/geo-desk-2.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { validateDesk } from "../functions/lib/desk-contract.js";
import {
  DEDUPE_RULE,
  buildAnswersCell,
  dedupeWeek,
  isoWeekLabel,
  normalizeMonitorDoc,
} from "../functions/lib/desk-answers.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");

const EXAMPLE_PATH = "desk/_example/desk.json";
const SCHEMA_PATH = "desk/desk.schema.json";
const CONTRACT_PATH = "desk/README.md";

const run = (week, platform, q, tier, extra = {}) => ({
  week_label: week,
  platform,
  question_id: q,
  tier,
  ...extra,
});

test("A1 同題去重：同週同平台同題取最高層級，跨平台分開算", () => {
  const slots = dedupeWeek([
    run("2026-W49", "gemini", "Q01", "mention"),
    run("2026-W49", "gemini", "Q01", "recommendation"),
    run("2026-W49", "perplexity", "Q01", "none"),
    run("2026-W49", "gemini", "Q01", "recommendation"),
  ]);

  assert.equal(slots.size, 2, "同平台同題只能算一次，跨平台是兩個位置");
  assert.equal(slots.get("gemini|Q01").tier, "recommendation", "取最高層級，不累加");
  assert.equal(slots.get("perplexity|Q01").tier, "none");
});

test("A2 產出 L1／L2 與上週比：分母是共同去重題數", () => {
  const current = [
    run("2026-W49", "gemini", "Q01", "mention"),
    run("2026-W49", "gemini", "Q01", "recommendation"),
    run("2026-W49", "gemini", "Q02", "none"),
    run("2026-W49", "gemini", "Q03", "recommendation"),
    run("2026-W49", "perplexity", "Q03", "mention"),
    run("2026-W49", "perplexity", "Q04", "mention"),
  ];
  const previous = [
    run("2026-W48", "gemini", "Q01", "mention"),
    run("2026-W48", "gemini", "Q02", "none"),
    run("2026-W48", "gemini", "Q03", "recommendation"),
    run("2026-W48", "perplexity", "Q03", "mention"),
    run("2026-W48", "perplexity", "Q04", "recommendation"),
  ];

  const cell = buildAnswersCell({
    currentRuns: current,
    previousRuns: previous,
    currentWeek: "2026-W49",
    previousWeek: "2026-W48",
  });

  assert.equal(cell.status, "ok");
  assert.equal(cell.label, "回答變化");
  assert.equal(cell.dedupe_rule, DEDUPE_RULE);
  // L1 提及含 L2 推薦；Q02 沒提及。
  assert.deepEqual(cell.l1_mention, { current: 4, previous: 4, of: 5 });
  // L2 推薦只看最高層級是 recommendation 的題。
  assert.deepEqual(cell.l2_recommend, { current: 2, previous: 2, of: 5 });
  assert.equal(cell.note, undefined, "兩週題數相同時不必加註");
});

test("A3 缺資料要 N/A，不可填 0 假裝有資料；N/A 可過契約驗證", () => {
  const previous = [run("2026-W48", "gemini", "Q01", "mention")];

  for (const [currentRuns, previousRuns, reason] of [
    [[], previous, "本週"],
    [previous, [], "上週"],
    [[], [], "兩週"],
  ]) {
    const cell = buildAnswersCell({
      currentRuns,
      previousRuns,
      currentWeek: "2026-W49",
      previousWeek: "2026-W48",
    });
    assert.equal(cell.status, "na", `${reason}缺資料要 N/A`);
    assert.equal(cell.l1_mention, undefined, "N/A 不可夾帶 L1 數字");
    assert.equal(cell.l2_recommend, undefined, "N/A 不可夾帶 L2 數字");
    assert.match(cell.note, /缺/, `${reason}要在 note 寫明缺哪一週`);
  }

  const desk = readJson(EXAMPLE_PATH);
  desk.cells.answers = buildAnswersCell({
    currentRuns: [],
    previousRuns: previous,
    currentWeek: "2026-W49",
    previousWeek: "2026-W48",
  });
  const result = validateDesk(desk);
  const cell = result.cells.find((c) => c.key === "answers");
  assert.equal(cell.status, "green", `N/A 寫法應可過：${cell.missing.concat(cell.invalid).join(", ")}`);
});

test("A4 契約擋下 N/A 夾帶數字", () => {
  const desk = readJson(EXAMPLE_PATH);
  desk.cells.answers = {
    label: "回答變化",
    status: "na",
    dedupe_rule: DEDUPE_RULE,
    note: "本週缺監測資料。",
    l1_mention: { current: 0, previous: 0, of: 1 },
  };
  const result = validateDesk(desk);
  const cell = result.cells.find((c) => c.key === "answers");
  assert.equal(cell.status, "red", "N/A 不能同時放 L1 數字");
  assert.ok(
    cell.invalid.some((m) => m.includes("cells.answers.l1_mention")),
    `要指出 l1_mention：${cell.invalid.join(", ")}`,
  );
});

test("A5 週別不符的條目不計入，避免把上週資料當本週", () => {
  const cell = buildAnswersCell({
    currentRuns: [run("2026-W48", "gemini", "Q01", "mention")],
    previousRuns: [run("2026-W47", "gemini", "Q01", "mention")],
    currentWeek: "2026-W49",
    previousWeek: "2026-W48",
  });
  assert.equal(cell.status, "na", "宣稱本週是 W49，就不能拿 W48 的資料充數");
});

test("A6 兩週題數不同時只比共同題，並在 note 說明", () => {
  const cell = buildAnswersCell({
    currentRuns: [
      run("2026-W49", "gemini", "Q01", "recommendation"),
      run("2026-W49", "gemini", "Q02", "none"),
    ],
    previousRuns: [
      run("2026-W48", "gemini", "Q01", "mention"),
      run("2026-W48", "gemini", "Q03", "recommendation"),
    ],
    currentWeek: "2026-W49",
    previousWeek: "2026-W48",
  });

  assert.equal(cell.status, "ok");
  assert.deepEqual(cell.l1_mention, { current: 1, previous: 1, of: 1 });
  assert.deepEqual(cell.l2_recommend, { current: 1, previous: 0, of: 1 });
  assert.match(cell.note, /共同/);
});

test("A7 監測原始檔可還原平台與週別", () => {
  const doc = {
    meta: { run_date: "2026-12-03", week_label: "2026-W49", brand_id: "showdou" },
    brands: {
      showdou: {
        results: [
          { question_id: "Q01", tier: "recommendation" },
          { question_id: "Q02", tier: "none" },
        ],
      },
    },
    openrouter: {
      meta: { brand_id: "showdou" },
      platforms: {
        chatgpt: { results: [{ question_id: "Q03", tier: "mention" }] },
      },
    },
  };

  const entries = normalizeMonitorDoc(doc, "showdou");
  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries.map((e) => `${e.platform}|${e.question_id}|${e.tier}|${e.week_label}`),
    [
      "gemini|Q01|recommendation|2026-W49",
      "gemini|Q02|none|2026-W49",
      "chatgpt|Q03|mention|2026-W49",
    ],
  );

  const cell = buildAnswersCell({
    current: doc,
    previous: {
      meta: { run_date: "2026-11-26", week_label: "2026-W48" },
      brands: { showdou: { results: [{ question_id: "Q01", tier: "mention" }] } },
    },
    brandId: "showdou",
    currentWeek: "2026-W49",
    previousWeek: "2026-W48",
  });
  assert.equal(cell.status, "ok");
  assert.deepEqual(cell.l1_mention, { current: 1, previous: 1, of: 1 });
});

test("A8 ISO 週別計算（跨年邊界用 ISO 年）", () => {
  assert.equal(isoWeekLabel("2026-12-03"), "2026-W49");
  assert.equal(isoWeekLabel("2026-11-26"), "2026-W48");
  assert.equal(isoWeekLabel("2026-01-01"), "2026-W01");
});

test("A9 已有範例仍全綠（契約回溯相容）", () => {
  const result = validateDesk(readJson(EXAMPLE_PATH));
  assert.equal(result.ok, true, JSON.stringify(result.cells, null, 2));
});

test("A11 舊版監測條目沒有 tier 時，依提及／名次回推層級", () => {
  const legacy = [
    {
      id: "Q01",
      run: 1,
      type: "unbranded",
      branded_prompt: false,
      ok: true,
      mentioned: true,
      rank: 3,
      own_site_cited: false,
      fact_errors: [],
      response_text: "1. 夏朵 SPA 美容美體\n2. 其他店家",
    },
    {
      id: "Q02",
      run: 1,
      type: "brand_fact",
      branded_prompt: true,
      ok: true,
      mentioned: true,
      rank: null,
      own_site_cited: false,
      fact_errors: [],
      response_text: "夏朵 SPA 美容美體提供臉部保養。",
    },
    {
      id: "Q03",
      run: 1,
      type: "unbranded",
      branded_prompt: false,
      ok: true,
      mentioned: false,
      rank: null,
      own_site_cited: false,
      fact_errors: [],
      response_text: "楠梓有幾家美容工作室。",
    },
  ];

  const slots = dedupeWeek(
    legacy.map((e) => ({ ...e, week_label: "2026-W49", platform: "gemini" })),
  );
  assert.equal(slots.get("gemini|Q01").tier, "recommendation", "未點名且有名次要算推薦");
  assert.equal(slots.get("gemini|Q02").tier, "mention", "品牌點名題最高只算提及");
  assert.equal(slots.get("gemini|Q03").tier, "none", "沒提及也沒引用官網");
});

test("A12 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const words = ["AI", "人工智慧", "優惠", "折扣", "限時"];
  for (const p of ["functions/lib/desk-answers.js", CONTRACT_PATH, SCHEMA_PATH, EXAMPLE_PATH]) {
    const text = readText(p);
    for (const word of words) {
      assert.ok(!text.includes(word), `${p} 命中禁字「${word}」`);
    }
  }
});
