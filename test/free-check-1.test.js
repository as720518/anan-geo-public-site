/**
 * free-check-1：/free-check/（預算有限，有沒有免費看網站分數的方法？）
 *
 * 守門：開頭先給答案；檢查項目、配分、讀取上限跟 functions/api/check.js 一致；
 * 要留 Email 才看得到明細這件事要講；NT$3,800 內容逐字等於首頁卡片；
 * 輸入框沿用 home-landing.js（不另寫檢查），網址打錯有白話提示；
 * FAQPage 與頁面文字一致；sitemap／rss／llms／llms-full／summary.json 同步；首頁與 /faq/ 各一個連結。
 * 跑法：node --test test/free-check-1.test.js
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const PATH_ = "/free-check/";
const URL_ = `https://anangeo.com${PATH_}`;
const FILE = "free-check/index.html";
const QUESTION = "預算有限，有沒有免費看網站分數的方法？"; // geo-compare-1：免費的一律改叫「免費看網站分數」
const page = () => read(FILE);
const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = (h) => decode(h.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const main = () => page().match(/<main\b[\s\S]*?<\/main>/)[0];
const graph = () => JSON.parse(page().match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
const node = (t) => graph().find((n) => n["@type"] === t);
const section = (id) => main().match(new RegExp(`<article class="subpage-card" id="${id}"[\\s\\S]*?</article>`))[0];

test("頁面存在，title／og:title／h1／headline 都是客人的問題", () => {
  assert.ok(existsSync(path.join(ROOT, FILE)), `缺 ${FILE}`);
  const h = page();
  assert.equal(h.match(/<title>([^<]*)<\/title>/)[1].split("｜")[0], QUESTION);
  assert.equal(h.match(/property="og:title" content="([^"]*)"/)[1], QUESTION);
  assert.deepEqual([...h.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1])), [QUESTION]);
  assert.equal(node("Article").headline, QUESTION);
  assert.equal(h.match(/rel="canonical" href="([^"]*)"/)[1], URL_);
  assert.equal(h.match(/property="og:url" content="([^"]*)"/)[1], URL_);
});

test("開頭第一個字就是答案，並寫明不等於保證被推薦", () => {
  const lead = text(main().match(/<p class="subpage-lead">([\s\S]*?)<\/p>/)[1]);
  assert.match(lead, /^有。/);
  for (const w of ["免費", "不用登入", "約 10 秒", "不等於保證被推薦"]) assert.ok(lead.includes(w), w);
  assert.ok(main().indexOf('class="subpage-lead"') < main().indexOf('id="quick-check-form"'));
});

test("檢查項目跟 check.js 一致：配分、6＋2 個機器人、燈號門檻、讀取上限", () => {
  const src = read("functions/api/check.js");
  const card = section("checks");
  const t = text(card);
  const maxOf = (fn) => Number(src.match(new RegExp(`function ${fn}[\\s\\S]*?max_score: (\\d+)`))[1]);
  const rows = [...card.matchAll(/<tr data-check="(\w+)">([\s\S]*?)<\/tr>/g)].map((m) => [m[1], text(m[2])]);
  assert.deepEqual(rows.map((r) => r[0]), ["robots", "llms", "homepage"]);
  for (const [i, fn] of ["evaluateRobotsCheck", "evaluateLlmsCheck", "evaluateHomepageCheck"].entries()) {
    assert.ok(rows[i][1].includes(`${maxOf(fn)} 分`), `${rows[i][0]} 配分`);
  }
  for (const list of ["SEARCH_BOTS", "TRAINING_BOTS"]) {
    const bots = src.match(new RegExp(`const ${list} = \\[([\\s\\S]*?)\\]`))[1].match(/"([^"]+)"/g).map((s) => s.slice(1, -1));
    for (const b of bots) assert.ok(rows[0][1].includes(b), b);
    assert.ok(rows[0][1].includes(`${bots.length} 個`), list);
  }
  assert.match(src, /if \(score >= 80\) \{\s*gradeLight = "green"/);
  assert.match(src, /else if \(score >= 50\) \{\s*gradeLight = "yellow"/);
  assert.match(t, /80 分以上是綠燈，50 到 79 分是黃燈，未滿 50 分是紅燈/);
  assert.match(src, /MAX_HTML_BYTES = 512 \* 1024/);
  assert.match(text(section("limits")), /512KB/);
  // 不計分的項目要說不計分
  assert.match(t, /不算進總分/);
  const conv = read("functions/lib/conversion-wuxing.js");
  for (const k of ["mobile_readability", "pain_and_knowledge", "proof_and_cases", "entry_ladder"]) assert.ok(conv.includes(`key: "${k}"`), k);
});

test("要留 Email 才看得到明細，頁面要先講清楚", () => {
  assert.match(read("all/index.html"), /id="live-unlock-gate"/);
  const t = text(section("checks"));
  assert.match(t, /留 Email/);
  assert.match(t, /後續實戰資訊/);
  assert.match(t, /隨時取消/);
  const f = main().match(/<form[^>]*id="quick-check-form"[\s\S]*?<\/form>/)[0];
  assert.match(text(f), /總分不用留信箱/);
});

test("看不到什麼、兩個真實結果、先改三件事都在", () => {
  assert.match(text(section("limits")), /ChatGPT、Gemini、Perplexity/);
  const s = text(section("samples"));
  for (const w of ["anangeo.com", "cccnan.art", "100 分", "84 分", "2026-12-25", "都是我自己的站"]) assert.ok(s.includes(w), w);
  const img = section("samples").match(/<img[^>]*>/)[0];
  assert.ok(existsSync(path.join(ROOT, img.match(/src="\/([^"]+)"/)[1])));
  assert.match(img, /alt="[^"]{10,}"/);
  assert.match(img, /width="\d+" height="\d+"/);
  assert.equal((section("fix").match(/<li id="fix-\d"/g) || []).length, 3);
});

test("NT$3,800 健檢：價格、摘要、包含／不包含／驗收逐字等於首頁卡片", () => {
  const home = read("index.html");
  const card = home.match(/<article class="price-card is-anchor">[\s\S]*?<\/article>/)[0];
  const mine = text(section("paid"));
  assert.ok(text(card).includes("NT$3,800"));
  assert.ok(mine.includes("NT$3,800／單次"));
  assert.ok(mine.includes(text(card.match(/<p class="card-summary">([\s\S]*?)<\/p>/)[1])));
  const dds = [...card.matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map((m) => text(m[1]));
  assert.equal(dds.length, 3);
  for (const d of dds) assert.ok(mine.includes(d), d.slice(0, 30));
  const prices = new Set(text(main()).match(/NT\$[\d,]+/g));
  assert.deepEqual([...prices], ["NT$3,800"]);
  assert.match(section("paid"), /href="\/pay\/\?plan=entry-audit"/);
});

test("FAQPage 剛好三題，逐字等於頁面文字", () => {
  const body = text(section("faq"));
  const faq = node("FAQPage").mainEntity;
  assert.equal(faq.length, 3);
  assert.deepEqual([...section("faq").matchAll(/<h3>([\s\S]*?)<\/h3>/g)].map((m) => text(m[1])), faq.map((q) => q.name));
  for (const q of faq) assert.ok(body.includes(q.acceptedAnswer.text), q.name);
});

test("輸入框沿用 #quick-check 做法：同一支 home-landing.js、同一個目的地，頁面沒有自己的檢查程式", () => {
  const f = main().match(/<form[^>]*id="quick-check-form"[^>]*>/)[0];
  assert.match(main(), /id="quick-check"/);
  assert.match(f, /action="\/all\/#live-check"/);
  assert.match(f, /method="get"/);
  assert.match(main(), /<input[^>]*name="url"/);
  assert.match(main(), /<label[^>]*for="site-url"/);
  assert.match(page(), /<script src="\/home-landing\.js" defer><\/script>/);
  assert.doesNotMatch(page(), /\/api\/check/);
});

/** 用假的表單跑真正的 home-landing.js */
function submit(value, { withHint = true } = {}) {
  const hint = { textContent: "", hidden: true };
  const input = { value, attrs: {}, focused: false, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() { this.focused = true; } };
  let onSubmit;
  const form = {
    addEventListener: (type, fn) => { if (type === "submit") onSubmit = fn; },
    querySelector: (q) => (q.includes("name=") ? input : withHint && q.includes("data-quick-check-hint") ? hint : null),
  };
  const out = { went: null, prevented: false };
  const location = { pathname: PATH_, search: "", hash: "", assign: (u) => { out.went = u; }, replace() {} };
  const window = { location, addEventListener() {}, localStorage: null };
  const document = { readyState: "complete", getElementById: (id) => (id === "quick-check-form" ? form : null), addEventListener() {} };
  vm.runInNewContext(read("home-landing.js"), { window, document, URL, URLSearchParams, encodeURIComponent, decodeURIComponent, fetch: async () => ({}) });
  onSubmit({ preventDefault: () => { out.prevented = true; } });
  return { ...out, hint, input };
}

