/**
 * geo-free-land-1：/free/（傳給開店的朋友的那一頁）
 *
 * ① 第一屏：標題、輸入框、三個「不用」；說清楚沒有去問 ChatGPT；全頁只有一張圖
 * ② 檢查沿用 /api/check，打不開不給分數；FB／IG／地圖網址不送檢查，改走「沒有官網」那一段
 * ③ 分享三句話＋連結沿用 share-panel.js；沒有放三句話的頁面行為不變
 * ④ 錢包推薦連結改回 free.anangeo.com；sitemap、llms.txt 有這一頁；和 /free-check/ 互相連結
 *
 * 跑法：node --test test/geo-free-land-1.test.js
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const URL_ = "https://anangeo.com/free/";
const page = () => read("free/index.html");
const text = (h) => h.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const body = () => page().match(/<body[\s\S]*<\/body>/)[0];
const section = (id) => body().match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`))[0];
const meta = (h, k) => h.match(new RegExp(`(?:name|property)="${k}" content="([^"]*)"`))[1];

/** 只拿 free.js 的純判斷，不接畫面 */
function api() {
  const window = {};
  vm.runInNewContext(read("free/free.js"), { window, URL, document: { getElementById: () => null, querySelectorAll: () => [] } });
  return window.AnanFree;
}
const plain = (o) => JSON.parse(JSON.stringify(o));

test("FL-1 第一屏：標題、輸入框、約 10 秒、不用登入、不用留信箱；並說清楚沒有去問 ChatGPT", () => {
  const h1 = [...body().matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]));
  assert.deepEqual(h1, ["你的官網，ChatGPT 讀得到嗎？"]);
  const first = section("check");
  const t = text(first);
  for (const w of ["免費看看", "約 10 秒", "不用登入", "不用留信箱", "總分", "沒有去問 ChatGPT"]) assert.ok(t.includes(w), w);
  assert.match(first, /<form[^>]*action="\/all\/#live-check"[^>]*method="get"/, "程式沒載到時，仍送到原本的檢查頁");
  assert.match(first, /<label[^>]*for="free-url"/);
});

test("FL-2 title、描述跟 /free-check/ 不重複；og 圖 1200x630、300KB 以內；全頁只有一張圖", () => {
  const a = page(), b = read("free-check/index.html");
  const title = (h) => h.match(/<title>([^<]*)<\/title>/)[1];
  assert.notEqual(title(a), title(b));
  assert.notEqual(meta(a, "description"), meta(b, "description"));
  assert.equal(a.match(/rel="canonical" href="([^"]*)"/)[1], URL_);
  assert.equal(meta(a, "og:image"), "https://anangeo.com/free/og-free.jpg");
  const jpg = readFileSync(path.join(ROOT, "free/og-free.jpg"));
  assert.ok(jpg.length < 300 * 1024, `${jpg.length}`);
  let i = 2; // 找 JPEG 的尺寸段
  while (!(jpg[i] === 0xff && jpg[i + 1] >= 0xc0 && jpg[i + 1] <= 0xc2)) i += 2 + jpg.readUInt16BE(i + 2);
  assert.deepEqual([jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)], [1200, 630]);
  assert.equal((body().match(/<img\b/g) || []).length, 1);
  for (const m of body().matchAll(/\/free\/[\w-]+\.webp/g)) assert.ok(statSync(path.join(ROOT, m[0])).size < 260 * 1024, m[0]);
});

