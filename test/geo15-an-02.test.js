// geo15-an-02：https://www.anangeo.com/... 一律 301 到 https://anangeo.com/...（apex）
// 跑法：node --test --test-timeout=120000 test/geo15-an-02.test.js
// 驗收：curl -I https://www.anangeo.com/ 回 301。
//
// 為什麼要一起檢查 wrangler.jsonc：
// Cloudflare Workers 靜態資產預設「資產優先」。沒有列進 assets.run_worker_first 的路徑
// （例如 /faq/、/guides/...、/styles.css）根本不會進到 worker.js，於是 www 會直接回 200。
// 只有讓 Worker 先處理所有請求（run_worker_first 含 "/*"），www → apex 才真的「一律」成立。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import geoWorker from "../worker.js";

const GEO_ROOT = new URL("../", import.meta.url);
const WRANGLER_TEXT = readFileSync(new URL("wrangler.jsonc", GEO_ROOT), "utf8");
const SITEMAP_TEXT = readFileSync(new URL("sitemap.xml", GEO_ROOT), "utf8");

function parseJsonc(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return JSON.parse(out);
}

const WRANGLER = parseJsonc(WRANGLER_TEXT);

function patternMatches(pattern, pathname) {
  if (pattern === "/*") return true;
  if (pattern.endsWith("/*")) {
    const base = pattern.slice(0, -2);
    return pathname === base || pathname.startsWith(`${base}/`);
  }
  return pathname === pattern;
}

function pathReachesWorker(pathname) {
  const rules = WRANGLER?.assets?.run_worker_first;
  if (rules === true) return true;
  if (!Array.isArray(rules)) return false;
  return rules.some((pattern) => patternMatches(pattern, pathname));
}

function sitemapPaths() {
  return [...SITEMAP_TEXT.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
}

function makeEnv() {
  return {
    ASSETS: {
      async fetch(input) {
        const url = new URL(typeof input === "string" ? input : input.url);
        return new Response(`<html><body>${url.pathname}</body></html>`, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    },
  };
}

async function call(rawUrl, method = "GET") {
  const waits = [];
  const resp = await geoWorker.fetch(
    new Request(rawUrl, { method, headers: { accept: "text/html" } }),
    makeEnv(),
    { waitUntil: (p) => waits.push(p) }
  );
  await Promise.all(waits);
  return resp;
}

test("驗收：https://www.anangeo.com/ 回 301 到 https://anangeo.com/", async () => {
  const resp = await call("https://www.anangeo.com/");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/");
});

test("curl -I（HEAD）https://www.anangeo.com/ 也回 301", async () => {
  const resp = await call("https://www.anangeo.com/", "HEAD");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/");
});

test("www 的內頁與查詢字串一併轉到 apex：/faq/?ref=ABC", async () => {
  const resp = await call("https://www.anangeo.com/faq/?ref=ABC");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/faq/?ref=ABC");
});

test("www 的指南頁也轉到 apex", async () => {
  const resp = await call("https://www.anangeo.com/guides/why-ai-misses-your-site/");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/guides/why-ai-misses-your-site/");
});

test("www 的靜態資產也轉到 apex（/styles.css）", async () => {
  const resp = await call("https://www.anangeo.com/styles.css");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/styles.css");
});

test("http://www 一層直接收斂到 https apex", async () => {
  const resp = await call("http://www.anangeo.com/guide");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/guide");
});

test("apex 正常頁不被轉址：https://anangeo.com/faq/ 回 200", async () => {
  const resp = await call("https://anangeo.com/faq/");
  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get("location"), null);
});

test("www：sitemap 每一頁實際呼叫 Worker 都回 301 到 apex", async () => {
  for (const pathname of sitemapPaths()) {
    const resp = await call(`https://www.anangeo.com${pathname}`);
    assert.equal(resp.status, 301, pathname);
    assert.equal(resp.headers.get("location"), `https://anangeo.com${pathname}`, pathname);
  }
});

test("wrangler：sitemap 的每一頁在 www 都會先進 Worker（才可能 301）", () => {
  const missed = sitemapPaths().filter((pathname) => !pathReachesWorker(pathname));
  assert.deepEqual(missed, [], `這些 sitemap 路徑在 www 會被資產直接回 200：${missed.join(", ")}`);
});

test("wrangler：常見靜態資產在 www 也會先進 Worker", () => {
  const assets = ["/styles.css", "/robots.txt", "/favicon.svg", "/favicon.ico", "/og-cover.png"];
  const missed = assets.filter((pathname) => !pathReachesWorker(pathname));
  assert.deepEqual(missed, [], `這些資產在 www 會被直接回 200：${missed.join(", ")}`);
});

test("wrangler：既有 run_worker_first 規則仍在（不刪舊清單）", () => {
  for (const needle of ['"/articles"', '"/articles/*"', '"/sitemap.xml"', '"/llms.txt"']) {
    assert.ok(WRANGLER_TEXT.includes(needle) || WRANGLER_TEXT.includes('"run_worker_first": ["/*"]'), `run_worker_first 要保留 ${needle}（或 "/*" 全包，總經理 1204）`);
  }
});
