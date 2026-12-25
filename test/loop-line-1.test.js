/**
 * loop-line-1：老闆教學 /guides/line-how-to-post/（LINE 怎麼發文）
 *
 * 守門：頁面存在；標題用客人原話；結論寫明 LINE VOOM 台灣 2026-09-30 已停；
 * 費用只用 2026-11-01 起的官方新價（舊價 800／1,200 不得當現價）；試算表算式正確；
 * 外部出處只連 LINE 官方網域；FAQPage、HowTo 與頁面文字一致；
 * sitemap／rss／llms／llms-full／summary.json／/all/ 都同步；結尾只有一個下一步且帶 utm_campaign。
 * 跑法：node --test test/loop-line-1.test.js
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const PATH_ = "/guides/line-how-to-post/";
const URL_ = `https://anangeo.com${PATH_}`;
const FILE = "guides/line-how-to-post/index.html";
const page = () => read(FILE);
const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = (h) => decode(h.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const main = () => page().match(/<main\b[\s\S]*?<\/main>/)[0];
const graph = () => JSON.parse(page().match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
const node = (t) => graph().find((n) => n["@type"] === t);
const num = (s) => Number(s.replace(/[^\d.]/g, ""));

test("頁面存在，標題用客人原話，title／og:title／h1／headline 一致", () => {
  assert.ok(existsSync(path.join(ROOT, FILE)), `缺 ${FILE}`);
  const h = page();
  const title = h.match(/<title>([^<]*)<\/title>/)[1].split("｜")[0];
  assert.match(title, /^LINE 怎麼發文？/);
  assert.equal(h.match(/property="og:title" content="([^"]*)"/)[1], title);
  assert.deepEqual([...h.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1])), [title]);
  assert.equal(node("Article").headline, title);
  assert.equal(h.match(/rel="canonical" href="([^"]*)"/)[1], URL_);
  assert.equal(h.match(/property="og:url" content="([^"]*)"/)[1], URL_);
});

test("開頭先給結論：VOOM 台灣 2026-09-30 已停，對照表分清楚四列", () => {
  const lead = text(main().match(/<p class="subpage-lead">([\s\S]*?)<\/p>/)[1]);
  assert.match(lead, /VOOM/);
  assert.match(lead, /2026 年 9 月 30 日/);
  assert.match(lead, /群發訊息/);
  const table = main().match(/<table[^>]*id="compare"[\s\S]*?<\/table>/)[0];
  assert.equal((table.match(/<tr>/g) || []).length, 5, "表頭＋四列");
  for (const w of ["個人的 LINE VOOM 貼文", "官方帳號的 VOOM 貼文", "官方帳號群發訊息", "群組記事本貼文"]) assert.ok(text(table).includes(w), w);
});

test("費用：只用 2026-11-01 起的新價，舊價不得出現在方案表", () => {
  const plan = text(main().match(/<table[^>]*id="plans"[\s\S]*?<\/table>/)[0]);
  for (const w of ["0 元", "200 則", "1,000 元", "3,000 則", "1,400 元", "6,000 則"]) assert.ok(plan.includes(w), w);
  assert.doesNotMatch(plan, /800 元|1,200 元/);
  assert.match(text(main()), /未稅/);
});

test("試算表每列都算得對（好友 × 次數，超出部分每則 0.2 元）", () => {
  const t = main().match(/<table[^>]*id="calc"[\s\S]*?<\/table>/)[0];
  const rows = [...t.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1).map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1])));
  assert.ok(rows.length >= 4);
  for (const [friends, times, msgs, , fee] of rows) {
    const n = num(friends) * num(times);
    assert.equal(num(msgs), n, `${friends}×${times}`);
    const want = n <= 200 ? 0 : n <= 3000 ? 1000 : 1400 + Math.max(0, n - 6000) * 0.2;
    assert.equal(num(fee), want, `${n} 則的費用`);
  }
});

test("出處：外部連結只有 LINE 官方網域，且有查證日期", () => {
  const ext = [...main().matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => new URL(decode(m[1])));
  assert.ok(ext.length >= 8);
  const ok = /(^|\.)(line\.me|linebiz\.com|line\.biz|lycbiz\.com)$/;
  for (const u of ext) assert.match(u.hostname, ok, u.href);
  assert.match(text(main()), /查證日期：2026-12-25/);
});

test("FAQPage 與 HowTo 逐字等於頁面文字", () => {
  const body = text(main());
  const faq = node("FAQPage").mainEntity;
  assert.ok(faq.length >= 4);
  for (const q of faq) {
    assert.ok(body.includes(q.name), q.name);
    assert.ok(body.includes(q.acceptedAnswer.text), q.acceptedAnswer.text);
  }
  const steps = node("HowTo").step;
  const ids = [...main().matchAll(/<li id="(send-\d)"/g)].map((m) => m[1]);
  assert.equal(steps.length, ids.length);
  steps.forEach((s, i) => {
    assert.equal(s.url, `${URL_}#${ids[i]}`);
    assert.ok(body.includes(s.name) && body.includes(s.text), s.name);
  });
});

test("結尾只有一個下一步，帶 utm_campaign=loop-line-post，且連到存在的頁", () => {
  const btns = [...main().matchAll(/<a class="btn[^"]*" href="([^"]+)"/g)].map((m) => decode(m[1]));
  assert.equal(btns.length, 1);
  const u = new URL(btns[0], "https://anangeo.com");
  assert.equal(u.searchParams.get("utm_campaign"), "loop-line-post");
  assert.ok(existsSync(path.join(ROOT, u.pathname, "index.html")), u.pathname);
  assert.match(text(main()), /不會替你發 LINE 群發訊息/);
});

test("不誇大、不催逼", () => {
  assert.doesNotMatch(text(page().match(/<body>[\s\S]*<\/body>/)[0]), /保證|限時|限量|最後機會|錯過|淘汰|必看|爆紅|業績翻倍/);
});

test("對外文案禁用字：新頁與本單在其他檔新增的文案不含 AI、人工智慧、優惠、折扣、限時", () => {
  const bad = /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時/;
  // 頁尾標語是 geo-footer-1 全站定稿（geo-footer-1.test.js 逐字守著），只排除這一句
  const body = text(page().match(/<body>[\s\S]*<\/body>/)[0]).replace("幫店家檢查 AI 會不會推薦你，並一起修好。", "");
  assert.doesNotMatch(body, bad);
  assert.doesNotMatch(JSON.stringify(graph()), bad);
  // 其他檔案只查本單新增的文案，不拿禁用字去改線上既有文字
  const added = [
    read("all/index.html").match(/<article[^>]*id="article-7"[\s\S]*?<\/article>/)[0],
    read("all/index.html").match(/<button[^>]*data-guide="g7"[\s\S]*?<\/button>/)[0],
    read("guides/line-assistant-guide/index.html").split("\n").find((l) => l.includes(PATH_)),
    read("guides/store-owner-lesson-1/index.html").match(new RegExp(`<a[^>]*href="${PATH_}"[\\s\\S]*?</a>`))[0],
    read("rss.xml").split("<item>").find((b) => b.includes(URL_)),
    read("llms.txt").split("\n").find((l) => l.includes(URL_)),
    read("llms-full.txt").match(/### 4\.7 [\s\S]*?(?=\n## )/)[0],
  ];
  for (const a of added) assert.doesNotMatch(text(a), bad);
});

test("/all/ 指南區標題：只把篇數改成 7，其餘維持線上原文（基底 563bae1）", () => {
  const h2 = text(read("all/index.html").match(/<h2>\d+ 篇白話指南[\s\S]*?<\/h2>/)[0]);
  assert.equal(h2, "6 篇白話指南與微課：看懂怎麼讓 AI 推薦你".replace(/^6/, "7"));
});

test("則數用完（剩 0 則）與還有剩（例如 1 則）分開答：剩 0 則不得教指定則數", () => {
  const faq = node("FAQPage").mainEntity;
  const zero = faq.find((q) => /用完了/.test(q.name)).acceptedAnswer.text;
  assert.match(zero, /剩下 0 則/);
  assert.match(zero, /等下個月/);
  assert.match(zero, /升級/);
  assert.doesNotMatch(zero, /指定群發訊息則數|隨機|一部分好友/);
  const some = faq.find((q) => /還有剩/.test(q.name)).acceptedAnswer.text;
  assert.match(some, /指定群發訊息則數/);
  assert.match(some, /不能超過可傳送則數/);
  assert.match(some, /只剩 1 則，最多就填 1 則/);
  assert.match(some, /隨機/);
});

test("同步點：sitemap、rss、llms、llms-full、summary.json 各一次；/all/ 有卡片且篇數對", () => {
  assert.equal(read("sitemap.xml").split(`<loc>${URL_}</loc>`).length, 2);
  assert.equal(read("rss.xml").split(`<link>${URL_}</link>`).length, 2);
  assert.ok(read("llms.txt").includes(URL_));
  assert.ok(read("llms-full.txt").includes(URL_));
  assert.equal(JSON.parse(read("ai/summary.json")).pages.filter((p) => p.url === URL_).length, 1);
  const lm = read("sitemap.xml").split("<url>").find((b) => b.includes(URL_)).match(/<lastmod>([^<]+)/)[1];
  assert.equal(lm, node("Article").dateModified.slice(0, 10));
  const all = read("all/index.html");
  const cards = (all.match(/data-guide-article="/g) || []).length;
  assert.ok(all.includes(`href="${PATH_}"`));
  assert.ok(all.includes(`全部 ${cards} 篇`) && all.includes(`${cards} 篇白話指南`));
  assert.equal((all.match(/data-guide="g\d"/g) || []).length, cards);
});

test("內部連結：LINE 發文幫手教學與第 1 堂都連過來", () => {
  for (const f of ["guides/line-assistant-guide/index.html", "guides/store-owner-lesson-1/index.html"]) assert.ok(read(f).includes(`href="${PATH_}"`), f);
});
