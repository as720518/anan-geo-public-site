import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = path => readFileSync(new URL("../" + path + "/index.html", import.meta.url), "utf8");
const faq = read("faq");
const guide = read("guides/what-is-geo-for-small-shops");

test("Q01 題目不變，白話回答兩到四句，和 FAQPage 逐字一致", () => {
  const graph = JSON.parse(faq.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const questions = graph.find(node => node["@type"] === "FAQPage").mainEntity;
  assert.equal(questions.length, 12);
  const first = faq.match(/<details class="faq-item" open>([\s\S]*?)<\/details>/)[1];
  const title = first.match(/Q01\.<\/span> (.*?)<\/span>/)[1];
  const answer = first.match(/<div class="faq-answer">\s*<p>(.*?)<\/p>\s*<\/div>/)[1];
  assert.equal(title, "什麼是 GEO（Generative Engine Optimization）？");
  assert.equal(questions[0].name, title);
  assert.equal(questions[0].acceptedAnswer.text, answer.replace(/<[^>]*>/g, ""));
  assert.doesNotMatch(answer, /@graph|生成式引擎|索引指引/);
  assert.doesNotMatch(answer, /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時/);
  assert.match(answer, /^(?:[^。！？]+[。！？]){2,4}$/);
});

test("入門篇保留第二個問題，只能複製第一個問題", async () => {
  const buttons = [...guide.matchAll(/<button [^>]*data-copy="([^"]+)"[^>]*>複製<\/button>/g)];
  assert.deepEqual(buttons.map(m => m[1]), ["sample-1"]);
  assert.doesNotMatch(guide, /sample-2/);
  assert.match(guide, /<blockquote><strong>客人：<\/strong> 小鐵馬修車店星期日有開嗎？/);
  const feedback = {};
  const button = {
    dataset: { copy: buttons[0][1] },
    parentElement: { querySelector: () => feedback },
    addEventListener(event, fn) { this[event] = fn; },
  };
  const document = {
    getElementById: () => null,
    querySelectorAll(selector) {
      if (selector === "button[data-copy]") return [button];
      return [...guide.matchAll(/<span data-copy-text="([^"]+)">([^<]+)<\/span>/g)]
        .filter(m => selector === '[data-copy-text="' + m[1] + '"]')
        .map(m => ({ textContent: m[2] }));
    },
  };
  const copied = [];
  const navigator = { clipboard: { writeText: async text => copied.push(text) } };
  runInNewContext(guide.match(/<script>([\s\S]*?)<\/script>/)[1], { document, navigator });
  await button.click();
  assert.deepEqual(copied, ["竹風鎮哪裡可以修腳踏車？換鏈條多少錢？"]);
  assert.equal(feedback.textContent, "已複製，可以貼上了。");
});
