// geo-desk-9（gd-09）：夏朵第一輪實跑（需求地圖 v1＋回寫題庫、12 題前後測、附數字）。
// 驗收：①需求地圖 v1＋回寫題庫 ②12 題前後測 ③附數字。
// 跑法：node --test --test-timeout=120000 test/geo-desk-9.test.js
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { TIER_ORDER, classifyEntryTier } from "../functions/lib/desk-answers.js";
import { CATEGORIES, classifyDemand } from "../functions/lib/desk-demands.js";
import { validateDesk } from "../functions/lib/desk-contract.js";
import {
  TWELVE_IDS,
  buildDemandMapV1,
  buildLibraryRevision,
  buildPrePostReport,
  checkWorkbenchLibrarySync,
} from "../functions/lib/desk-run-gd09.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIR = "desk/showdou-spa";
const SRC = `${DIR}/source`;

const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");

const CATEGORY_NAMES = CATEGORIES.map((c) => c.category);
const BANNED = ["AI", "人工智慧", "優惠", "折扣", "限時"];
const MEAT = ["牛肉", "豬肉", "雞肉", "羊肉", "海鮮", "葷食"];

// 12 題固定名單：P1 2 題、P2 2 題、P3 3 題、P4 2 題、P5 3 題，
// 型別為 unbranded／scenario／brand_fact 混合；第一次跑就固定，之後每輪同一組。
const QUESTIONS_20 = () => readJson(`${SRC}/questions-20.json`);
const TWELVE = () => readJson(`${SRC}/twelve-questions.json`);
const BEFORE = () => readJson(`${SRC}/pre-post-before.json`);
const AFTER = () => readJson(`${SRC}/pre-post-after.json`);

test("G1（驗收①）需求地圖 v1：20 句真題、至少 16 句歸類、占比合計 100", () => {
  const src = QUESTIONS_20();
  assert.equal(src.tenant, "showdou-spa");
  assert.equal(src.questions.length, 20, "需求地圖 v1 應為 20 句");
  for (const q of src.questions) {
    assert.ok(q.id && q.text && q.source, `題目缺欄位：${JSON.stringify(q)}`);
  }

  const out = buildDemandMapV1(src);
  const saved = readJson(`${DIR}/demand-map-v1.json`);
  assert.deepEqual(saved, out, "demand-map-v1.json 必須與產生器一致，不能手改");

  assert.ok(out.classified >= 16, `已分類 ${out.classified} 句，未達 16 句`);
  assert.equal(out.categories.length, 6);
  assert.equal(
    out.categories.reduce((a, c) => a + c.share, 0),
    100,
    "六類占比合計必須是 100"
  );
  for (const c of out.categories) {
    assert.ok(CATEGORY_NAMES.includes(c.category));
    assert.ok(Number.isInteger(c.count) && c.count >= 0);
    assert.ok(Number.isInteger(c.share) && c.share >= 0 && c.share <= 100);
  }
  assert.ok(out.top_needs.length >= 1 && out.top_needs.length <= 5);
  assert.ok(out.top_needs.reduce((a, n) => a + n.share, 0) <= 100);
  // 官網 FAQ 沒有衛生題：v1 要如實留缺口，不能自己補假題。
  const hygiene = out.categories.find((c) => c.category === "衛生環境");
  assert.equal(hygiene.count, 0);
  assert.ok(out.gaps.some((g) => g.category === "衛生環境"));
});

