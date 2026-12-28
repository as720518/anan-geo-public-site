// geo-quote-1（2026-12-10）：報價說法補充（GEO 執行手冊十七；同業文章庫 61）
// 首頁價目區「先想清楚你要的是哪一種」、三張卡「這種情況你自己做就夠」、半代操舊連結抽查與原稿歸屬、
// 首次聯絡改成先講「最想多接哪一種客人」，/all/、/faq/、/terms/ 與給 AI 讀的檔同步。
// 價格數字一律不改：用改前抽出的 NT$ 金額（fixtures/geo-quote-1-prices-before.json）逐一比對。
// 跑法：node --test --test-timeout=120000 test/geo-quote-1.test.js
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");
const BEFORE = JSON.parse(read("test/fixtures/geo-quote-1-prices-before.json"));

const strip = (s) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, "");

/** 抽出所有 NT$ 金額（依出現順序）；非字串一律當空字串 */
export function extractPrices(text) {
  if (typeof text !== "string") return [];
  return [...text.matchAll(/NT\$\s?([\d,]+)/g)].map((m) => m[1]);
}
/** 與改前比對；回傳差異說明，空陣列＝完全相同 */
export function diffPrices(before, after) {
  const a = Array.isArray(before) ? before : [];
  const b = Array.isArray(after) ? after : [];
  const out = [];
  if (a.length !== b.length) out.push(`金額個數 ${a.length} → ${b.length}`);
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) out.push(`第 ${i + 1} 個 ${a[i] ?? "（無）"} → ${b[i] ?? "（無）"}`);
  return out;
}
const WORDS = ["優惠", "折扣", "限時", "限量", "保證"];
export function countWords(text) {
  const t = typeof text === "string" ? text : "";
  const c = Object.fromEntries(WORDS.map((w) => [w, t.split(w).length - 1]));
  c.AI = (t.match(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/g) || []).length;
  return c;
}

function section(html, re, label) {
  const m = html.match(re);
  assert.ok(m, `找不到 ${label}`);
  return m[1];
}
function faqLd(html) {
  const nodes = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((s) => JSON.parse(s[1]))
    .flatMap((p) => (p["@graph"] ? p["@graph"] : [p]));
  const faq = nodes.find((n) => n["@type"] === "FAQPage");
  assert.ok(faq, "要有 FAQPage");
  return faq.mainEntity.map((q) => q.acceptedAnswer.text).join("\n");
}

const CHOOSE_TITLE = "先想清楚你要的是哪一種";
const TARGET = "告訴我你最想多接哪一種客人（舉一筆最想要的訂單），再給 3 個";
const OLD_ASK = /3 個最想被點名|最希望客戶問 AI 時會提到您的 3 個|3 個最希望|最希望 AI 推薦你的 3 個|3 個你最想被 AI 推薦|最希望被找到的 3 個/;
const LINK_CHECK = "每月抽查 5 條三個月前發布的連結是否還在";
const OWNERSHIP = "原稿與圖檔每月一併交給你，所有權歸店家";