test("FL-3 臉書、IG、地圖這類網址：不送檢查，改走沒有官網那一段；像的不要誤擋", () => {
  const { parseInput } = api();
  for (const [v, name] of [
    ["https://www.facebook.com/myshop", "臉書"], ["facebook.com/myshop", "臉書"], ["m.facebook.com/x", "臉書"], ["fb.me/x", "臉書"], ["FB.com/x", "臉書"],
    ["https://www.instagram.com/shop/", "IG"], ["instagram.com/shop?igsh=1", "IG"], ["https://maps.app.goo.gl/abc", "Google 地圖"],
    ["https://www.google.com/maps/place/x", "Google 地圖"], ["https://www.google.com.tw/maps/x", "Google 地圖"], ["https://maps.google.com/?q=x", "Google 地圖"],
    ["https://g.page/shop", "Google 地圖"], ["https://www.threads.com/@shop", "Threads"], ["https://line.me/R/ti/p/@x", "LINE"], ["https://lin.ee/x", "LINE"],
    ["來看我的店 https://www.facebook.com/share/abc/ 謝謝", "臉書"], ["https://facebook.com./x", "臉書"],
  ]) assert.deepEqual(plain(parseInput(v)), { kind: "platform", name }, v);
  for (const [v, url] of [
    ["myshop.com.tw", "https://myshop.com.tw"], [" https://myshop.com/a?b=1 ", "https://myshop.com/a?b=1"], ["http://myshop.tw", "http://myshop.tw"],
    ["https://notfacebook.com", "https://notfacebook.com"], ["https://facebook.com.myshop.tw", "https://facebook.com.myshop.tw"], ["https://myshop.tw/maps", "https://myshop.tw/maps"],
    ["https://sites.google.com/view/shop", "https://sites.google.com/view/shop"], ["我的店.台灣", "https://我的店.台灣"],
  ]) assert.deepEqual(plain(parseInput(v)), { kind: "ok", url }, v);
  for (const v of ["", "  "]) assert.equal(parseInput(v).kind, "empty");
  for (const v of ["我的店", "shop@gmail.com", "my shop.com", "ftp://shop.com", "shop..com", "https://"]) assert.equal(parseInput(v).kind, "bad", v);
});

test("FL-4 結果：讀得到才給分數；首頁打不開不給分數；轉去臉書的也改走沒有官網", () => {
  const { readReport } = api();
  const rep = (o = {}, h = {}) => ({ ok: true, score: 84, grade_light: "green", target_url: "https://www.cccnan.art/", ...o, checks: { homepage: { http_status: 200, final_url: "https://www.cccnan.art/", ...h } } });
  assert.deepEqual(plain(readReport(rep())), { kind: "score", score: 84, light: "green", host: "cccnan.art" });
  assert.equal(readReport(rep({ score: 65 }, { http_status: 403 })).kind, "unreadable");
  assert.equal(readReport(rep({ score: 65 }, { http_status: null })).kind, "unreadable");
  assert.deepEqual(plain(readReport(rep({}, { final_url: "https://www.facebook.com/myshop" }))), { kind: "platform", name: "臉書" });
  for (const bad of [null, {}, { ok: false }, { ok: true, score: "x", checks: {} }]) assert.equal(readReport(bad).kind, "failed");
  const src = read("free/free.js");
  assert.match(src, /\/api\/check\?url=/, "用同一支檢查");
  assert.doesNotMatch(src, /robots\.txt|llms\.txt/, "不另寫檢查規則");
});

test("FL-5 沒有官網：三個問題可複製，填店名會換進去，沒填留 ○○", () => {
  const { questions } = api();
  assert.equal((section("no-site").match(/data-question/g) || []).length, 3);
  const empty = plain(questions("", ""));
  assert.equal(empty.length, 3);
  assert.ok(empty.every((q) => q.includes("○○")));
  assert.deepEqual([...section("no-site").matchAll(/<p[^>]*data-question[^>]*>([\s\S]*?)<\/p>/g)].map((m) => text(m[1])), empty, "沒有程式也看得到一樣的字");
  const filled = plain(questions(" 小花美甲 ", "台中北屯美甲"));
  assert.ok(filled.every((q) => !q.includes("○○")));
  assert.ok(filled[0].includes("台中北屯美甲") && !filled[0].includes("小花美甲"), "第一題不能先講出店名");
  assert.ok(filled[1].includes("小花美甲") && filled[2].includes("小花美甲"));
});

test("FL-6 示範：真實跑出的結果、標日期；燈號門檻跟 check.js 一致", () => {
  const s = section("sample"), t = text(s);
  for (const w of ["cccnan.art", "2026-12-27", "84", "綠燈", "不代表"]) assert.ok(t.includes(w), w);
  assert.match(read("functions/api/check.js"), /score >= 80[\s\S]*?score >= 50/);
  assert.match(t, /80 分以上是綠燈，50 到 79 分是黃燈，未滿 50 分是紅燈/);
});

