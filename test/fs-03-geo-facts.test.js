// fs-03：GEO 官網五份 AI 結構化檔與後台試算器（admin/pricing-calc.js）對齊事實母稿與 geo-pay.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { GEO_PAY_PAUSED_PLANS, GEO_PAY_PLANS } from "../functions/lib/geo-pay.js";
import * as pricingCalc from "../admin/pricing-calc.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");

// 以碼位組禁字避免測試檔出現字面禁詞
const W = (...cps) => String.fromCodePoint(...cps);
const FORBIDDEN_RE = new RegExp(
  `(?<![A-Za-z0-9])${W(0x41, 0x49)}(?![A-Za-z0-9])|` +
    `${W(0x4eba, 0x5de5, 0x667a, 0x6167)}|${W(0x4eba, 0x5de5, 0x667a, 0x80fd)}|` +
    `${W(0x512a, 0x60e0)}|${W(0x6298, 0x6263)}|${W(0x9650, 0x6642)}|` +
    `${W(0x4f0a, 0x795e)}|${W(0x5fae, 0x9818)}|${W(0x8303, 0x5152)}`,
  "i"
);

function stripTechForCopyCheck(text, { stripFooter = false } = {}) {
  let s = String(text ?? "");
  if (stripFooter) {
    s = s.replace(/<footer class="site-footer">[\s\S]*?<\/footer>/g, "");
  }
  s = s.replace(/https?:\/\/[^\s"'<>)\]]+/g, " ");
  s = s.replace(/(?<![A-Za-z0-9])\/(?:ai-instructions|ai\/summary\.json|\.well-known\/ai\.txt|guides\/[a-z0-9-]+)\/?/gi, " ");
  s = s.replace(/Content-Signal:\s*search=yes,\s*ai-input=yes,\s*ai-train=no/gi, " ");
  s = s.replace(/search=yes,\s*ai-input=yes,\s*ai-train=no/gi, " ");
  s = s.replace(/\b(?:ai_instructions_url|aiInstructions|aiInput|aiTrain|aiTxt|ai-instructions)\b/g, " ");
  return s;
}

function collectJsonStrings(node, out = []) {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((v) => collectJsonStrings(v, out));
  else if (node && typeof node === "object") Object.values(node).forEach((v) => collectJsonStrings(v, out));
  return out;
}

test("fs03-1 五份結構化檔與 geo-pay.js 現售／暫停方案 100% 一致且零自然語言禁字", () => {
  const files = [
    "llms.txt",
    "llms-full.txt",
    "ai/summary.json",
    ".well-known/ard.json",
    "ai-instructions/index.html",
  ];
  for (const rel of files) {
    const raw = read(rel);
    for (const plan of Object.values(GEO_PAY_PLANS)) {
      const re = new RegExp(`(?<!\\d)(?:${plan.unitAmountTwd.toLocaleString("en-US")}|${plan.unitAmountTwd})(?!\\d)`);
      assert.match(raw, re, `${rel} 缺少 geo-pay.js 方案 ${plan.id} 單價 ${plan.unitAmountTwd}`);
    }
    assert.match(raw, /暫停/, `${rel} 須明確標示暫停方案`);
    for (const extra of [18000, 14200, 28000, 25000]) {
      const re = new RegExp(`(?<!\\d)(?:${extra.toLocaleString("en-US")}|${extra})(?!\\d)`);
      assert.match(raw, re, `${rel} 缺少公開方案金額 ${extra}`);
    }
    const copyText = rel.endsWith(".json")
      ? collectJsonStrings(JSON.parse(raw)).join("\n")
      : raw;
    const cleaned = stripTechForCopyCheck(copyText, { stripFooter: rel.endsWith(".html") });
    const hit = cleaned.match(FORBIDDEN_RE);
    assert.equal(hit, null, `${rel} 自然語言含禁字：${hit?.[0]}`);
  }

  // 明確檢查 summary.json 與 ard.json 標出暫停的 plan_id 與 GEO_PAY_PAUSED_PLANS 一致
  const pausedIds = Object.keys(GEO_PAY_PAUSED_PLANS).sort();
  const summary = JSON.parse(read("ai/summary.json"));
  const summaryPausedIds = summary.pricing
    .filter((p) => p.status === "paused")
    .map((p) => p.id)
    .sort();
  assert.deepEqual(summaryPausedIds, pausedIds, "ai/summary.json 暫停方案須與 GEO_PAY_PAUSED_PLANS 一致");

  const ard = JSON.parse(read(".well-known/ard.json"));
  assert.deepEqual(
    Object.keys(ard.pausedPlans || {}).sort(),
    pausedIds,
    ".well-known/ard.json 暫停方案須與 GEO_PAY_PAUSED_PLANS 一致"
  );
});

test("fs03-2 admin/pricing-calc.js 與後台殼層移除 9 折／減 2,000／25%～40% 舊制", () => {
  const calcRaw = read("admin/pricing-calc.js");
  const adminJsRaw = read("admin/admin.js");
  const adminHtmlRaw = read("admin/index.html");

  for (const banned of [
    "monthly_2000",
    "turnkey_25000",
    "opening_90",
    "referral_2000",
    "開幕專案 9 折",
    "老客戶介紹減 NT$2,000",
    "intro_25",
    "close_30",
    "fulfill_35",
    "fulfill_40",
  ]) {
    assert.equal(calcRaw.includes(banned), false, `pricing-calc.js 仍殘留 ${banned}`);
    assert.equal(adminJsRaw.includes(banned), false, `admin.js 仍殘留 ${banned}`);
  }
  assert.doesNotMatch(adminHtmlRaw, /分潤比例 25%|NT\$6,150|NT\$18,450/, "admin/index.html 初始試算顯示不可殘留舊 25% 數字");

  // 傳入舊折扣代碼不應打折，應回退無折抵
  const fallback = pricingCalc.calculateDealBreakdown({
    planId: "entry_rebuild",
    adjustmentId: "opening_90",
    tierId: "intro_25",
    customDirectCost: 0,
  });
  assert.equal(fallback.adjustment.id, "none");
  assert.equal(fallback.adjustmentAmount, 0);
  assert.equal(fallback.clientPayable, 18000);
  assert.equal(fallback.tier.ratePct, 10);
  assert.equal(fallback.partnerCommission, 1800);
  assert.equal(fallback.ananNetProfit, 16200);

  // 15% 靈感點試算與恆等式檢查
  const pointsTier = pricingCalc.PARTNER_TIERS.find((t) => t.ratePct === 15);
  assert.ok(pointsTier, "應有單層 15% 靈感點回饋選項");
  const res15 = pricingCalc.calculateDealBreakdown({
    planId: "entry_audit",
    adjustmentId: "none",
    tierId: pointsTier.id,
    customDirectCost: 0,
  });
  assert.equal(res15.clientPayable, 3800);
  assert.equal(res15.partnerCommission, 570);
  assert.equal(res15.ananNetProfit, 3230);
  assert.equal(res15.directCost + res15.partnerCommission + res15.ananNetProfit, res15.clientPayable);
});

test("fs03-3 ai-instructions/index.html JSON-LD 可解析、Offer 與可見價目表同步", () => {
  const html = read("ai-instructions/index.html");
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, "ai-instructions 應使用單一 JSON-LD 區塊");
  const doc = JSON.parse(scripts[0][1]);
  assert.equal(doc["@context"], "https://schema.org");
  assert.ok(Array.isArray(doc["@graph"]) && doc["@graph"].length >= 7);

  const service = doc["@graph"].find((n) => n["@type"] === "Service");
  assert.ok(service?.hasOfferCatalog?.itemListElement?.length >= 10, "Service OfferCatalog 應涵蓋全部 10 個公開方案");

  const pausedOffers = service.hasOfferCatalog.itemListElement.filter(
    (o) => o.availability === "https://schema.org/OutOfStock"
  );
  assert.equal(pausedOffers.length, 2, "暫停的 990／9,900 方案應標為 OutOfStock");

  const faq = doc["@graph"].find((n) => n["@type"] === "FAQPage");
  assert.ok(faq?.mainEntity?.length >= 5, "FAQPage 應涵蓋完整核實問答");
});
