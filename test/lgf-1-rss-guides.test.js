/**
 * lgf-1：rss.xml 要收齊 sitemap.xml 裡的每篇 /guides/ 教學
 *
 * 起因：sitemap 和 llms.txt 有 6 篇 guides，rss.xml 只有 4 篇
 * （少 store-owner-lesson-1、line-assistant-guide）。
 * 守門：兩邊的 /guides/ 篇數相同、網址集合相同、rss 不重複列同一篇。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const GUIDE_RE = /^https:\/\/anangeo\.com\/guides\/[^/<\s]+\/$/;

function read(name) {
  return readFileSync(path.join(GEO_ROOT, name), "utf8");
}

function tagValues(xml, tag) {
  const re = new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, "g");
  return [...xml.matchAll(re)].map((m) => m[1]);
}

function sitemapGuides() {
  return tagValues(read("sitemap.xml"), "loc").filter((u) => GUIDE_RE.test(u));
}

function rssGuides() {
  const xml = read("rss.xml");
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  return items.flatMap((body) => tagValues(body, "link")).filter((u) => GUIDE_RE.test(u));
}

test("lgf-1：sitemap 裡的 /guides/ 篇數＝rss 裡的 /guides/ 篇數", () => {
  const sm = sitemapGuides();
  const rss = rssGuides();
  assert.ok(sm.length > 0, "sitemap 至少要有 1 篇 /guides/（避免兩邊都 0 篇時誤判通過）");
  assert.equal(rss.length, sm.length, `rss ${rss.length} 篇、sitemap ${sm.length} 篇`);
});

test("lgf-1：rss 的 /guides/ 網址集合＝sitemap，且不重複", () => {
  const sm = sitemapGuides();
  const rss = rssGuides();
  assert.equal(new Set(rss).size, rss.length, "rss 有重複的 /guides/ 網址");
  assert.equal(new Set(sm).size, sm.length, "sitemap 有重複的 /guides/ 網址");
  assert.deepEqual([...rss].sort(), [...sm].sort());
});

test("lgf-1：rss 每篇 /guides/ 的 guid 等於 link，且有標題、日期、摘要", () => {
  const xml = read("rss.xml");
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  const guideItems = items.filter((b) => tagValues(b, "link").some((u) => GUIDE_RE.test(u)));
  assert.ok(guideItems.length > 0);
  for (const body of guideItems) {
    const [link] = tagValues(body, "link");
    const guid = body.match(/<guid isPermaLink="true">([^<]*)<\/guid>/);
    assert.ok(guid, `${link} 缺 guid`);
    assert.equal(guid[1], link);
    for (const tag of ["title", "pubDate", "description"]) {
      const [v] = tagValues(body, tag);
      assert.ok(v && v.trim(), `${link} 缺 ${tag}`);
    }
    const [pub] = tagValues(body, "pubDate");
    assert.ok(!Number.isNaN(Date.parse(pub)), `${link} pubDate 解析不了：${pub}`);
  }
});
