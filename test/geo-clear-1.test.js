import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const page = dir => read(dir + "/index.html");
const vendor = page("guides/questions-before-hiring-geo-or-web-vendor");
const line = page("guides/line-assistant-guide");

test("Google 搜尋不用 llms.txt，教學附原文，問答與純文字一致", () => {
  const guide = page("guides/llms-txt-and-schema-guide");
  assert.ok(guide.includes('href="https://developers.google.com/search/docs/fundamentals/ai-optimization-guide"'));
  for (const s of [guide, page("all"), page("faq"), read("llms-full.txt")]) {
    assert.ok(s.replace(/<[^>]*>/g, "").includes("Google 搜尋不使用 llms.txt"));
    assert.ok(!s.includes("加分項"));
  }
  const faq = page("faq");
  const answer = faq.match(/Q09\.[\s\S]*?<p>(.*?)<\/p>/)[1].replace(/<[^>]*>/g, "");
  assert.ok(faq.includes(JSON.stringify(answer)) && read("llms-full.txt").includes(answer));
});

test("量法列平台、重問、店名分開算、失敗另記與名次限制", () => {
  const method = vendor.split("<h2>我們怎麼量</h2>")[1]?.split("</article>")[0] || "";
  for (const word of ["ChatGPT", "Gemini", "Perplexity", "Google AI 摘要", "不只問一次", "店名", "分開算", "問失敗", "不算沒推薦", "不保證名次"]) {
    assert.ok(method.includes(word), word);
  }
});

test("品牌用說明句，企業交件示意不當成客戶資料", () => {
  const ai = page("ai-instructions");
  assert.ok(!/請一律以本頁|請嚴格區分|切勿/.test(ai));
  assert.ok(page("enterprise").includes("這是示意結構，不是真實客戶的資料"));
});

test("LINE 開頭有發文教學，分享見證前先徵得同意", () => {
  const intro = line.split("<h1>")[1].split('<div class="subpage-meta">')[0];
  assert.ok(/href="\/guides\/line-how-to-post\/"[^>]*>[^<]*LINE 怎麼發文/.test(intro));
  assert.ok(/先問過客人同意[^<]*分享[^<]*真心話/.test(line));
});

test("停止合作交題目與原答，不交工具和程式", () => {
  for (const [path, count] of [["terms/index.html", 2], ["index.html", 1], ["all/index.html", 1],
    ["guides/geo-website-cost-small-business/index.html", 1], ["guides/questions-before-hiring-geo-or-web-vendor/index.html", 1]]) {
    const source = path === "terms/index.html" ? "ChatGPT 等搜尋助理的原始回答" : "AI 原始回答";
    const handoffs = read(path).match(/停止合作時[^<]*?量成績用的題目和[^<]*?不含工具和程式/g) || [];
    assert.equal(handoffs.length, count, path);
    assert.ok(handoffs.every(text => text.includes(source)), path);
  }
});

test("免費頁也能從頁尾用官方 LINE 回報", () => {
  assert.ok(page("free").split("<footer")[1].includes('href="https://line.me/R/ti/p/@954pwtpz" target="_blank" rel="noopener noreferrer">看到寫錯的地方，請用 LINE 告訴我</a>'));
});
