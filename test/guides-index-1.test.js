import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const origin = "https://anangeo.com";
const url = origin + "/guides/";
const text = s => s.replace(/<[^>]+>/g, "").trim();
const description = html => html.match(/<meta name="description" content="([^"]+)"/)[1];
const title = html => text(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)[1]);

test("實用文章逐一對照指南子目錄、篇名、介紹、回程與目錄順序", t => {
  const folders = readdirSync(new URL("guides/", root), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name);
  // 只有既有的會員贈品頁不公開。新增資料夾即使漏寫 meta 也不能默默略過。
  const vip = "store-owner-vip";
  assert.match(read("guides/" + vip + "/index.html"), /name="robots" content="noindex, nofollow"/);
  const paths = folders.filter(name => name !== vip).map(name => "/guides/" + name + "/");
  const html = read("guides/index.html");
  const links = [...html.matchAll(/<a\b[^>]*href="(\/guides\/[^"/]+\/)"[^>]*>/g)].map(m => m[1]);
  assert.deepEqual([...links].sort(), paths.sort(), "漏列、重複或多列指南");
  const entries = [...html.matchAll(/<h3><a href="([^"]+)">([^<]+)<\/a><\/h3>\s*<p>([^<]+)<\/p>/g)];
  assert.deepEqual(entries.map(m => m[1]), links);
  const items = entries.map(([, path, name, intro], i) => {
    const article = read(path.slice(1) + "index.html");
    assert.equal(name, title(article), path);
    assert.equal(intro, description(article), path);
    assert.equal(article.split('href="/guides/"').length - 1, 1, path);
    return { "@type": "ListItem", position: i + 1, url: origin + path, name, description: intro };
  });
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const page = graph.find(n => n["@type"] === "CollectionPage");
  const list = graph.find(n => n["@type"] === "ItemList");
  const crumbs = graph.find(n => n["@type"] === "BreadcrumbList");
  assert.equal(page.url, url);
  assert.equal(page.name, title(html));
  assert.equal(page.description, description(html));
  assert.ok(html.includes('<p class="subpage-lead">' + page.description + '</p>'));
  assert.equal(page.mainEntity["@id"], list["@id"]);
  assert.equal(page.breadcrumb["@id"], crumbs["@id"]);
  assert.equal(list.numberOfItems, paths.length);
  assert.deepEqual(list.itemListElement, items);
  assert.deepEqual(crumbs.itemListElement.map(i => [i.position, i.name, i.item]),
    [[1, "首頁", origin + "/"], [2, title(html), url]]);
  t.diagnostic(paths.length + " 篇逐字相符，無重複，均可回目錄，ItemList 順序一致");
});

test("首頁、完整站、sitemap 指向實用文章，保留原動態文章入口", () => {
  for (const file of ["index.html", "all/index.html"]) {
    const html = read(file);
    assert.ok(html.includes('href="/guides/"'), file);
    assert.ok(html.includes('href="/articles/"'), file);
  }
  assert.equal(read("sitemap.xml").split("<loc>" + url + "</loc>").length - 1, 1);
  const html = read("guides/index.html");
  assert.ok(html.includes('<link rel="canonical" href="' + url + '">'));
  assert.ok(html.includes('<meta property="og:url" content="' + url + '">'));
  assert.match(html, /<meta property="og:image" content="https:\/\/anangeo\.com\//);
  const groups = html.match(/<h2\b/g).length;
  assert.ok(groups >= 3 && groups <= 5);
});
