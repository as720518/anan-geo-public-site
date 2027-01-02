import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const path = "/guides/website-contract-expired-not-renewing/";
const url = "https://anangeo.com" + path;
const related = ["ai-wrong-price-detective", "why-ai-misses-your-site"];
const read = file => readFileSync(new URL(".." + file, import.meta.url), "utf8");
const page = () => read(path + "index.html");
const hash = text => createHash("sha256").update(text).digest("hex");
const graph = html => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
// link-ship-geo-1（總經理 2027-01-01 裁定）：只拿掉後來核定加上的整句，原文與出處仍逐字核對。
const linkShip = ["<p>換好網址後，可以到<a href=\"/\">阿男 GEO 首頁</a>貼上新網址，看看網站的文字讀不讀得到。</p>"];
const body = html => linkShip.reduce((s, x) => s.replace(x, ""), html.slice(html.indexOf("<h1>"))
  .split("<div data-share-end>")[0].replace(/<div class="subpage-meta">[\s\S]*?<\/div>/, ""));

test("核准稿逐字、出處順序、LINE 及分享入口", () => {
  const html = page();
  const content = body(html);
  // 文章-總經理讀後.md 分隔線前，逐行去 Markdown 標記、清單序號與空行，保留行內空格。
  const blocks = content.replace(/<[^>]+>/g, "").split("\n").map(s => s.trim()).filter(Boolean);
  assert.equal(blocks.length, 58);
  assert.equal(hash(blocks.join("\n")), "47df800acc78f17955764ac83ae9ce260f1d030f1c3b733e5aa51e08efa678c9");
  const links = [...content.matchAll(/href="([^"]+)"/g)].map(m => m[1].replaceAll("&amp;", "&"));
  const sources = links.filter(link => !link.startsWith("https://line.me/"));
  assert.equal(hash(sources.join("\n")), "3f3ce2f9cf55ccf1d3a501e7fec7c70c9f497a2746202e06d8a94bfb0102200d");
  assert.deepEqual(graph(html).find(n => n["@type"] === "Article").citation, [...new Set(sources)]);
  assert.match(content, /<a href="https:\/\/line\.me\/R\/ti\/p\/@954pwtpz"[^>]*>把店名和地區傳給我<\/a>/);
  assert.match(html, /作者：阿男<\/span>/);
  assert.match(html, /<script src="\/share-panel\.js" defer>/);
  assert.equal(html.split("data-share-end").length, 2);
});

test("站點索引、指南篩選、兩篇延伸閱讀雙向互連", () => {
  for (const [file, entry] of [["sitemap.xml", "<loc>" + url + "</loc>"], ["rss.xml", "<link>" + url + "</link>"],
    ["llms.txt", url], ["llms-full.txt", url]]) {
    assert.equal(read("/" + file).split(entry).length, 2, file);
  }
  assert.equal(JSON.parse(read("/ai/summary.json")).pages.filter(p => p.url === url && p.path === path).length, 1);
  const all = read("/all/index.html");
  assert.ok(all.includes('data-guide="g8"') && all.includes("全部 21 篇"));
  assert.ok(all.match(/data-guide-article="g8"[\s\S]*?<\/article>/)[0].includes('href="' + path + '"'));
  for (const slug of related) {
    assert.ok(page().includes('href="/guides/' + slug + '/"'));
    assert.ok(read("/guides/" + slug + "/index.html").includes('href="' + path + '"'));
  }
});

test("Article、FAQPage、BreadcrumbList 對應頁面", () => {
  const html = page();
  const nodes = graph(html);
  const get = type => nodes.find(n => n["@type"] === type);
  const article = get("Article");
  assert.equal(article.author.name, "阿男");
  assert.equal(article.datePublished.slice(0, 10), "2026-12-31");
  assert.equal(article.headline, html.match(/<h1>(.*?)<\/h1>/)[1]);
  assert.equal(get("BreadcrumbList").itemListElement.at(-1).item, url);
  const faq = get("FAQPage").mainEntity;
  assert.equal(faq.length, 3);
  for (const q of faq) {
    assert.ok(body(html).includes(q.name) && body(html).includes(q.acceptedAnswer.text));
  }
});

test("含 JSON-LD 在內全頁無本名、店家及廠商識別字或金額", () => {
  const html = page().replace(/(?:%[a-f0-9]{2})+/gi, decodeURIComponent).toLowerCase();
  assert.doesNotMatch(html, /nt\$|\$\s*\d|[\d萬千百]\s*元|新台幣|29,?800|18,?000|4,?800|75,?600|五萬|兩萬|互聯網專案/);
  // 不在公開版本庫留下個案識別字，依字數比對摘要。
  const banned = new Map([
    [1, ["5867b96a83cb16faf440d7990931b0ba57d5db4bf2baf3e545ff3543afeed7b8"]],
    [2, ["3556d272006967a82a5cdbf17044817e0cd861faea9a13f8bb1c8f7267693e48"]],
    [4, ["fd8efc3b3a900ae928b23dded298053396feb65a4d34035a2400a70940fc58e5"]],
    [7, ["da3caa4f3b636d84cd1c13be253d4ef83962dfb008a3ad9ee2aba38e8f09ad26","1c6260701b8a58cc270e6712018f5e4f743220a0e9b721bc0ab2814a11e8eead"]],
    [8, ["4c6517404062cd7bb917a85d1bddbbb8e11c91caab652ad9878c5123639b0b25","6367ced05319094f78ba13a18101d99d3c2ae82b775184577f1643a9a5b7a983"]]
  ]);
  for (const [length, digests] of banned) {
    for (let i = 0; i <= html.length - length; i++) {
      assert.ok(!digests.includes(hash(html.slice(i, i + length))), "識別字出現在位置 " + i);
    }
  }
});