test("Q1 首頁價目區：先想清楚哪一種＋三張卡各一行「這種情況你自己做就夠」＋半代操抽查與原稿歸屬", () => {
  const home = read("index.html");
  const pricing = section(home, /<section class="act" id="pricing">([\s\S]*?)<\/section>/, "首頁價目區");
  const text = strip(pricing);
  assert.ok(text.includes(CHOOSE_TITLE), "價目表標題下要有「先想清楚你要的是哪一種」");
  assert.ok(pricing.indexOf(CHOOSE_TITLE) < pricing.indexOf('class="price-stack"'), "選擇段要在三張卡前面");
  assert.ok(text.includes("只想要固定數量的文章") && text.includes("自助發文幫手"), "只要文章數量→自助");
  assert.ok(/問ChatGPT、Google時找得到你、說得對/.test(text) && /健檢或半代操/.test(text), "要被找到、說得對→健檢或半代操");
  const cards = [...pricing.matchAll(/<article class="price-card[^"]*">([\s\S]*?)<\/article>/g)].map((m) => m[1]);
  assert.equal(cards.length, 4, "小店版組合與三張原有主力卡");
  const shop = strip(cards.shift());
  assert.match(shop, /^小店版官網改造18,000元／一次發文幫手590元／月/);
  assert.match(shop, /第一年合計25,080元第二年起一年7,080元/);
  for (const c of cards) {
    const diy = c.match(/<p class="card-diy">([\s\S]*?)<\/p>/);
    assert.ok(diy, "每張卡要有一行 card-diy");
    assert.match(strip(diy[1]), /^這種情況你自己做就夠：.{8,}/);
  }
  assert.match(strip(cards[0]), /只想知道問題在哪、自己會改/);
  assert.match(strip(cards[1]), /已有人每週寫文、資料也齊全/);
  const semi = strip(cards[2]);
  assert.ok(semi.includes(strip(LINK_CHECK)), "半代操要寫舊連結抽查");
  assert.ok(semi.includes(strip(OWNERSHIP)), "半代操要寫原稿歸屬");
});

test("Q2 首頁 Q5：可見文字與 FAQPage 都改成先傳店名和地區就好（geo-truth-1）", () => {
  const home = read("index.html");
  const visible = section(home, /<section class="act" id="home-faq">([\s\S]*?)<\/section>/, "首頁 FAQ");
  const homeTarget = "先傳店名和地區就好，找不到網址也沒關係，我先幫你看；價錢、想多接哪種客人、客人常問的話，開工前再一起整理。";
  assert.ok(visible.includes(homeTarget), "可見 Q5 要有新說法");
  assert.ok(faqLd(home).includes(homeTarget), "FAQPage 要同步");
  assert.equal(OLD_ASK.test(home), false, "舊說法要拿掉");
});

test("Q3 /all/：選擇段、三種方案自己做就夠、半代操抽查與原稿歸屬、首次聯絡新說法", () => {
  const all = read("all/index.html");
  const services = section(all, /<section class="section" id="services">([\s\S]*?)<!-- GEO-PLANS-END -->/, "/all/ 服務方案");
  const t = strip(services);
  assert.ok(t.includes(CHOOSE_TITLE));
  assert.ok(services.indexOf(CHOOSE_TITLE) < services.indexOf("<!-- GEO-PLANS-START -->"), "選擇段在價目表前");
  const diy = [...services.matchAll(/<p class="gp-diy"[^>]*data-diy="([a-z-]+)"[^>]*>([\s\S]*?)<\/p>/g)];
  assert.deepEqual(diy.map((m) => m[1]).sort(), ["entry-audit", "self", "semi"]);
  for (const m of diy) assert.match(strip(m[2]), /^這種情況你自己做就夠：/);
  assert.ok(t.includes(strip(LINK_CHECK)) && t.includes(strip(OWNERSHIP)));
  assert.ok(all.includes(TARGET), "可見首次聯絡要有新說法");
  assert.ok(faqLd(all).includes(TARGET), "/all/ FAQPage 同步");
  assert.equal(OLD_ASK.test(all), false, "舊說法要拿掉");
});

test("Q4 /faq/：首次詢問與三步驟改成先講最想多接哪一種客人，FAQPage 同步", () => {
  const faq = read("faq/index.html");
  const tf = faq.replace(/您/g, "你");
  assert.ok(tf.includes(TARGET), "可見文字要有新說法");
  assert.ok(faqLd(faq).replace(/您/g, "你").includes(TARGET), "FAQPage 要同步");
  assert.equal(OLD_ASK.test(faq), false, "舊說法要拿掉");
});

test("Q5 /terms/：加原稿歸屬一條（中文與英文摘要）", () => {
  const terms = read("terms/index.html");
  const li = [...terms.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => strip(m[1]));
  assert.ok(li.some((x) => x.includes("原稿與圖檔") && x.includes("所有權歸店家") && x.includes("每月")), "條款要有原稿歸屬");
  assert.match(terms, /drafts and images[^<]*belong to you/i, "英文摘要要同步");
});

test("Q6 給 AI 讀的檔：半代操說明同步抽查與原稿歸屬；首次聯絡同步新說法；不新增 AI 字", () => {
  for (const f of ["llms.txt", "llms-full.txt", "ai/summary.json", "ai-instructions/index.html"]) {
    const raw = read(f);
    const n = raw.split(LINK_CHECK).length - 1;
    assert.ok(n >= 2, `${f} 兩個半代操方案都要寫舊連結抽查（現在 ${n}）`);
    assert.ok(raw.split(OWNERSHIP).length - 1 >= 2, `${f} 兩個半代操方案都要寫原稿歸屬`);
    assert.equal(OLD_ASK.test(raw), false, `${f} 舊說法要拿掉`);
  }
  assert.ok(read("llms-full.txt").includes(TARGET), "llms-full 首次聯絡要同步");
  JSON.parse(read("ai/summary.json"));
});

test("Q7 價格數字與改前完全相同（每個檔、每個 NT$ 依序比對）", () => {
  const files = Object.keys(BEFORE.prices);
  assert.equal(files.length, 8);
  for (const f of files) {
    assert.ok(existsSync(resolve(GEO_ROOT, f)), `${f} 要存在`);
    // geo-compare-1：首頁新增的對照區另由 geo-compare-1 CP-2 對付款程式核對；這裡只拿掉那一塊，原有價格照樣依序逐一比對
    const html = f === "index.html" ? read(f).replace(/<section class="act" id="compare"[\s\S]*?<\/section>/, "") : read(f);
    assert.deepEqual(diffPrices(BEFORE.prices[f], extractPrices(html)), [], `${f} 價格數字被動到`);
  }
});

// 阿男 2026-12-16 裁定（阿男裁定-頻率-20261216.md）要求 7 檔「包含」逐字寫入頻率項與不保證句；
// Q8 僅排除此一句逐字裁定文案（含「不保證」），其餘全部字數（優惠／折扣／限時／限量／保證／AI）仍嚴格不得大於改前基準。
// （fx1 送審前檢查後，裁定欄名已改寫為「檢查搜尋助理怎麼講你」，不再需要排除 AI。）
const RULING_20261216_PHRASES = [
  "頻率是「多久檢查一次」，不保證每次都有新問題（流量小的網站本來就不常有新題目）。",
];
function stripRuling20261216(text) {
  let out = String(text ?? "");
  for (const p of RULING_20261216_PHRASES) out = out.split(p).join("");
  return out;
}

test("Q8 禁字：優惠、折扣、限時、限量、保證與 AI 的次數都不比改前多", () => {
  for (const [f, before] of Object.entries(BEFORE.forbidden_counts)) {
    const now = countWords(stripRuling20261216(read(f)));
    for (const [w, n] of Object.entries(before)) assert.ok(now[w] <= n, `${f}「${w}」從 ${n} 變 ${now[w]}`);
  }
});

test("Q9 失敗路徑：比對器抓得到改價、漏價、多價；空值／null／非字串不當機；禁字計數抓得到新增", () => {
  const before = extractPrices("NT$590 與 NT$4,800／月，首次 NT$14,400");
  assert.deepEqual(before, ["590", "4,800", "14,400"]);
  assert.notDeepEqual(diffPrices(before, extractPrices("NT$590 與 NT$4,900／月，首次 NT$14,400")), [], "改價要抓到");
  assert.notDeepEqual(diffPrices(before, extractPrices("NT$590 與 NT$4,800／月")), [], "漏價要抓到");
  assert.notDeepEqual(diffPrices(before, extractPrices(`${"NT$590 與 NT$4,800／月，首次 NT$14,400"} NT$1`)), [], "多價要抓到");
  assert.deepEqual(extractPrices(null), []);
  assert.deepEqual(extractPrices(undefined), []);
  assert.deepEqual(extractPrices(42), []);
  assert.deepEqual(extractPrices(""), []);
  assert.deepEqual(diffPrices(null, null), []);
  assert.notDeepEqual(diffPrices(null, ["590"]), []);
  assert.equal(countWords(null).保證, 0);
  assert.equal(countWords("限時優惠，保證有效").限時, 1);
  assert.equal(countWords("用 AI 寫；MAIL 與 AIM 不算").AI, 1, "AI 計數只算獨立字");
  // 重複跑同一個比對結果一樣（無狀態）
  assert.deepEqual(diffPrices(before, before), diffPrices(before, before));
});