test("G2（驗收①）回寫題庫：原 2 題保留、新增 12 題、版號與歷史正確", () => {
  const original = readJson(`${SRC}/question-library-original.json`);
  assert.equal(original.revision, 0);
  assert.equal(original.entries.length, 2);

  const additions = TWELVE().questions.map((q) => ({
    id: q.library_id,
    text: q.text,
    type: q.library_type,
    category: q.category,
    source: q.source,
  }));
  const built = buildLibraryRevision({
    current: original,
    additions,
    reason: "gd-09 第一輪實跑：需求地圖 v1 前 12 題回寫題庫",
    at: "2026-12-04T12:00:00+08:00",
  });

  const saved = readJson(`${DIR}/question-library.json`);
  assert.deepEqual(saved, built, "question-library.json 必須與產生器一致");
  assert.equal(saved.revision, 1);
  assert.equal(saved.entries.length, 14);
  assert.equal(saved.history.length, 1);
  assert.deepEqual(saved.history[0].before, original.entries);
  assert.ok(saved.history[0].reason.includes("gd-09"));

  const ids = new Set(saved.entries.map((e) => e.id));
  assert.equal(ids.size, saved.entries.length, "題號不可重複");
  for (const id of ["Q01", "Q02", ...TWELVE_IDS.map((_, i) => `Q${31 + i}`)]) {
    assert.ok(ids.has(id), `缺題號 ${id}`);
  }
  for (const e of saved.entries) {
    assert.match(e.id, /^[A-Z][0-9]{2,4}$/);
    assert.ok(typeof e.text === "string" && e.text.trim());
    assert.ok(["brand", "unbranded"].includes(e.type));
  }

  // 正式題庫（工作台）若在本機，必須證實 gd-09 已回寫且後續演進（若已升版）皆承接自 gd-09、有歷史可稽。
  const applied = resolve(ROOT, "../anan-geo-workbench/work/showdou-spa/question_library.json");
  if (existsSync(applied)) {
    const sync = checkWorkbenchLibrarySync(JSON.parse(readFileSync(applied, "utf8")), saved);
    assert.equal(sync.ok, true, `工作台題庫未同步回寫：${sync.errors.join("；")}`);
  }
});

test("G3（驗收②）12 題前後測：同一組題、日期與層級都對得上", () => {
  assert.equal(TWELVE_IDS.length, 12);
  const map = TWELVE();
  assert.deepEqual(map.questions.map((q) => q.id), TWELVE_IDS);
  assert.equal(new Set(TWELVE_IDS).size, 12);

  const built = buildPrePostReport({
    before: BEFORE(),
    after: AFTER(),
    map,
  });
  const saved = readJson(`${DIR}/pre-post-12.json`);
  assert.deepEqual(saved, built, "pre-post-12.json 必須與產生器一致");

  assert.equal(saved.questions.length, 12);
  assert.equal(saved.rounds.before.date, "2026-12-02");
  assert.equal(saved.rounds.after.date, "2026-12-04");
  assert.equal(saved.rounds.before.platform, "gemini");
  assert.equal(saved.rounds.after.platform, "gemini");

  for (const q of saved.questions) {
    for (const side of ["before", "after"]) {
      const s = q[side];
      assert.ok(s.ok === true, `${q.id} ${side} 有呼叫失敗，不能算進前後測`);
      assert.ok(["none", "mention", "recommendation"].includes(s.tier));
      assert.equal(typeof s.mentioned, "boolean");
      assert.ok(Number.isInteger(s.fact_error_count));
      assert.equal(s.tier, maxTier(s.runs), `${q.id} ${side} 層級要用兩次重複的最高層級`);
    }
  }

  // 前後測必須是同一組題、同一平台，題目文字不可被改寫。
  for (let i = 0; i < 12; i += 1) {
    assert.equal(saved.questions[i].id, TWELVE_IDS[i]);
    assert.equal(saved.questions[i].text, map.questions[i].text);
  }
});