test("網址打錯：留在原頁、白話提示怎麼填，不送出", () => {
  for (const bad of ["", "   ", "我的店", "notaurl", "https://", "my shop.com", "shop@gmail.com", "ftp://shop.com", "https://.", "shop..com", "shop."]) {
    const r = submit(bad);
    assert.equal(r.went, null, `「${bad}」不該送出`);
    assert.ok(r.prevented, bad);
    assert.equal(r.hint.hidden, false, bad);
    assert.match(r.hint.textContent, /https:\/\//, bad);
    assert.equal(r.input.attrs["aria-invalid"], "true");
    assert.ok(r.input.focused);
  }
});

test("網址正確（有沒有 https 都行）：導到 /all/ 原本的檢查", () => {
  for (const [v, want] of [["cccnan.art", "https://cccnan.art"], [" https://anangeo.com ", "https://anangeo.com"], ["http://shop.com.tw/a?b=1", "http://shop.com.tw/a?b=1"], ["我的店.台灣", "https://我的店.台灣"]]) {
    const r = submit(v);
    assert.equal(r.went, `/all/?url=${encodeURIComponent(want)}#live-check`);
    assert.equal(r.hint.hidden, true);
  }
});

test("首頁與導流頁沒有提示欄，送出行為跟原本一樣", () => {
  assert.equal(submit("notaurl", { withHint: false }).went, `/all/?url=${encodeURIComponent("https://notaurl")}#live-check`);
  const empty = submit("", { withHint: false });
  assert.equal(empty.went, null);
  assert.equal(empty.prevented, false);
  for (const f of ["index.html", "from-video/index.html"]) assert.doesNotMatch(read(f), /data-quick-check-hint/);
});

test("不催逼、不誇大；禁用字不出現（頁尾全站定稿那句除外）", () => {
  const body = text(page().match(/<body>[\s\S]*<\/body>/)[0]).replace("幫店家檢查 AI 會不會推薦你，並一起修好。", "");
  const bad = /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時|限量|倒數|最後機會|錯過|淘汰|必看|爆紅|立刻|馬上/;
  assert.doesNotMatch(body, bad);
  assert.doesNotMatch(JSON.stringify(graph()), bad);
  for (const m of body.matchAll(/保證/g)) assert.match(body.slice(Math.max(0, m.index - 6), m.index), /不|沒/, body.slice(m.index - 12, m.index + 8));
});

test("同步點：sitemap、rss、llms、llms-full、summary.json 各一次，日期一致", () => {
  assert.equal(read("sitemap.xml").split(`<loc>${URL_}</loc>`).length, 2);
  assert.equal(read("rss.xml").split(`<link>${URL_}</link>`).length, 2);
  assert.equal(read("llms.txt").split(`](${URL_})`).length, 2);
  assert.equal(read("llms-full.txt").split(URL_).length, 2);
  assert.equal(JSON.parse(read("ai/summary.json")).pages.filter((p) => p.url === URL_ && p.path === PATH_ && p.title === QUESTION).length, 1);
  const lm = read("sitemap.xml").split("<url>").find((b) => b.includes(URL_)).match(/<lastmod>([^<]+)/)[1];
  assert.equal(lm, node("Article").dateModified.slice(0, 10));
});

test("首頁與 /faq/ 各有一個連到這頁的連結；頁內站內連結都存在", () => {
  for (const f of ["index.html", "faq/index.html"]) assert.equal(read(f).split(`href="${PATH_}"`).length, 2, f);
  for (const m of main().matchAll(/href="(\/[^"]*)"/g)) {
    const u = new URL(decode(m[1]), "https://anangeo.com");
    const file = path.join(ROOT, u.pathname, "index.html");
    assert.ok(existsSync(file), u.pathname);
    if (u.hash) assert.ok(readFileSync(file, "utf8").includes(`id="${u.hash.slice(1)}"`), m[1]);
  }
  for (const m of main().matchAll(/href="#([^"]+)"/g)) assert.ok(page().includes(`id="${m[1]}"`), m[1]);
});