test("FL-7 三樣免費的頁都在；站內連結都存在；付費只在最底下出現一次，價格跟首頁一致", () => {
  const more = section("more");
  for (const u of ["/guides/store-owner-lesson-1/", "/guides/ai-wrong-price-detective/", "/guides/line-assistant-guide/"]) assert.ok(more.includes(`href="${u}"`), u);
  assert.match(text(more), /工具本身要另外付費/, "發文幫手要付費這件事先講");
  for (const m of body().matchAll(/href="(\/[^"]*)"/g)) {
    const u = new URL(m[1].replace(/&amp;/g, "&"), "https://anangeo.com");
    const f = path.join(ROOT, u.pathname, "index.html");
    assert.ok(existsSync(f), m[1]);
    if (u.hash && u.hash !== "#live-check") assert.ok(readFileSync(f, "utf8").includes(`id="${u.hash.slice(1)}"`), m[1]);
  }
  assert.deepEqual(text(body()).match(/NT\$[\d,]+/g), ["NT$3,800"]);
  assert.ok(read("index.html").includes("NT$3,800"));
  assert.equal((body().match(/href="\/pay\//g) || []).length, 1);
  assert.ok(body().indexOf('href="/pay/') > body().lastIndexOf("</section>"), "只在頁尾");
});

test("FL-8 不催、不嚇、不保證；不出現禁用字；不讓人以為問過 ChatGPT", () => {
  const t = text(body()) + read("free/free.js").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(t, /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時|限量|倒數|最後機會|錯過|淘汰|立刻|馬上|輸給|落後/);
  for (const m of t.matchAll(/保證/g)) assert.match(t.slice(Math.max(0, m.index - 6), m.index), /不|沒/);
  assert.doesNotMatch(t, /我們問過|幫你問 ?ChatGPT|ChatGPT 給你|ChatGPT 打/);
});

test("FL-9 分享：三句話可選，沿用 share-panel.js；LINE 會帶字；沒有三句話的頁面不變", () => {
  const s = section("share");
  const words = [...s.matchAll(/<input[^>]*type="radio"[^>]*value="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(words.length, 3);
  for (const w of words) assert.ok(text(s).includes(w), w);
  assert.match(s, /data-share-words/);
  assert.match(s, /data-share-end/);
  assert.match(page(), /<script src="\/share-panel\.js" defer><\/script>/);
  const window = { location: { href: URL_, search: "", pathname: "/free/" } };
  vm.runInNewContext(read("share-panel.js"), { window, document: { readyState: "loading", addEventListener() {} }, URL, URLSearchParams, setTimeout, clearTimeout });
  const { lineShareUrl, shareText } = window.AnanShare;
  assert.equal(lineShareUrl(URL_), `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(URL_)}`);
  assert.equal(lineShareUrl(URL_, words[0]), `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(URL_)}&text=${encodeURIComponent(words[0])}`);
  assert.equal(shareText(words[1], `${URL_}?ref=ANMINE22`), `${words[1]}\n${URL_}?ref=ANMINE22`);
  assert.equal(shareText("", URL_), URL_);
});

test("FL-10 錢包推薦連結改回 free.anangeo.com；同步點各一次；和 /free-check/ 互相連結", () => {
  assert.match(read("wallet/wallet.js"), /url: "https:\/\/free\.anangeo\.com\/", name: "免費幫店家看看"/);
  assert.equal(read("sitemap.xml").split(`<loc>${URL_}</loc>`).length, 2);
  assert.equal(read("llms.txt").split(`](${URL_})`).length, 2);
  assert.equal(read("llms-full.txt").split(URL_).length, 2);
  assert.equal(JSON.parse(read("ai/summary.json")).pages.filter((p) => p.url === URL_ && p.path === "/free/").length, 1);
  assert.match(body(), /href="\/free-check\/"/);
  assert.match(read("free-check/index.html"), /href="\/free\/"/);
});
