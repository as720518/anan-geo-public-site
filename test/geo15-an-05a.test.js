// geo15-an-05a：anangeo.com 建 /about/ 頁骨架與導覽
// 跑法：node --test --test-timeout=120000 test/geo15-an-05a.test.js
// 驗收：頁面 200；選單可達；canonical 正確。
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import geoWorker from "../worker.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");

// ---- 用 repo 內的靜態檔模擬 Cloudflare ASSETS：目錄結尾補 index.html ----
function makeAssetEnv() {
  return {
    ASSETS: {
      async fetch(input) {
        const req = typeof input === "string" ? new Request(input) : input;
        const url = new URL(req.url);
        let pathname = decodeURIComponent(url.pathname);
        if (pathname.endsWith("/")) pathname += "index.html";
        const file = resolve(GEO_ROOT, `.${pathname}`);
        if (!file.startsWith(GEO_ROOT)) {
          return new Response("forbidden", { status: 403 });
        }
        if (!existsSync(file) || !statSync(file).isFile()) {
          return new Response("not found", { status: 404 });
        }
        const type = file.endsWith(".html")
          ? "text/html; charset=utf-8"
          : file.endsWith(".css")
            ? "text/css; charset=utf-8"
            : "text/plain; charset=utf-8";
        return new Response(readFileSync(file), { status: 200, headers: { "content-type": type } });
      },
    },
  };
}

async function call(rawUrl, method = "GET") {
  const waits = [];
  const resp = await geoWorker.fetch(
    new Request(rawUrl, { method, headers: { accept: "text/html" } }),
    makeAssetEnv(),
    { waitUntil: (p) => waits.push(p) }
  );
  await Promise.all(waits);
  return resp;
}

function allHtml(dir = GEO_ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if ([".git", ".wrangler", "node_modules", "test"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) allHtml(p, out);
    else if (name.endsWith(".html")) out.push(relative(GEO_ROOT, p));
  }
  return out.sort();
}

const navOf = (html) => /<nav class="site-nav"[\s\S]*?<\/nav>/.exec(html)?.[0] || "";
const visibleText = (html) =>
  html
    .replace(/<footer class="site-footer">[\s\S]*?<\/footer>/g, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/[^\s"'<>)\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test("驗收 1：/about/ 頁面 200，且回傳 about 頁 HTML", async () => {
  const resp = await call("https://anangeo.com/about/");
  assert.equal(resp.status, 200);
  const html = await resp.text();
  assert.match(html, /<h1[^>]*>關於阿男/);
});

test("驗收 2：全站有選單的頁面都能連到 /about/（選單可達）", () => {
  const pages = allHtml().filter((p) => !p.includes(".bak") && navOf(read(p)));
  assert.ok(pages.length >= 13, `應掃到至少 13 個有選單的頁面，實際 ${pages.length}`);
  for (const p of pages) {
    assert.ok(
      navOf(read(p)).includes('href="/about/"'),
      `${p} 的主要導覽要有 /about/ 連結`
    );
  }
  // 首頁沒有 header 選單，至少要有可點的 /about/ 入口
  assert.ok(read("index.html").includes('href="/about/"'), "首頁要有 /about/ 入口");
  // 動態文章頁樣板也要有
  assert.ok(read("functions/lib/geo-articles.js").includes('href="/about/"'), "文章頁樣板要有 /about/ 連結");
});

test("驗收 3：/about/ canonical 正確，且只有一個 h1", () => {
  const html = read("about/index.html");
  const canon = /<link rel="canonical" href="([^"]+)">/.exec(html);
  assert.ok(canon, "要有 canonical");
  assert.equal(canon[1], "https://anangeo.com/about/");
  assert.equal((html.match(/<h1\b/g) || []).length, 1, "只能有一個 h1");
});

test("sitemap 收錄 /about/，lastmod 為本單日期", () => {
  const xml = read("sitemap.xml");
  assert.match(
    xml,
    /<loc>https:\/\/anangeo\.com\/about\/<\/loc>\s*<lastmod>2026-12-03<\/lastmod>/,
    "sitemap 要有 /about/ 與 2026-12-03"
  );
});

test("about 頁 JSON-LD 可解析，WebPage 與麵包屑都指向 /about/", () => {
  const html = read("about/index.html");
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, "要有 JSON-LD");
  const nodes = scripts
    .map((m) => JSON.parse(m[1]))
    .flatMap((p) => (p["@graph"] ? p["@graph"] : [p]));
  const webpage = nodes.find((n) => n["@type"] === "WebPage");
  assert.ok(webpage, "要有 WebPage");
  assert.equal(webpage.url, "https://anangeo.com/about/");
  const crumb = nodes.find((n) => n["@type"] === "BreadcrumbList");
  assert.ok(crumb, "要有 BreadcrumbList");
  const last = crumb.itemListElement.at(-1);
  assert.equal(last.item, "https://anangeo.com/about/");
});

test("about 頁對外文字守則：主詞用阿男，不用我們／AI／人工智慧／優惠／折扣／限時", () => {
  const text = visibleText(read("about/index.html"));
  for (const w of ["我們", "人工智慧", "優惠", "折扣", "限時"]) {
    assert.equal(text.includes(w), false, `about 頁不應出現「${w}」`);
  }
  assert.equal(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/i.test(text), false, "about 頁不應出現 AI");
  assert.match(text, /阿男/);
});
