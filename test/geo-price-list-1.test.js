// node --test test/geo-price-list-1.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const plain = html => html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
const rows = [
  ["改之前先問 AI 20 題", "看 AI 現在怎麼講你的店"],
  ["整理店家資料", "店名、服務、價格、地址，統一成一份"],
  ["改寫 3～5 個主要服務頁", "每項寫清楚多久、包含什麼、多少錢，附常見問答"],
  ["讓 Google 和 AI 讀得到", "網站檢查和設定一次做好"],
  ["改完再問同樣 20 題", "改前改後對照"],
  ["加送", "老闆小秘書基本版、LINE 圖文選單一張（做一次）"],
];
const conditions = [
  "資料給齊後 14 個工作天", "可以改 2 次", "開工前全退", "開工後，還沒做的部分退",
  "15 天內原路退回", "不收手續費", "已交付的東西歸客人", "付清交件後，網站歸店家",
  "網域與主機照實際金額另付", "不包含大量寫文章、廣告費", "不保證排名",
  "正式報價單會逐項列給你看", "NT$3,800 健檢", "30 天內升級可全額折抵", "補 NT$14,200",
];
function check(text, where) {
  // 條款沿用「聊天助理」，新增的白話金額沿用小店版「元」寫法。首頁六列另逐字核對。
  const content = plain(text)
    .replaceAll("聊天助理", "AI")
    .replaceAll("不承諾排名", "不保證排名")
    .replaceAll("3,800元", "NT$3,800")
    .replaceAll("14,200元", "NT$14,200");
  const missing = [...rows.flat(), ...conditions].filter(part => !content.includes(plain(part)));
  assert.equal(missing.length, 0, where + " 缺少 " + missing.join("、"));
}
function graph(path, type) {
  const html = read(path);
  const nodes = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .flatMap(m => JSON.parse(m[1])["@graph"]);
  return nodes.find(node => node["@type"] === type);
}

test("小店版原始 HTML 直接列出六組工作與交付物、單次總價及交易條件", () => {
  const card = read("index.html").match(/<article class="price-card shop-plan">([\s\S]*?)<\/article>/)[1];
  assert.doesNotMatch(card, /<details|<script|\shidden\b/);
  assert.equal(card.match(/18,000/g)?.length, 1);
  const list = card.match(/<dl class="rebuild-list">([\s\S]*?)<\/dl>/)?.[1] ?? "";
  const items = [...list.matchAll(/<dt>(.*?)<\/dt>\s*<dd>(.*?)<\/dd>/g)];
  assert.deepEqual(items.map(m => m.slice(1).map(plain)), rows.map(row => row.map(plain)));
  check(card, "小店版");
});

test("/all/ 入門 02 與交付時間表一致", () => {
  const all = read("all/index.html");
  check(all.match(/data-plan-id="entry-rebuild">([\s\S]*?)<\/article>/)[1], "/all/");
  assert.match(all, /<td>資料給齊後 14 個工作天<\/td>/);
  assert.doesNotMatch(all, /10～14 個工作天|14,200 折抵/);
});

test("FAQ Q05 與 FAQPage 逐字相符", () => {
  const visible = read("faq/index.html").match(/Q05\.[\s\S]*?<div class="faq-answer">([\s\S]*?)<\/div>/)[1];
  const q = graph("faq/index.html", "FAQPage").mainEntity.find(item => item.name.startsWith("NT$18,000"));
  check(visible, "Q05");
  assert.equal(plain(visible), plain(q.acceptedAnswer.text));
});

test("條款列明工作範圍，退款表獨立列出官網改造", () => {
  const payment = read("terms/index.html").match(/id="payment"([\s\S]*?)<\/article>/)[1];
  check(payment, "條款");
  assert.match(plain(payment.match(/<th scope="row">[^<]*官網改造[\s\S]*?<\/tr>/)?.[0] ?? ""), /18,000.*開工前全退.*開工後，還沒做的部分退/);
});

test("兩份 llms、AI 核實表、JSON 摘要、ARD 與三份 Offer 一致", () => {
  const plan = JSON.parse(read("ai/summary.json")).pricing.find(p => p.id === "entry_rebuild_18000");
  assert.equal(plan.price_twd, 18000);
  check(plan.note, "summary");
  const ard = JSON.parse(read(".well-known/ard.json"));
  assert.equal(ard.pricingVerifiedTwd.entryRebuild, 18000);
  const {name, ...scope} = ard.planScopes["entry-rebuild"];
  assert.equal(name, plan.name);
  assert.deepEqual(scope, plan.scope);
  check(Object.values(scope).join(""), "ARD");
  for (const path of ["llms.txt", "llms-full.txt"]) {
    const lines = read(path).split("\n");
    check(lines.find(s => s.includes("小型官網 GEO 地基一次改造") && s.startsWith("- ")) ?? "", path);
    if (path === "llms-full.txt") check(lines.find(s => s.startsWith("5. **NT$18,000")) ?? "", "長版 Q05");
  }
  check(read("ai-instructions/index.html").match(/小型官網 GEO 地基一次改造（現售）[\s\S]*?<\/tr>/)[0], "AI 核實表");
  for (const path of ["index.html", "all/index.html", "ai-instructions/index.html"]) {
    const service = graph(path, "Service");
    const offers = service.offers ?? service.hasOfferCatalog.itemListElement;
    const offer = offers.find(o => Number(o.priceSpecification.price) === 18000);
    check(offer.description, path);
  }
});
