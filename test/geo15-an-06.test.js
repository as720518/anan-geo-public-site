// geo15-an-06：anangeo.com 首頁補 5 題可見 FAQ，FAQPage 與可見文字逐字一致
// 跑法：node --test --test-timeout=120000 test/geo15-an-06.test.js
// 驗收：首頁 <details> 5 題；FAQPage 與可見文字一致。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const home = readFileSync(new URL("../index.html", import.meta.url), "utf8");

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
  const m = /<section[^>]*id="home-faq"[\s\S]*?<\/section>/.exec(home);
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
  const scripts = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, "首頁要有 JSON-LD");
  const nodes = scripts
    .map((s) => JSON.parse(s[1]))
    .flatMap((p) => (p["@graph"] ? p["@graph"] : [p]));
  const pages = nodes.filter((n) => n["@type"] === "FAQPage");
  assert.equal(pages.length, 1, "首頁只能有一個 FAQPage");
  return pages[0];
}

test("驗收 1：首頁可見 FAQ 剛好 5 題，每題都是 <details> 問句＋答案", () => {
  assert.ok(faqSection(), "首頁要有 id=home-faq 的 FAQ 區塊");
  const items = visibleFaq();
  assert.equal(items.length, 5, `首頁可見 FAQ 應為 5 題，實際 ${items.length}`);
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

test("驗收 3：FAQPage 屬於首頁本身，url 指 https://anangeo.com/", () => {
  const faq = faqJsonLd();
  assert.equal(faq.url, "https://anangeo.com/", "FAQPage.url 要指首頁，不是 /faq/");
  assert.match(faq["@id"], /^https:\/\/anangeo\.com\/#/, "FAQPage @id 要在首頁錨點");
  assert.equal(faq.isPartOf?.["@id"], "https://anangeo.com/#webpage", "FAQPage 要掛在首頁 WebPage 下");
});

test("驗收 4：可見 FAQ 對外文字守則（主詞阿男；不用我們／AI／人工智慧／優惠／折扣／限時）", () => {
  const section = faqSection();
  const text = strip(section.replace(/<summary[^>]*>[\s\S]*?<\/summary>/g, (m) => m));
  for (const w of ["我們", "人工智慧", "優惠", "折扣", "限時"]) {
    assert.equal(text.includes(w), false, `FAQ 不應出現「${w}」`);
  }
  assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/i.test(text), false, "FAQ 不應出現獨立 AI 字樣");
  assert.match(text, /阿男/, "FAQ 主詞要出現阿男");
});

test("驗收 5：FAQ 價格只用事實母稿的現售價（NT$3,800）", () => {
  const answers = visibleFaq().map((x) => x.a).join("");
  const prices = [...answers.matchAll(/NT\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));
  assert.ok(prices.length >= 1, "FAQ 要寫到價格");
  const allowed = new Set([3800, 590, 4800, 6800, 16800, 18000, 25000]);
  for (const n of prices) assert.ok(allowed.has(n), `FAQ 出現事實母稿沒有的金額 NT$${n}`);
});
