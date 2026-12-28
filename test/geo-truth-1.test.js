/**
 * geo-truth-1（2026-12-29）：首頁六處說清楚、不催促，對齊事實母稿 anan-geo.json
 * 跑法：node --test --test-timeout=120000 test/geo-truth-1.test.js
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FACT_PATH = resolve(GEO_ROOT, "../anan-fact-source/entities/anan-geo.json");
const read = (rel) => readFileSync(resolve(GEO_ROOT, rel), "utf8");
const plain = (html) =>
  String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const EXPECTED_GRAPH_IDS = [
  "https://anangeo.com/#website",
  "https://anangeo.com/#organization",
  "https://anangeo.com/#founder",
  "https://anangeo.com/#webpage",
  "https://anangeo.com/#geo-service",
  "https://anangeo.com/#home-faq",
];
const EXPECTED_OFFER_IDS = [
  "https://anangeo.com/#offer-entry-audit",
  "https://anangeo.com/#offer-entry-rebuild",
  "https://anangeo.com/#offer-ent-audit",
  "https://anangeo.com/#offer-ent-retainer",
];
const ALLOWED_IDENTITY_NAMES = new Set([
  "阿男",
  "阿男音樂",
  "阿男 GEO 實戰工坊",
  "Anan GEO Workshop",
  "阿男 GEO",
  "GEO 發文幫手",
]);

export function parseHomeJsonLd(html) {
  if (typeof html !== "string" || !html.trim()) {
    throw new TypeError("HTML 內容不可為空");
  }
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (scripts.length !== 1) {
    throw new Error(`預期 1 段 JSON-LD，實際 ${scripts.length} 段`);
  }
  const doc = JSON.parse(scripts[0][1]);
  if (!Array.isArray(doc?.["@graph"])) {
    throw new Error("JSON-LD 缺少 @graph 陣列");
  }
  return doc;
}

export function validateJsonLdTruth(doc, legalName) {
  const issues = [];
  const graph = doc?.["@graph"];
  if (!Array.isArray(graph)) return ["缺少 @graph"];
  const ids = graph.map((n) => n?.["@id"]);
  if (JSON.stringify(ids) !== JSON.stringify(EXPECTED_GRAPH_IDS)) {
    issues.push(`@graph @id 變動：${JSON.stringify(ids)}`);
  }
  const org = graph.find((n) => n?.["@id"] === "https://anangeo.com/#organization");
  const founder = graph.find((n) => n?.["@id"] === "https://anangeo.com/#founder");
  const service = graph.find((n) => n?.["@id"] === "https://anangeo.com/#geo-service");
  if (!org || !founder || !service) {
    issues.push("缺少 organization / founder / geo-service 節點");
    return issues;
  }
  const offerIds = (service.offers || []).map((o) => o?.["@id"]);
  if (JSON.stringify(offerIds) !== JSON.stringify(EXPECTED_OFFER_IDS)) {
    issues.push(`Offer @id 變動：${JSON.stringify(offerIds)}`);
  }
  if (founder.name !== "阿男") {
    issues.push(`#founder.name 應為「阿男」，實際為「${founder.name}」`);
  }
  const namesToCheck = [
    org.name,
    ...(Array.isArray(org.alternateName) ? org.alternateName : [org.alternateName].filter(Boolean)),
    founder.name,
    ...(Array.isArray(founder.alternateName) ? founder.alternateName : [founder.alternateName].filter(Boolean)),
  ];
  for (const nm of namesToCheck) {
    if (legalName && String(nm).includes(legalName)) {
      issues.push(`名稱或別名仍含本名：${nm}`);
    }
    if (!ALLOWED_IDENTITY_NAMES.has(nm)) {
      issues.push(`出現未授權人名或別名：${nm}`);
    }
  }
  if (typeof service.description !== "string" || !service.description.trim()) {
    issues.push("Service.description 不可為空");
  } else {
    if (service.description.includes("兩層（入門／企業級）") || service.description.includes("兩層")) {
      issues.push("Service.description 仍殘留舊「兩層（入門／企業級）」描述");
    }
    const sentenceCount = service.description.split(/[。！？]/).filter((s) => s.trim()).length;
    if (sentenceCount !== 1) {
      issues.push(`Service.description 應為一句話，實際 ${sentenceCount} 句`);
    }
  }
  return issues;
}

test("GT-1 第 1 處：「50% 有出現」旁白話標明出處與分母、Perplexity 14 題 2 題、1,298 筆標明累積資料、舊句同步", () => {
  const html = read("index.html");
  const facts = JSON.parse(readFileSync(FACT_PATH, "utf8"));
  const unbranded = facts.cases_and_metrics.case01_unbranded_recommendation.value;
  const pool = facts.cases_and_metrics.case01_sample_pool.value;
  assert.equal(unbranded.chatgpt_recommended, 7);
  assert.equal(unbranded.chatgpt_total, 14);
  assert.equal(unbranded.perplexity_text_recommended, 2);
  assert.equal(unbranded.perplexity_total, 14);
  assert.equal(pool.total_samples, 1298);

  const proofMatch = html.match(/<div class="proof">([\s\S]*?)<\/div>\s*<a class="btn-primary"/);
  assert.ok(proofMatch, "找不到首屏 .proof 區塊");
  const proofHtml = proofMatch[1];
  const foldMatch = proofHtml.match(/<details class="proof-method">[\s\S]*?<\/details>/);
  assert.ok(foldMatch, "找不到 .proof-method 摺疊區");

  // 不用點開摺疊，在「50% 有出現」旁就看得到白話標明
  const visibleOutsideFold = plain(proofHtml.replace(foldMatch[0], ""));
  assert.ok(
    visibleOutsideFold.includes("50% 有出現"),
    "首屏應保留「50% 有出現」"
  );
  assert.ok(
    visibleOutsideFold.includes("我們自己的音樂網站，11/18～24 問 ChatGPT，14 題出現 7 題"),
    `「50% 有出現」旁未直接顯示白話出處：${visibleOutsideFold}`
  );

  // 摺疊內同步說明 Perplexity 正文點名 14 題 2 題、1,298 筆為累積資料非本次分母，且舊混寫句已移除
  const foldText = plain(foldMatch[0]);
  assert.match(foldText, /Perplexity\s*正文點名\s*14\s*題\s*2\s*題/, `Perplexity 應寫正文點名 14 題 2 題：${foldText}`);
  assert.match(foldText, /1,298\s*筆[^。]*累積資料/, `1,298 筆應寫明是累積資料：${foldText}`);
  assert.match(foldText, /不是這次[^。]*分母/, `1,298 筆應寫明不是這次的分母：${foldText}`);
  assert.equal(html.includes("改網站後是 ChatGPT 和 Perplexity 的結果"), false, "舊句「改網站後是 ChatGPT 和 Perplexity 的結果」未同步改掉");

  // 全頁每一處 1,298 都標明「累積」
  for (const [idx, line] of html.split("\n").entries()) {
    if (line.includes("1,298")) {
      assert.ok(line.includes("累積"), `index.html 第 ${idx + 1} 行出現 1,298 但未標明累積：${line.trim()}`);
    }
  }
});

test("GT-2 第 2 處：移除「每月限名額」與「加 LINE 確認名額 →」，改為「加 LINE 問每月會幫你做什麼 →」，全頁 0 處「名額」", () => {
  const html = read("index.html");
  assert.equal(html.includes("名額"), false, "全頁搜「名額」不可再有");

  const semiCardMatch = html.match(/<article class="price-card">\s*<span class="fit-tag">[^<]*<\/span>\s*<div class="card-top">\s*<h3>半代操<\/h3>[\s\S]*?<\/article>/);
  assert.ok(semiCardMatch, "找不到半代操卡片");
  const ctaMatch = semiCardMatch[0].match(/<a class="card-link" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(ctaMatch, "找不到半代操底部按鈕");
  assert.equal(ctaMatch[1], "https://line.me/R/ti/p/@954pwtpz", "半代操 LINE 連結不可改變");
  assert.equal(plain(ctaMatch[2]), "加 LINE 問每月會幫你做什麼 →");
});

test("GT-3 第 3 處：三檔代操方案價格旁列清首次付款金額（4,800→14,400、6,800→20,400、16,800→50,400，對齊母稿）", () => {
  const html = read("index.html");
  const facts = JSON.parse(readFileSync(FACT_PATH, "utf8"));
  const fmt = (n) => Number(n).toLocaleString("en-US");

  const semi4800First = fmt(facts.services_and_plans.semi_8x2_4800.value.first_payment_twd);
  const semi6800First = fmt(facts.services_and_plans.semi_12x3_6800.value.first_payment_twd);
  const full16800First = fmt(facts.services_and_plans.full_geo_16800.value.first_payment_twd);
  assert.deepEqual([semi4800First, semi6800First, full16800First], ["14,400", "20,400", "50,400"]);

  // 4,800 方案價格旁
  const semiTop = html.match(/<h3>半代操<\/h3>\s*<span class="card-price mono">([\s\S]*?)<\/span>/);
  assert.ok(semiTop, "找不到半代操價格欄");
  const semiPriceText = plain(semiTop[1]);
  assert.ok(semiPriceText.includes("NT$4,800"), semiPriceText);
  assert.ok(semiPriceText.includes(semi4800First), `4,800 價格旁缺少首付 ${semi4800First}：${semiPriceText}`);

  // 6,800 與 16,800 方案價格旁
  const rows = [...html.matchAll(/<div class="more-plans-row">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  const row6800 = rows.find((r) => r.includes("半代操 6,800 方案"));
  const row16800 = rows.find((r) => r.includes("全代操＋GEO"));
  assert.ok(row6800 && row16800, "找不到 6,800 或 16,800 方案列");

  const price6800 = plain(row6800.match(/<strong[^>]*>([\s\S]*?)<\/strong>/)?.[1] || "");
  const price16800 = plain(row16800.match(/<strong[^>]*>([\s\S]*?)<\/strong>/)?.[1] || "");
  assert.ok(price6800.includes("NT$6,800") && price6800.includes(semi6800First), `6,800 價格旁缺少首付 ${semi6800First}：${price6800}`);
  assert.ok(price16800.includes("NT$16,800") && price16800.includes(full16800First), `16,800 價格旁缺少首付 ${full16800First}：${price16800}`);
});

test("GT-4 第 4 處：LINE 引導（可見 FAQ Q5 與 JSON-LD FAQPage Q5）逐字一致且改為先傳店名和地區", () => {
  const html = read("index.html");
  const wantCore = "先傳店名和地區就好，找不到網址也沒關係，我先幫你看；價錢、想多接哪種客人、客人常問的話，開工前再一起整理。";

  const doc = parseHomeJsonLd(html);
  const faqNode = doc["@graph"].find((n) => n["@type"] === "FAQPage");
  const ldQ5 = faqNode.mainEntity.find((q) => q.name === "想開始的話，要先準備什麼？");
  assert.ok(ldQ5, "JSON-LD FAQPage 找不到 Q5");

  const faqSec = html.match(/<section class="act" id="home-faq">([\s\S]*?)<\/section>/)?.[1] || "";
  const visItems = [...faqSec.matchAll(/<details class="faq-item">([\s\S]*?)<\/details>/g)].map((m) => m[1]);
  const visQ5 = visItems.find((b) => b.includes("想開始的話，要先準備什麼？"));
  assert.ok(visQ5, "可見 FAQ 找不到 Q5");
  const visAnswer = plain(visQ5.match(/<div class="faq-answer">([\s\S]*?)<\/div>/)?.[1] || "");

  assert.equal(visAnswer, ldQ5.acceptedAnswer.text, "可見 Q5 與 JSON-LD Q5 必須逐字一致");
  assert.ok(visAnswer.includes("@954pwtpz"), "Q5 應保留官方 LINE @954pwtpz");
  assert.ok(visAnswer.includes(wantCore), `Q5 缺少指定引導句：${visAnswer}`);
  assert.equal(html.includes("舉一筆最想要的訂單"), false, "舊的一次索取全部資料句應移除");
});

test("GT-5 第 5 處：首頁網址欄下加「只有臉書、IG 或 Google 地圖？看這三句怎麼問」連到 /free/#no-site，且不改 /free/", () => {
  const html = read("index.html");
  const qc = html.match(/<section class="act act-alt" id="quick-check">([\s\S]*?)<\/section>/)?.[1] || "";
  assert.ok(qc, "找不到 #quick-check 區塊");

  const inputPos = qc.indexOf('id="site-url"');
  const linkRe = /<a\b[^>]*href="(\/free\/(?:#no-site)?)"[^>]*>([\s\S]*?)<\/a>/;
  const linkMatch = qc.match(linkRe);
  assert.ok(linkMatch, "#quick-check 找不到連往 /free/ 的小字連結");
  assert.ok(qc.indexOf(linkMatch[0]) > inputPos, "小字連結必須位於網址欄 #site-url 下方");
  assert.equal(plain(linkMatch[2]), "只有臉書、IG 或 Google 地圖？看這三句怎麼問");

  // /free/ 既有對應段落有 id="no-site"，應精準連到 /free/#no-site
  assert.ok(existsSync(resolve(GEO_ROOT, "free/index.html")), "free/index.html 應存在");
  const freeHtml = read("free/index.html");
  assert.ok(freeHtml.includes('id="no-site"'), "free/index.html 應有 id=\"no-site\" 段落");
  assert.equal(linkMatch[1], "/free/#no-site", "既有錨點存在時應連到 /free/#no-site");
});

test("GT-6 第 6 處：JSON-LD 移除本名只留阿男與既有品牌名、服務描述改與現行方案一致的一句話、@id 不變；隱私與條款頁本名不動", () => {
  const html = read("index.html");
  const facts = JSON.parse(readFileSync(FACT_PATH, "utf8"));
  const legalName = facts.subject.brand_identity.value.legal_name;
  assert.equal(legalName, "張簡俊男");

  assert.equal(html.includes(legalName), false, `index.html 不得再出現本名「${legalName}」`);
  assert.ok(read("privacy/index.html").includes(legalName), "privacy/index.html 法遵本名不可動");
  assert.ok(read("terms/index.html").includes(legalName), "terms/index.html 法遵本名不可動");

  const doc = parseHomeJsonLd(html);
  assert.deepEqual(validateJsonLdTruth(doc, legalName), []);

  const service = doc["@graph"].find((n) => n["@id"] === "https://anangeo.com/#geo-service");
  for (const kw of ["GEO 健檢", "官網改造", "發文幫手", "代操", "企業"]) {
    assert.ok(service.description.includes(kw), `Service.description 應涵蓋現行方案「${kw}」：${service.description}`);
  }
});

test("GT-7 邊界與失敗路徑：驗證器能攔截空輸入、壞 JSON-LD、改動 @id、殘留本名與舊兩層描述", () => {
  assert.throws(() => parseHomeJsonLd(""), TypeError);
  assert.throws(() => parseHomeJsonLd(null), TypeError);
  assert.throws(() => parseHomeJsonLd("<html></html>"), /預期 1 段 JSON-LD/);
  assert.throws(
    () => parseHomeJsonLd('<script type="application/ld+json">{bad}</script>'),
    SyntaxError
  );

  const goodDoc = {
    "@context": "https://schema.org",
    "@graph": [
      { "@id": "https://anangeo.com/#website" },
      {
        "@id": "https://anangeo.com/#organization",
        name: "阿男 GEO 實戰工坊",
        alternateName: ["Anan GEO Workshop", "阿男 GEO", "GEO 發文幫手"],
      },
      {
        "@id": "https://anangeo.com/#founder",
        name: "阿男",
        alternateName: ["阿男音樂", "阿男 GEO 實戰工坊"],
      },
      { "@id": "https://anangeo.com/#webpage" },
      {
        "@id": "https://anangeo.com/#geo-service",
        description: "提供單次 GEO 健檢、小店官網改造、自助發文幫手、半代操與全代操月度整理及企業專案，不承諾排名，以可驗證原答證據與結構化檔案交付（與客製紀念歌曲品牌阿男音樂分開營運）。",
        offers: EXPECTED_OFFER_IDS.map((id) => ({ "@id": id })),
      },
      { "@id": "https://anangeo.com/#home-faq" },
    ],
  };
  assert.deepEqual(validateJsonLdTruth(goodDoc, "張簡俊男"), []);

  const leakedName = structuredClone(goodDoc);
  leakedName["@graph"][2].name = "阿男音樂｜張簡俊男";
  assert.ok(validateJsonLdTruth(leakedName, "張簡俊男").some((m) => m.includes("本名")));

  const changedId = structuredClone(goodDoc);
  changedId["@graph"][2]["@id"] = "https://anangeo.com/#person";
  assert.ok(validateJsonLdTruth(changedId, "張簡俊男").some((m) => m.includes("@id")));

  const twoTier = structuredClone(goodDoc);
  twoTier["@graph"][4].description = "提供兩層（入門／企業級）品牌 GEO 服務。";
  assert.ok(validateJsonLdTruth(twoTier, "張簡俊男").some((m) => m.includes("兩層")));

  const multiSentence = structuredClone(goodDoc);
  multiSentence["@graph"][4].description = "第一句。第二句。";
  assert.ok(validateJsonLdTruth(multiSentence, "張簡俊男").some((m) => m.includes("一句話")));
});
