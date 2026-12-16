// geo-plans-scope-1（2026-12-16）：GEO 方案頁每一檔寫清「包含／不包含／怎麼驗收」
// 依據：GEO 執行手冊 §二十六、同業文章庫 82
// 驗收：
// 1. 7 檔方案（自助 590／990／年 9,900、半代操 4,800／6,800、全代操 16,800、健檢 3,800）每檔皆有包含／不包含／怎麼驗收三小段。
// 2. 健檢 3,800 標成「先小範圍試做」入口，說明做完可升級。
// 3. 價格數字一律不改；頁面與 ai/summary.json、.well-known/ard.json、ai-instructions/、llms.txt、llms-full.txt 逐字一致。
// 跑法：node --test --test-timeout=120000 test/geo-plans-scope-1.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");

const PLAN_IDS = [
  "self-1p-month",
  "self-all-month",
  "self-all-year",
  "semi-8x2",
  "semi-12x3",
  "full-geo",
  "entry-audit",
];

const HOME_PLAN_IDS = ["entry-audit", "self-1p-month", "semi-8x2", "semi-12x3", "full-geo"];

const SCOPE_LABELS = {
  includes: "包含",
  excludes: "不包含",
  acceptance: "怎麼驗收",
};

const norm = (s) =>
  String(s ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** 從 HTML 區塊抽出包含／不包含／怎麼驗收三小段 */
export function extractScopeFromHtml(blockHtml) {
  const out = {};
  for (const [key, label] of Object.entries(SCOPE_LABELS)) {
    const re = new RegExp(
      `<div[^>]*class="[^"]*(?:gp-scope-item|card-scope-item|ai-scope-item)[^"]*"[^>]*data-scope="${key}"[^>]*>\\s*<dt[^>]*>([\\s\\S]*?)<\\/dt>\\s*<dd[^>]*>([\\s\\S]*?)<\\/dd>\\s*<\\/div>`
    );
    const m = String(blockHtml ?? "").match(re);
    if (!m) continue;
    out[key] = { label: norm(m[1]), text: norm(m[2]) };
  }
  return out;
}

/** 比對頁面三段與 ai/summary.json 是否完整且逐字一致；回傳錯誤訊息陣列 */
export function validatePlanScopeConsistency(planId, htmlScope, summaryPlan) {
  const errs = [];
  if (!summaryPlan || typeof summaryPlan !== "object") {
    errs.push(`${planId}：ai/summary.json 缺少方案資料`);
    return errs;
  }
  const s = summaryPlan.scope;
  if (!s || typeof s !== "object") {
    errs.push(`${planId}：ai/summary.json 缺少 scope 物件`);
    return errs;
  }
  for (const [key, label] of Object.entries(SCOPE_LABELS)) {
    const item = htmlScope?.[key];
    if (!item || !item.text) {
      errs.push(`${planId}：頁面缺少「${label}」小段`);
      continue;
    }
    if (item.label !== label) {
      errs.push(`${planId}：標籤應為「${label}」，實際為「${item.label}」`);
    }
    if (typeof s[key] !== "string" || !s[key].trim()) {
      errs.push(`${planId}：ai/summary.json scope.${key} 空白`);
      continue;
    }
    if (item.text !== s[key]) {
      errs.push(`${planId}：「${label}」頁面與 ai/summary.json 不一致`);
    }
    const noteNeed = `${label}：${s[key]}`;
    if (!String(summaryPlan.note ?? "").includes(noteNeed)) {
      errs.push(`${planId}：ai/summary.json note 缺少「${label}」逐字內容`);
    }
  }
  return errs;
}

function getAllCard(allHtml, planId) {
  const m = allHtml.match(new RegExp(`<article class="gp-card[^"]*" data-gp-plan="${planId}">([\\s\\S]*?)<\\/article>`));
  assert.ok(m, `all/index.html 找不到方案卡 ${planId}`);
  return m[1];
}

function getHomeScopeBlock(homeHtml, planId) {
  const m = homeHtml.match(new RegExp(`<div[^>]*data-home-plan-scope="${planId}"[^>]*>([\\s\\S]*?)<\\/div>\\s*(?:<!-- /home-plan-scope -->)`));
  assert.ok(m, `index.html 找不到方案範圍區塊 ${planId}`);
  return m[1];
}

function getAiInstructionsRow(aiHtml, planId) {
  const m = aiHtml.match(new RegExp(`<tr[^>]*data-ai-plan="${planId}"[^>]*>([\\s\\S]*?)<\\/tr>`));
  assert.ok(m, `ai-instructions/index.html 找不到方案列 ${planId}`);
  return m[1];
}

test("S1 /all/ 7 檔方案每檔皆有「包含／不包含／怎麼驗收」三小段，且與 ai/summary.json 逐字一致", () => {
  const allHtml = read("all/index.html");
  const summary = JSON.parse(read("ai/summary.json"));
  const summaryById = Object.fromEntries(summary.pricing.map((p) => [p.id, p]));

  for (const id of PLAN_IDS) {
    const cardHtml = getAllCard(allHtml, id);
    const scope = extractScopeFromHtml(cardHtml);
    const errs = validatePlanScopeConsistency(id, scope, summaryById[id]);
    assert.deepEqual(errs, [], errs.join("；"));
    for (const key of Object.keys(SCOPE_LABELS)) {
      assert.ok(scope[key].text.length >= 20, `${id}.${key} 內容過短`);
    }
  }
});

test("S2 健檢 3,800 標成「先小範圍試做」入口並說明做完可升級（頁面與 AI 檔案同步）", () => {
  const allHtml = read("all/index.html");
  const homeHtml = read("index.html");
  const summary = JSON.parse(read("ai/summary.json"));
  const ard = JSON.parse(read(".well-known/ard.json"));
  const aiHtml = read("ai-instructions/index.html");

  const auditCard = getAllCard(allHtml, "entry-audit");
  assert.match(auditCard, /先小範圍試做/, "all/index.html 健檢卡應標示先小範圍試做");
  assert.match(auditCard, /升級/, "all/index.html 健檢卡應說明做完可升級");

  const homePricing = homeHtml.match(/<section class="act" id="pricing">([\s\S]*?)<\/section>/)?.[1] || "";
  assert.match(homePricing, /先小範圍試做/, "index.html 健檢卡應標示先小範圍試做");
  assert.match(homePricing, /升級/, "index.html 健檢卡應說明做完可升級");

  const auditSummary = summary.pricing.find((p) => p.id === "entry-audit");
  assert.ok(auditSummary?.trial_entry, "ai/summary.json entry-audit 應有 trial_entry");
  assert.match(auditSummary.trial_entry, /先小範圍試做/);
  assert.match(auditSummary.trial_entry, /升級/);
  assert.ok(auditSummary.note.includes(auditSummary.trial_entry), "ai/summary.json entry-audit note 應含 trial_entry 逐字內容");
  assert.ok(norm(auditCard).includes(auditSummary.trial_entry), "all/index.html 健檢卡應含 trial_entry 逐字內容");
  assert.equal(ard.planScopes?.["entry-audit"]?.trialEntry, auditSummary.trial_entry, ".well-known/ard.json entry-audit trialEntry 應逐字一致");
  assert.ok(norm(getAiInstructionsRow(aiHtml, "entry-audit")).includes(auditSummary.trial_entry), "ai-instructions/index.html 健檢列應含 trial_entry 逐字內容");
});

test("S3 .well-known/ard.json、ai-instructions/、index.html、llms.txt、llms-full.txt 與 ai/summary.json 逐字一致", () => {
  const summary = JSON.parse(read("ai/summary.json"));
  const ard = JSON.parse(read(".well-known/ard.json"));
  const aiHtml = read("ai-instructions/index.html");
  const homeHtml = read("index.html");
  const llms = read("llms.txt");
  const llmsFull = read("llms-full.txt");

  const ldScripts = [...aiHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(ldScripts.length, 1);
  const ldDoc = JSON.parse(ldScripts[0][1]);
  const serviceNode = ldDoc["@graph"].find((n) => n["@type"] === "Service");
  const offersBySku = Object.fromEntries(
    serviceNode.hasOfferCatalog.itemListElement.filter((o) => o.sku).map((o) => [o.sku, o])
  );

  for (const id of PLAN_IDS) {
    const sp = summary.pricing.find((p) => p.id === id);
    assert.ok(sp?.scope, `summary.json 缺少 ${id}.scope`);

    // .well-known/ard.json
    const ardScope = ard.planScopes?.[id];
    assert.ok(ardScope, `.well-known/ard.json 缺少 planScopes.${id}`);
    assert.equal(ardScope.includes, sp.scope.includes, `ard.json ${id}.includes 不一致`);
    assert.equal(ardScope.excludes, sp.scope.excludes, `ard.json ${id}.excludes 不一致`);
    assert.equal(ardScope.acceptance, sp.scope.acceptance, `ard.json ${id}.acceptance 不一致`);

    // ai-instructions/index.html 可見表格與 JSON-LD
    const rowHtml = getAiInstructionsRow(aiHtml, id);
    const rowScope = extractScopeFromHtml(rowHtml);
    assert.deepEqual(validatePlanScopeConsistency(id, rowScope, sp), [], `ai-instructions 表格 ${id} 不一致`);

    const offer = offersBySku[id];
    assert.ok(offer, `ai-instructions JSON-LD 缺少 Offer ${id}`);
    for (const [key, label] of Object.entries(SCOPE_LABELS)) {
      const phrase = `${label}：${sp.scope[key]}`;
      assert.ok(offer.description.includes(phrase), `ai-instructions JSON-LD ${id} 缺少「${label}」逐字內容`);
      assert.ok(llms.includes(phrase), `llms.txt ${id} 缺少「${label}」逐字內容`);
      assert.ok(llmsFull.includes(phrase), `llms-full.txt ${id} 缺少「${label}」逐字內容`);
    }
  }

  // index.html 報價區（主力 3 卡＋展開區 2 檔）
  for (const id of HOME_PLAN_IDS) {
    const sp = summary.pricing.find((p) => p.id === id);
    const block = getHomeScopeBlock(homeHtml, id);
    const scope = extractScopeFromHtml(block);
    assert.deepEqual(validatePlanScopeConsistency(id, scope, sp), [], `index.html ${id} 不一致`);
  }
});

test("S4 守門：新增範圍文字不含禁字、不新增獨立 AI 或未授權保證字樣、不出現我們／獨立它", () => {
  const summary = JSON.parse(read("ai/summary.json"));
  const W = (...cps) => String.fromCodePoint(...cps);
  const banned = [
    W(0x512a, 0x60e0), // 優惠
    W(0x6298, 0x6263), // 折扣
    W(0x9650, 0x6642), // 限時
    W(0x9650, 0x91cf), // 限量
    W(0x4eba, 0x5de5, 0x667a, 0x6167), // 人工智慧
    W(0x4eba, 0x5de5, 0x667a, 0x80fd), // 人工智能
    W(0x6211, 0x5011), // 我們
  ];
  for (const id of PLAN_IDS) {
    const sp = summary.pricing.find((p) => p.id === id);
    const texts = [sp.scope.includes, sp.scope.excludes, sp.scope.acceptance, sp.trial_entry || ""].join("\n");
    for (const w of banned) {
      assert.equal(texts.includes(w), false, `${id} scope 含禁字「${w}」`);
    }
    assert.equal(/(?<![不])保證/.test(texts), false, `${id} scope 不得出現正面保證字樣`);
    assert.equal(texts.replace(/其他/g, "").includes("它"), false, `${id} scope 不得出現獨立「它」`);
    assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/.test(texts), false, `${id} scope 不得新增獨立 AI 字樣`);
  }
});

test("S5 失敗路徑：缺少段落或文字不一致時 validatePlanScopeConsistency 確實報錯", () => {
  const goodSummary = {
    note: "包含：A 不包含：B 怎麼驗收：C",
    scope: { includes: "A", excludes: "B", acceptance: "C" },
  };
  const goodHtml = {
    includes: { label: "包含", text: "A" },
    excludes: { label: "不包含", text: "B" },
    acceptance: { label: "怎麼驗收", text: "C" },
  };
  assert.deepEqual(validatePlanScopeConsistency("x", goodHtml, goodSummary), []);
  assert.ok(validatePlanScopeConsistency("x", { includes: goodHtml.includes }, goodSummary).length >= 2);
  assert.ok(
    validatePlanScopeConsistency(
      "x",
      { ...goodHtml, acceptance: { label: "怎麼驗收", text: "改壞" } },
      goodSummary
    ).length >= 1
  );
  assert.ok(validatePlanScopeConsistency("x", goodHtml, null).length >= 1);
});
