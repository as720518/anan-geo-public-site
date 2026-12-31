import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import worker from "../worker.js";
import { articlePath, loadArticles, resetArticlesCache } from "../functions/lib/geo-articles.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const origin = "https://anangeo.com";
const legal = "張簡俊男";
const disclosure = new Set(["privacy/index.html", "terms/index.html", "data-deletion/index.html"]);
const leaks = (text) => text.includes(legal) || text.toUpperCase().includes(encodeURIComponent(legal))
  || /阿男\s*[（(]阿男[）)]|阿男音樂｜阿男/.test(text);

test("公開資產僅三頁的營運者揭露可有本名", (t) => {
  // 依本專案 .assetsignore 的目錄及檔名規則走訪，包含 .well-known。
  const rules = read(".assetsignore").split(/\r?\n/).filter((s) => s && !s.startsWith("#"));
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (rules.some((rule) => rule.endsWith("/") ? entry.isDirectory() && path === rule.slice(0, -1)
        : matchesGlob(entry.name, rule))) continue;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  walk("");
  const bad = [];
  for (const path of files) {
    let text = read(path);
    if (disclosure.has(path)) {
      const field = `"name": "${legal}（阿男）"`;
      assert.ok(text.includes(field), path);
      text = text.replace(field, "");
    }
    if (leaks(text)) bad.push(path);
  }
  for (const path of [...disclosure, ".well-known/ai.txt", "data/case-cccnan.json", "about/index.html", "faq/index.html"]) {
    assert.ok(files.includes(path), path);
  }
  t.diagnostic(`掃描 ${files.length} 檔，違規 ${bad.length} 檔`);
  assert.deepEqual(bad, []);
  assert.ok(read("about/index.html").includes("<title>關於阿男｜阿男 GEO 實戰工坊創辦人</title>"));
  assert.equal(JSON.parse(read("data/case-cccnan.json")).brand.name, "阿男音樂");
});

const ASSETS = {
  fetch(request) {
    const path = new URL(request.url).pathname.replace(/\/$/, "/index.html");
    return new Response(read(path), { headers: { "content-type": "text/html" } });
  },
};

for (const source of ["relay", "D1"]) {
  test(`${source} 文章、作者、轉址、首頁、分類與索引均用公開名，存檔保留原文`, async (t) => {
    resetArticlesCache();
    t.after(resetArticlesCache);
    const raw = {
      id: "prm_1234abcd", title: `阿男（${legal}）的官網`, summary: `${legal}（阿男）經營阿男音樂｜${legal}。`,
      price_summary: `${legal}整理`, published_at: "2026-01-01T00:00:00Z",
      image_url: `https://example.org/${legal}.jpg`, threads_permalink: `https://example.org/${encodeURIComponent(legal)}`,
    };
    const saved = [];
    const env = {
      ASSETS, INDEXNOW_AUTO: "false",
      DB: {
        prepare: () => ({
          run() {}, all: () => ({ results: source === "D1" ? [raw] : [] }),
          bind: (...args) => args,
        }),
        batch: (rows) => saved.push(...rows),
      },
    };
    t.mock.method(globalThis, "fetch", async () => source === "relay"
      ? Response.json({ promotions: [raw] }) : new Response(null, { status: 503 }));
    const [article] = await loadArticles(env);
    assert.ok(article);
    assert.deepEqual(saved.map((row) => row.slice(1, 4)), source === "relay" ? [[raw.title, raw.summary, raw.price_summary]] : []);
    const get = (path) => worker.fetch(new Request(origin + path), env, {});
    const page = articlePath(article);
    const paths = [page, "/articles/", "/articles/category/website/", "/", "/all/", "/rss.xml",
      "/sitemap.xml", "/llms.txt", "/llms-full.txt"];
    const bad = [];
    for (const path of paths) {
      const response = await get(path);
      assert.equal(response.status, 200);
      const body = await response.text();
      if (leaks(body)) bad.push(path === page ? "單篇" : path);
      if (path === page && !leaks(body)) {
        assert.ok(body.includes('class="article-author-name">阿男</p>'));
        assert.ok(body.includes("阿男經營阿男音樂。"));
      }
    }
    const old = await get(`/articles/${encodeURIComponent(legal)}-1234abcd/?ref=test`);
    assert.equal(old.status, 301);
    assert.equal(old.headers.get("location"), origin + page + "?ref=test");
    if (leaks(old.headers.get("location"))) bad.push("轉址");
    assert.deepEqual(bad, []);
    assert.equal(article.title, "阿男的官網");
    assert.equal(article.priceSummary, "阿男整理");
  });
}

test("小幫手公開 API 不轉出舊署名", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ answer: `創辦人是${legal}（阿男）。` }));
  const res = await worker.fetch(new Request(origin + "/api/help/ask", {
    method: "POST", body: JSON.stringify({ message: "創辦人是誰？" }),
  }), {}, {});
  assert.equal(res.status, 200);
  assert.equal((await res.json()).answer, "創辦人是阿男。");
});

test("健檢 API 回傳的網頁標題採公開名", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(`<title>關於阿男（${legal}）</title>`, {
    headers: { "content-type": "text/html" },
  }));
  const res = await worker.fetch(new Request(origin + "/api/check?url=https://example.org/"), {}, {});
  const report = await res.json();
  assert.equal(report.ok, true);
  assert.equal(report.checks.homepage.title, "關於阿男");
  assert.ok(!leaks(JSON.stringify(report)));
});
