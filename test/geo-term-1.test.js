import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const faq = read("faq/index.html");
const full = read("llms-full.txt");
const lead = html => html.match(/<p class="subpage-lead">([\s\S]*?)<\/p>/)[1].trim();

const definitions = [
  ["llms.txt 開頭", read("llms.txt").match(/^> (.+)$/m)[1]],
  ["llms-full.txt 核心定義", full.match(/^- \*\*核心定義\*\*：(.+)$/m)[1]],
  ["llms-full.txt Q01", full.match(/^1\. \*\*什麼是 GEO（Generative Engine Optimization）？\*\*：(.+)$/m)[1]],
  ["教學 01 導言", lead(read("guides/why-ai-misses-your-site/index.html"))],
  ["FAQ 導言", lead(faq)],
];

for (const [where, text] of definitions) {
  test(where + " 先問有沒有提到、講得對不對，再說整理資料", () => {
    assert.doesNotMatch(text, /生成式引擎最佳化|@graph|索引指引|信源工程/);
    assert.doesNotMatch(text, /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時/);
    assert.match(text, /^客人問[^。？]+答案裡有沒有你/);
    assert.match(text, /講得對不對|有沒有講對/);
    assert.match(text, /GEO 就是查清楚這兩件事，[^。]*資料整理好。/);
  });
}

test("FAQ Q01 畫面與 FAQPage 逐字一致，改用「有的話」", () => {
  const graph = JSON.parse(faq.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const first = graph.find(node => node["@type"] === "FAQPage").mainEntity[0];
  const answer = faq.match(/Q01\.[\s\S]*?<div class="faq-answer">\s*<p>(.*?)<\/p>/)[1];
  assert.equal(first.acceptedAnswer.text, answer);
  assert.equal(answer, "客人問 ChatGPT、Gemini「附近哪家好」，答案裡有沒有你的店？有的話，營業時間、價錢有沒有講對？GEO 就是查清楚這兩件事，再把網路上的店家資料整理好。");
});
