// geo-plans-scope-1（2026-12-16）＋ 補件 fx1：GEO 方案頁每一檔寫清「包含／不包含／怎麼驗收」與阿男裁定頻率表
// 依據：GEO 執行手冊 §二十六、同業文章庫 82、阿男裁定-頻率-20261216.md、判定-20261216-geo-plans-scope-1-codex.md
// 驗收：
// 1. 7 檔方案（自助 590／990／年 9,900、半代操 4,800／6,800、全代操 16,800、健檢 3,800）每檔皆有包含／不包含／怎麼驗收三小段。
// 2. 健檢 3,800 標成「先小範圍試做」入口，說明做完可升級。
// 3. 價格數字一律不改；頁面與 ai/summary.json、.well-known/ard.json、ai-instructions/、llms.txt、llms-full.txt 逐字一致。
// 4. 每檔「包含」依阿男裁定-頻率-20261216.md 寫入頻率三項（檢查 AI 怎麼講你、挖新問句、改網頁）與必寫一句不保證每次有新問題，
//    消除自助版「不含定期監測報告」矛盾，並保留半代操／全代操既有每月同題復測約定。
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

const FREQ_DISCLAIMER = "頻率是「多久檢查一次」，不保證每次都有新問題（流量小的網站本來就不常有新題目）。";

