// geo15-an-01：http:// 一律 301 到 https://anangeo.com（一層到位；不影響本機開發與既有 www 轉址）
// 跑法：node --test --test-timeout=120000 test/geo15-an-01.test.js
// 驗收：curl -I http://anangeo.com/ 回 301；最終 200。
import assert from "node:assert/strict";
import test from "node:test";

import geoWorker from "../worker.js";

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

test("http://anangeo.com/ 回 301 到 https://anangeo.com/", async () => {
  const resp = await call("http://anangeo.com/");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/");
});

test("curl -I（HEAD）http://anangeo.com/ 也回 301", async () => {
  const resp = await call("http://anangeo.com/", "HEAD");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/");
});

test("http://anangeo.com/faq/?ref=ABC 保留路徑與查詢字串轉到 https", async () => {
  const resp = await call("http://anangeo.com/faq/?ref=ABC");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/faq/?ref=ABC");
});

test("http://www.anangeo.com/guide 一層直接收斂到 https apex", async () => {
  const resp = await call("http://www.anangeo.com/guide");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/guide");
});

test("既有行為不動：https://www.anangeo.com/faq/ 仍 301 到 apex", async () => {
  const resp = await call("https://www.anangeo.com/faq/");
  assert.equal(resp.status, 301);
  assert.equal(resp.headers.get("location"), "https://anangeo.com/faq/");
});

test("https://anangeo.com/ 正常 200，不被轉址", async () => {
  const resp = await call("https://anangeo.com/robots.txt");
  assert.equal(resp.status, 200);
});

test("本機開發 http://localhost 不轉址（避免測試與 wrangler dev 被踢到 https）", async () => {
  const resp = await call("http://localhost:8787/robots.txt");
  assert.equal(resp.status, 200);
});
