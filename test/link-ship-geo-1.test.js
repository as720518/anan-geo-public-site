import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(".." + path + "index.html", import.meta.url), "utf8");

// link-map-1 建議表第 8～12 條，依序核對定位文字、整句、可點文字和目標。
const links = [
  ["questions-before-hiring-geo-or-web-vendor", "我寫在報價單上給你",
    "拿我的報價來比時，可以對照完整價目表，把一次付的錢和每月要付的錢分開算。", "完整價目表", "/all/#services"],
  ["geo-website-cost-small-business", "之後想每個月有人整理",
    "首頁的價目表把自己發文跟請人代發的月費列在一起，方便你比。", "首頁的價目表", "/#pricing"],
  ["line-assistant-guide", "就能同步更新官網與 Threads",
    "想知道這個幫手一個月多少錢，可以看自助發文幫手的月費。", "自助發文幫手的月費", "/#pricing"],
  ["why-chatgpt-not-showing-my-shop-price", "做完，客人上網查",
    "想看看官網首頁有沒有把服務寫清楚，可以貼上網址，免費看分數。", "貼上網址，免費看分數", "/#quick-check"],
  ["website-contract-expired-not-renewing", "以後要換人，帳號都還在你手上",
    "換好網址後，可以到阿男 GEO 首頁貼上新網址，看看網站的文字讀不讀得到。", "阿男 GEO 首頁", "/"],
];

for (const [slug, marker, sentence, label, href] of links) {
  test(slug + " 段落位置、逐字連結與目標", () => {
    const html = read("/guides/" + slug + "/");
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
    const paragraphs = [...main.matchAll(/<p\b[^>]*>[\s\S]*?<\/p>/g)];
    const anchors = paragraphs.filter(p => p[0].includes(marker));
    assert.equal(anchors.length, 1, marker);
    const [anchor] = anchors;
    const link = '<a href="' + href + '">' + label + '</a>';
    const expected = "<p>" + sentence.replace(label, link) + "</p>";
    assert.ok(main.slice(anchor.index + anchor[0].length).trimStart().startsWith(expected), expected);
    assert.equal(main.split(link).length - 1, 1, label);
    const [path, id] = href.split("#");
    const destination = read(path);
    if (id) assert.ok(destination.includes('id="' + id + '"'), href);
  });
}