test("G4（驗收③）附數字：L1／L2／事實錯誤題數都由資料算出來，不是手填", () => {
  const report = readJson(`${DIR}/pre-post-12.json`);
  const s = report.summary;

  for (const side of ["before", "after"]) {
    assert.equal(s[side].l1_mention.of, 12);
    assert.equal(s[side].l2_recommend.of, 12);
    assert.ok(Number.isInteger(s[side].l1_mention.count));
    assert.ok(Number.isInteger(s[side].l2_recommend.count));
    assert.ok(s[side].l1_mention.count >= s[side].l2_recommend.count, "L2 必須包含在 L1 內");
    assert.ok(Number.isInteger(s[side].fact_error_questions));
  }

  const calc = (side, pred) => report.questions.filter((q) => pred(q[side])).length;
  assert.equal(s.before.l1_mention.count, calc("before", (x) => x.tier !== "none"));
  assert.equal(s.before.l2_recommend.count, calc("before", (x) => x.tier === "recommendation"));
  assert.equal(s.after.l1_mention.count, calc("after", (x) => x.tier !== "none"));
  assert.equal(s.after.l2_recommend.count, calc("after", (x) => x.tier === "recommendation"));
  assert.equal(s.before.fact_error_questions, calc("before", (x) => x.fact_error_count > 0));
  assert.equal(s.after.fact_error_questions, calc("after", (x) => x.fact_error_count > 0));

  assert.equal(s.delta.l1_mention, s.after.l1_mention.count - s.before.l1_mention.count);
  assert.equal(s.delta.l2_recommend, s.after.l2_recommend.count - s.before.l2_recommend.count);
  assert.deepEqual(
    s.changed_question_ids,
    report.questions.filter((q) => q.before.tier !== q.after.tier).map((q) => q.id)
  );
  // 兩輪都在同一週、且尚未投放：差異只能當基準變動，說明要寫清楚。
  assert.ok(s.note.includes("投放"));
  assert.ok(s.note.includes("不代表"));
});

test("G5 對外檔案零禁字、範例不放肉類與個資", () => {
  const files = [
    "functions/lib/desk-run-gd09.js",
    "functions/lib/desk-demands.js",
    "scripts/desk-run-gd09.mjs",
    `${DIR}/demand-map-v1.json`,
    `${DIR}/pre-post-12.json`,
    `${DIR}/question-library.json`,
    `${SRC}/questions-20.json`,
    `${SRC}/twelve-questions.json`,
    `${SRC}/pre-post-before.json`,
    `${SRC}/pre-post-after.json`,
    `${SRC}/question-library-original.json`,
  ];
  for (const f of files) {
    const text = readText(f);
    for (const word of BANNED) assert.ok(!text.includes(word), `${f} 命中禁字「${word}」`);
    for (const word of MEAT) assert.ok(!text.includes(word), `${f} 出現肉類字「${word}」`);
    assert.ok(!/@ylm6399e/.test(text), `${f} 不應放官方帳號或個資`);
  }
});

test("G6 需求地圖 top_needs 可直接進工作台契約", () => {
  const desk = readJson("desk/_example/desk.json");
  const map = readJson(`${DIR}/demand-map-v1.json`);
  desk.sample = false;
  desk.cells.researched.question_count = map.total;
  desk.cells.researched.top_needs = map.top_needs.map((n) => ({ ...n }));
  const result = validateDesk(desk);
  const researched = result.cells.find((c) => c.key === "researched");
  assert.equal(researched.status, "green");
});

test("G7 分類器回饋：會痛／痠要進效果安全，且不動到既有 20 句", () => {
  assert.equal(classifyDemand("做完會不會痛？").category, "效果安全");
  assert.equal(classifyDemand("肩頸很痠可以處理嗎？").category, "效果安全");
  // gd-06 的固定 20 句仍要維持至少 16 句正確（抽驗常用句，完整在 geo-desk-6）。
  const samples = [
    ["臉部保養一次多少錢？", "價格方案"],
    ["附近有停車場嗎", "地點停車"],
    ["男生可以做嗎", "適合誰"],
    ["做完臉會不會紅腫", "效果安全"],
    ["要提前預約嗎", "預約時段"],
    ["器具會消毒嗎", "衛生環境"],
  ];
  for (const [text, want] of samples) assert.equal(classifyDemand(text).category, want);
});

function maxTier(runs) {
  let best = "none";
  for (const r of runs || []) {
    const t = classifyEntryTier(r);
    if (TIER_ORDER[t] > TIER_ORDER[best]) best = t;
  }
  return best;
}
