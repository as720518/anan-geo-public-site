// geo15-an-07：anangeo.com `/all/` 補到 5 題可見 FAQ，FAQPage 與可見文字逐字一致
// 跑法：node --test --test-timeout=120000 test/geo15-an-07.test.js
// 驗收：/all/ 的 FAQ 區塊 5 個 <details>；每題問句；FAQPage 只列看得到的 5 題。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const page = readFileSync(new URL("../all/index.html", import.meta.url), "utf8");

const strip = (s) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, "")
    .trim();

function faqSection() {
  const m = /<section[^>]*id="faq-preview"[\s\S]*?<\/section>/.exec(page);
  return m ? m[0] : "";
}

function visibleFaq() {
  const section = faqSection();
  return [...section.matchAll(/<details\b[^>]*class="[^"]*faq-item[^"]*"[^>]*>([\s\S]*?)<\/details>/g)].map((m) => {
    const body = m[1];
    const q = /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(body)?.[1] ?? "";
    const a = /<div class="faq-answer">([\s\S]*?)<\/div>/.exec(body)?.[1] ?? "";
    return {
      q: strip(q.replace(/<span class="faq-q-num">[\s\S]*?<\/span>/, "")),
      a: strip(a),
    };
  });
}

function faqJsonLd() {
  const scripts = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, "/all/ 要有 JSON-LD");
  const nodes = scripts
    .map((s) => JSON.parse(s[1]))
    .flatMap((p) => (p["@graph"] ? p["@graph"] : [p]));
  const pages = nodes.filter((n) => n["@type"] === "FAQPage");
  assert.equal(pages.length, 1, "/all/ 只能有一個 FAQPage");
  return pages[0];
}

test("驗收 1：/all/ FAQ 區塊 5 題，每題都是 <details> 問句＋答案", () => {
  assert.ok(faqSection(), "/all/ 要有 id=faq-preview 的 FAQ 區塊");
  const items = visibleFaq();
  assert.equal(items.length, 5, `/all/ 可見 FAQ 應為 5 題，實際 ${items.length}`);
  for (const [i, item] of items.entries()) {
    assert.ok(item.q.length >= 6, `第 ${i + 1} 題問句太短`);
    assert.match(item.q, /？$/, `第 ${i + 1} 題要是問句`);
    assert.ok(item.a.length >= 30, `第 ${i + 1} 題答案太短`);
  }
});

test("驗收 2：FAQPage 與可見 5 題逐字一致（不多掛看不到的題目）", () => {
  const faq = faqJsonLd();
  const jsonItems = faq.mainEntity.map((q) => ({
    q: strip(q.name),
    a: strip(q.acceptedAnswer?.text ?? ""),
  }));
  assert.equal(jsonItems.length, 5, `FAQPage 應只列頁面看得到的 5 題，實際 ${jsonItems.length}`);
  const byQ = new Map(jsonItems.map((x) => [x.q, x.a]));
  assert.equal(new Set(jsonItems.map((x) => x.q)).size, jsonItems.length, "FAQPage 題目不可重複");
  for (const item of visibleFaq()) {
    assert.ok(byQ.has(item.q), `FAQPage 少了可見題目「${item.q}」`);
    assert.equal(byQ.get(item.q), item.a, `FAQPage 答案要和頁面逐字一致：「${item.q}」`);
  }
});

test("驗收 3：FAQPage 屬於 /all/ 本身，url 指 https://anangeo.com/all/", () => {
  const faq = faqJsonLd();
  assert.equal(faq.url, "https://anangeo.com/all/", "FAQPage.url 要指 /all/，不是 /faq/");
  assert.equal(faq["@id"], "https://anangeo.com/all/#all-faq", "FAQPage @id 要在 /all/ 錨點");
  assert.equal(faq.isPartOf?.["@id"], "https://anangeo.com/all/#webpage", "FAQPage 要掛在 /all/ WebPage 下");
});

test("驗收 4：可見 FAQ 對外文字守則（主詞阿男；不用我們／它／AI／人工智慧／優惠／折扣／限時）", () => {
  const text = strip(faqSection());
  for (const w of ["我們", "人工智慧", "優惠", "折扣", "限時", "它"]) {
    assert.equal(text.includes(w), false, `FAQ 不應出現「${w}」`);
  }
  assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/i.test(text), false, "FAQ 不應出現獨立 AI 字樣");
  assert.match(text, /阿男/, "FAQ 主詞要出現阿男");
});

test("驗收 5：FAQ 價格只用事實母稿的現售價（NT$3,800／NT$18,000）", () => {
  const answers = visibleFaq().map((x) => x.a).join("");
  const prices = [...answers.matchAll(/NT\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));
  assert.ok(prices.length >= 1, "FAQ 要寫到價格");
  const allowed = new Set([3800, 14200, 18000]);
  for (const n of prices) assert.ok(allowed.has(n), `FAQ 出現事實母稿沒有的金額 NT$${n}`);
});

test("驗收 6（原單字面）：/all/ 整頁 <details> ≥5", () => {
  const total = [...page.matchAll(/<details\b/g)].length;
  assert.ok(total >= 5, `/all/ 整頁 <details> 應 ≥5，實際 ${total}`);
});