const EXPECTED_FREQUENCY = {
  "entry-audit": {
    check_ai: "一次完整檢查",
    mine_queries: "一次",
    update_pages: "給改法清單，客人自己改",
    mustInclude: ["檢查 AI 怎麼講你：一次完整檢查", "挖新問句：一次", "改網頁：給改法清單，客人自己改"],
  },
  "self-1p-month": {
    check_ai: "每月一次報告",
    mine_queries: "每月",
    update_pages: "客人自己改",
    mustInclude: ["檢查 AI 怎麼講你：每月一次報告", "挖新問句：每月", "改網頁：客人自己改"],
  },
  "self-all-month": {
    check_ai: "每月一次報告",
    mine_queries: "每月",
    update_pages: "客人自己改",
    mustInclude: ["檢查 AI 怎麼講你：每月一次報告", "挖新問句：每月", "改網頁：客人自己改"],
  },
  "self-all-year": {
    check_ai: "每月一次報告",
    mine_queries: "每月",
    update_pages: "客人自己改",
    mustInclude: ["檢查 AI 怎麼講你：每月一次報告", "挖新問句：每月", "改網頁：客人自己改"],
  },
  "semi-8x2": {
    check_ai: "每 7 天",
    mine_queries: "每 7 天",
    update_pages: "每月改 1 頁（新建服務或決策頁或依探針微調舊頁 5% 關鍵段）",
    mustInclude: ["檢查 AI 怎麼講你：每 7 天", "挖新問句：每 7 天", "改網頁：每月改 1 頁", "每月同題復測 1 次"],
  },
  "semi-12x3": {
    check_ai: "每 5 天",
    mine_queries: "每 5 天",
    update_pages: "每月改 2 頁（新建服務或決策頁或依探針微調舊頁 5% 關鍵段）",
    mustInclude: ["檢查 AI 怎麼講你：每 5 天", "挖新問句：每 5 天", "改網頁：每月改 2 頁", "每月同題復測 1 次"],
  },
  "full-geo": {
    check_ai: "每 3 天",
    mine_queries: "每 3 天",
    update_pages: "有問題 3 天內改好",
    mustInclude: ["檢查 AI 怎麼講你：每 3 天", "挖新問句：每 3 天", "改網頁：有問題 3 天內改好", "每月就 ChatGPT、Gemini、Perplexity、Google AIO 共 20 題 80 格同題復測 1 次"],
  },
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

test("S4 守門：新增範圍文字不含禁字、不出現正面保證、不出現裁定外獨立 AI、不出現我們／獨立它", () => {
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
    assert.ok(sp?.scope, `summary.json 缺少 ${id}.scope`);
    const texts = [sp.scope.includes, sp.scope.excludes, sp.scope.acceptance, sp.trial_entry || ""].join("\n");
    for (const w of banned) {
      assert.equal(texts.includes(w), false, `${id} scope 含禁字「${w}」`);
    }
    assert.equal(/(?<![不])保證/.test(texts), false, `${id} scope 不得出現正面保證字樣`);
    assert.equal(texts.replace(/其他/g, "").includes("它"), false, `${id} scope 不得出現獨立「它」`);
    // 僅允許阿男 12-16 裁定逐字句「檢查 AI 怎麼講你」中的 AI
    const withoutRulingAi = texts.replace(/檢查 AI 怎麼講你/g, "");
    assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/.test(withoutRulingAi), false, `${id} scope 不得新增裁定外獨立 AI 字樣`);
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

test("S6 頻率裁定（fx1）：每檔「包含」含阿男 12-16 裁定頻率三項與不保證每次有新問題句，且消除自助不含定期報告矛盾", () => {
  const summary = JSON.parse(read("ai/summary.json"));
  const ard = JSON.parse(read(".well-known/ard.json"));
  const allHtml = read("all/index.html");
  const homeHtml = read("index.html");

  for (const id of PLAN_IDS) {
    const exp = EXPECTED_FREQUENCY[id];
    const sp = summary.pricing.find((p) => p.id === id);
    assert.ok(sp?.scope?.includes, `summary.json 缺少 ${id}.scope.includes`);
    assert.ok(sp.scope.includes.includes(FREQ_DISCLAIMER), `${id} scope.includes 缺少必寫不保證句`);
    for (const phrase of exp.mustInclude) {
      assert.ok(sp.scope.includes.includes(phrase), `${id} scope.includes 缺少頻率句「${phrase}」`);
    }
    if (id.startsWith("self-")) {
      const joined = `${sp.scope.includes}\n${sp.scope.excludes}\n${sp.scope.acceptance}`;
      assert.equal(/不含定期搜尋助理監測復測|不含定期監測報告/.test(joined), false, `${id} 不得再寫不含定期監測報告`);
    }
    assert.deepEqual(
      sp.scope.frequency,
      {
        check_ai: exp.check_ai,
        mine_queries: exp.mine_queries,
        update_pages: exp.update_pages,
        disclaimer: FREQ_DISCLAIMER,
      },
      `${id} summary.json frequency 結構不符`
    );
    assert.deepEqual(
      ard.planScopes?.[id]?.frequency,
      {
        checkAi: exp.check_ai,
        mineQueries: exp.mine_queries,
        updatePages: exp.update_pages,
        disclaimer: FREQ_DISCLAIMER,
      },
      `${id} ard.json frequency 結構不符`
    );

    const cardScope = extractScopeFromHtml(getAllCard(allHtml, id));
    assert.ok(cardScope.includes?.text?.includes(FREQ_DISCLAIMER), `/all/ ${id} 缺少必寫不保證句`);
    for (const phrase of exp.mustInclude) {
      assert.ok(cardScope.includes?.text?.includes(phrase), `/all/ ${id} 缺少頻率句「${phrase}」`);
    }
  }

  for (const id of HOME_PLAN_IDS) {
    const exp = EXPECTED_FREQUENCY[id];
    const homeScope = extractScopeFromHtml(getHomeScopeBlock(homeHtml, id));
    assert.ok(homeScope.includes?.text?.includes(FREQ_DISCLAIMER), `index.html ${id} 缺少必寫不保證句`);
    for (const phrase of exp.mustInclude) {
      assert.ok(homeScope.includes?.text?.includes(phrase), `index.html ${id} 缺少頻率句「${phrase}」`);
    }
  }
});

// ── fx1（2026-12-17，Claude 補件）：每月同題復測 vs 檢查頻率 的區別說明，以及純函式失敗路徑 ──
export const RETEST_VS_FREQ =
  "；每月同題復測是拿同一批 20 題做月度比對，下面的頻率是平時多久檢查一次，兩者分開進行——";
const MANAGED_IDS = ["semi-8x2", "semi-12x3", "full-geo"];
const SELF_IDS = ["self-1p-month", "self-all-month", "self-all-year"];

/** 檢查單一方案「包含」文字是否符合 12-16 頻率裁定；回傳問題清單（空陣列＝通過）。非字串／未知方案一律報錯，不丟例外。 */
export function checkFrequencyText(planId, includesText) {
  const issues = [];
  const exp = EXPECTED_FREQUENCY[planId];
  if (!exp) return [`未知方案 ${String(planId)}`];
  if (typeof includesText !== "string" || includesText.trim() === "") return [`${planId} 包含文字為空或非字串`];
  if (!includesText.includes(FREQ_DISCLAIMER)) issues.push(`${planId} 缺必寫句`);
  for (const p of exp.mustInclude) if (!includesText.includes(p)) issues.push(`${planId} 缺「${p}」`);
  // 不得混入別檔的檢查頻率（例如 4,800 寫成每 5 天）
  for (const [otherId, o] of Object.entries(EXPECTED_FREQUENCY)) {
    if (otherId === planId || o.check_ai === exp.check_ai) continue;
    if (includesText.includes(`檢查 AI 怎麼講你：${o.check_ai}；`)) issues.push(`${planId} 混入 ${otherId} 的頻率「${o.check_ai}」`);
  }
  if (SELF_IDS.includes(planId) && /不含定期/.test(includesText)) issues.push(`${planId} 仍寫不含定期`);
  if (MANAGED_IDS.includes(planId)) {
    if (!includesText.includes("同題復測 1 次")) issues.push(`${planId} 刪掉了既有每月同題復測約定`);
    if (!includesText.includes(RETEST_VS_FREQ)) issues.push(`${planId} 沒寫清每月同題復測與檢查頻率的區別`);
    if (includesText.indexOf("同題復測 1 次") > includesText.indexOf("檢查 AI 怎麼講你：")) issues.push(`${planId} 區別說明順序錯`);
  }
  return issues;
}

test("S7 區別說明（fx1）：半代操／全代操保留每月同題復測，並在 7 份檔案逐字寫清它和檢查頻率的區別", () => {
  const summary = JSON.parse(read("ai/summary.json"));
  const files = ["all/index.html", "index.html", "llms.txt", "llms-full.txt", ".well-known/ard.json", "ai-instructions/index.html", "ai/summary.json"];
  for (const id of PLAN_IDS) {
    const inc = summary.pricing.find((p) => p.id === id)?.scope?.includes;
    assert.deepEqual(checkFrequencyText(id, inc), [], `summary.json ${id}`);
    const card = extractScopeFromHtml(getAllCard(read("all/index.html"), id)).includes?.text;
    assert.deepEqual(checkFrequencyText(id, card), [], `/all/ ${id}`);
  }
  for (const f of files) {
    const n = read(f).split(RETEST_VS_FREQ).length - 1;
    assert.ok(n >= MANAGED_IDS.length, `${f} 區別說明只有 ${n} 處，應至少 ${MANAGED_IDS.length} 處`);
    assert.equal(read(f).includes("另依檢查節奏執行"), false, `${f} 還留著含糊的「另依檢查節奏執行」`);
  }
});

test("S8 失敗路徑（fx1）：checkFrequencyText 遇 null／空值／缺欄位／錯頻率／自助寫不含定期／刪掉同題復測都會報錯，重跑結果一致", () => {
  const summary = JSON.parse(read("ai/summary.json"));
  const good = summary.pricing.find((p) => p.id === "semi-8x2").scope.includes;
  assert.deepEqual(checkFrequencyText("semi-8x2", null), ["semi-8x2 包含文字為空或非字串"]);
  assert.deepEqual(checkFrequencyText("semi-8x2", undefined), ["semi-8x2 包含文字為空或非字串"]);
  assert.deepEqual(checkFrequencyText("semi-8x2", "   "), ["semi-8x2 包含文字為空或非字串"]);
  assert.deepEqual(checkFrequencyText("semi-8x2", 4800), ["semi-8x2 包含文字為空或非字串"]);
  assert.deepEqual(checkFrequencyText("nope", good), ["未知方案 nope"]);
  assert.deepEqual(checkFrequencyText(undefined, good), ["未知方案 undefined"]);
  assert.ok(checkFrequencyText("semi-8x2", good.replace(FREQ_DISCLAIMER, "")).some((s) => s.includes("缺必寫句")));
  assert.ok(checkFrequencyText("semi-8x2", good.replace("每 7 天；挖新問句：每 7 天", "每 5 天；挖新問句：每 5 天")).length >= 2, "4,800 寫成每 5 天要擋");
  assert.ok(checkFrequencyText("semi-8x2", good.replace(RETEST_VS_FREQ, "；")).some((s) => s.includes("區別")));
  assert.ok(checkFrequencyText("semi-8x2", good.replace("同題復測 1 次", "復測")).some((s) => s.includes("同題復測")));
  const self = summary.pricing.find((p) => p.id === "self-1p-month").scope.includes;
  assert.deepEqual(checkFrequencyText("self-1p-month", self), []);
  assert.ok(checkFrequencyText("self-1p-month", self + "不含定期搜尋助理監測復測。").some((s) => s.includes("不含定期")));
  // 純函式：重跑兩次結果相同、不改動輸入
  const before = String(good);
  assert.deepEqual(checkFrequencyText("semi-8x2", good), checkFrequencyText("semi-8x2", good));
  assert.equal(good, before);
});
