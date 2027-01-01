import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import worker from "../worker.js";
import { articleSlug, resetArticlesCache } from "../functions/lib/geo-articles.js";

const origin = "https://anangeo.com";
const notes = Array.from({ length: 11 }, (_, i) => ({
  id: "prm_" + String(i).padStart(8, "0") + "abc01234",
  title: "官網改版 " + i,
  summary: "先看首頁。",
  published_at: "2026-11-01T01:00:00Z",
}));
const single = "/articles/" + encodeURIComponent(articleSlug(notes[0])) + "/";
const main = html => html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
const link = /<a\b[^>]*href="\/guides\/"[^>]*>[^<]*實用文章[^<]*<\/a>/;

async function open(t, path, promotions, status = 200) {
  resetArticlesCache();
  t.after(resetArticlesCache);
  t.mock.method(globalThis, "fetch", async () => {
    if (!promotions) throw new Error("relay offline");
    return Response.json({ promotions });
  });
  const response = await worker.fetch(new Request(origin + path), {}, {});
  assert.equal(response.status, status);
  const html = await response.text();
  if (status === 200 && path !== single) {
    const heading = main(html).match(/<header class="articles-head">([\s\S]*?)<\/header>/)[1];
    assert.ok(link.test(heading), path + " 列表上方缺實用文章入口");
    assert.doesNotMatch(html.match(/<title>.*?<\/title>|<meta name="description"[^>]*>/g).join(""), /全部/);
    assert.doesNotMatch(heading, /全部/);
  }
  return main(html);
}

test("列表與第二頁在分類前可看實用文章", async t => {
  for (const path of ["/articles/", "/articles/page/2/"]) {
    const body = await open(t, path, notes);
    assert.ok(body.search(link) < body.indexOf('class="articles-filter"'));
    assert.match(body, /data-article-card/);
  }
});

test("分類、分類分頁和空分類都有實用文章入口", async t => {
  for (const part of ["website/", "website/page/2/", "case-study/"]) {
    const body = await open(t, "/articles/category/" + part, notes);
    assert.match(body, part === "case-study/" ? /articles-empty/ : /data-article-card/);
  }
});

test("單篇沒有延伸閱讀時，正文下方仍可看實用文章", async t => {
  const body = await open(t, single, notes.slice(0, 1));
  assert.ok(body.search(link) > body.indexOf("</article>"), "文末缺實用文章入口");
});

test("後端離線且無存檔時，列表、分類和找不到的單篇仍可看實用文章", async t => {
  for (const path of ["/articles/", "/articles/category/website/"]) {
    const body = await open(t, path, null);
    assert.match(body, /articles-empty/);
    assert.doesNotMatch(body, /data-article-card|這個分類還沒有文章/);
  }
  assert.ok(link.test(await open(t, single, null, 404)), "找不到單篇時缺入口");
});

test("實用文章主內容有回筆記列表的連結", () => {
  const html = readFileSync(new URL("../guides/index.html", import.meta.url), "utf8");
  assert.ok(/<a\b[^>]*href="\/articles\/"[^>]*>[^<]*筆記[^<]*<\/a>/.test(main(html)));
});

test("實用文章逐篇比對畫面與 JSON-LD 三層麵包屑", () => {
  const index = readFileSync(new URL("../guides/index.html", import.meta.url), "utf8");
  const paths = [...index.matchAll(/<h3><a href="(\/guides\/[^/]+\/)"/g)];
  assert.ok(paths.length > 0);
  for (const [, path] of paths) {
    const html = readFileSync(new URL(".." + path + "index.html", import.meta.url), "utf8");
    const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
    const items = graph.find(n => n["@type"] === "BreadcrumbList").itemListElement;
    const ol = html.match(/<ol class="breadcrumb"[^>]*>([\s\S]*?)<\/ol>/)[1];
    const links = [...ol.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, name]) => [name, origin + href]);
    assert.deepEqual(links, [["首頁", origin + "/"], ["實用文章", origin + "/guides/"]], path);
    const current = ol.match(/<li aria-current="page">([^<]+)<\/li>/)[1];
    assert.deepEqual(items, [...links, [current, origin + path]].map(([name, item], i) =>
      ({ "@type": "ListItem", position: i + 1, name, item })), path);
  }
});
