// geo-desk-5（gd-05）：工作台簽章連結＋小秘書「工作台」回覆。
// 驗收：過期竄改 403／只回自家店／測試過。
// 跑法：node --test --test-timeout=120000 test/geo-desk-5.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DESK_LINK_TTL_DAYS,
  buildSecretaryDeskReply,
  createDeskLink,
  createDeskToken,
  verifyDeskToken,
} from "../functions/lib/desk-link.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const SECRET = "desk-test-secret-0123456789abcdef";
const NOW = 1799000000; // 固定時間，測試不隨機器時鐘漂移

const { handleDeskRequest } = await import(
  new URL("../functions/desk/[[path]].js", import.meta.url).href
);

function makeAssets(pages = {}) {
  const calls = [];
  const assets = {
    calls,
    async fetch(input) {
      const url = new URL(typeof input === "string" ? input : input.url);
      calls.push(url.pathname);
      const html = pages[url.pathname];
      if (html == null) return new Response("not found", { status: 404 });
      return new Response(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  };
  return assets;
}

function callHandler({ token, path, nowSec = NOW, pages, secret = SECRET }) {
  const assets = makeAssets(
    pages ?? {
      "/desk/showdou-spa/index.html": "<html>夏朵工作台</html>",
      "/desk/glynis-spa/index.html": "<html>另一家店</html>",
    }
  );
  const url = new URL(`https://anangeo.com/desk/${path}`);
  if (token) url.searchParams.set("t", token);
  return handleDeskRequest({
    request: new Request(url),
    env: { DESK_LINK_SECRET: secret, ASSETS: assets },
    params: { path: path.split("/").filter(Boolean) },
    nowSec,
  }).then((res) => ({ res, assets }));
}

test("G1 簽章可用、30 天內有效，超過就過期", async () => {
  assert.equal(DESK_LINK_TTL_DAYS, 30);
  const token = await createDeskToken({ tenant: "showdou-spa", secret: SECRET, nowSec: NOW });
  assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

  const fresh = await verifyDeskToken(token, { secret: SECRET, nowSec: NOW + 29 * 86400 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.tenant, "showdou-spa");

  const late = await verifyDeskToken(token, { secret: SECRET, nowSec: NOW + 30 * 86400 + 1 });
  assert.equal(late.ok, false);
  assert.equal(late.reason, "expired");
});

test("G2 竄改簽章或內容一律 403，不把頁面送出", async () => {
  const token = await createDeskToken({ tenant: "showdou-spa", secret: SECRET, nowSec: NOW });
  const [payload, signature] = token.split(".");
  const flipped = `${payload}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
  const changedPayload = `${payload.slice(0, -1)}${payload.endsWith("A") ? "B" : "A"}.${signature}`;

  for (const bad of [flipped, changedPayload, `${token}x`, "not-a-token"]) {
    const verified = await verifyDeskToken(bad, { secret: SECRET, nowSec: NOW });
    assert.equal(verified.ok, false);
    const { res, assets } = await callHandler({ token: bad, path: "showdou-spa" });
    assert.equal(res.status, 403);
    assert.equal(assets.calls.length, 0);
    assert.ok(!(await res.text()).includes("夏朵"));
  }
});

test("G3 過期連結回 403，不是 200 也不是 500", async () => {
  const token = await createDeskToken({ tenant: "showdou-spa", secret: SECRET, nowSec: NOW });
  const { res, assets } = await callHandler({
    token,
    path: "showdou-spa",
    nowSec: NOW + 31 * 86400,
  });
  assert.equal(res.status, 403);
  assert.equal(assets.calls.length, 0);
});

test("G4 只回自家店：別家 token 打這家路徑 403，自家才 200", async () => {
  const own = await createDeskToken({ tenant: "showdou-spa", secret: SECRET, nowSec: NOW });
  const other = await createDeskToken({ tenant: "glynis-spa", secret: SECRET, nowSec: NOW });

  const crossed = await callHandler({ token: other, path: "showdou-spa" });
  assert.equal(crossed.res.status, 403);
  assert.equal(crossed.assets.calls.length, 0);

  for (const path of ["showdou-spa", "showdou-spa/", "showdou-spa/index.html"]) {
    const { res, assets } = await callHandler({ token: own, path });
    assert.equal(res.status, 200, path);
    assert.deepEqual(assets.calls, ["/desk/showdou-spa/index.html"]);
    assert.match(await res.text(), /夏朵工作台/);
  }

  const right = await callHandler({ token: own, path: "glynis-spa" });
  assert.equal(right.res.status, 403);
});

test("G5 只讀該店 index.html：標頭正確、缺頁 404、路徑怪異不進資產層", async () => {
  const token = await createDeskToken({ tenant: "showdou-spa", secret: SECRET, nowSec: NOW });
  const { res, assets } = await callHandler({ token, path: "showdou-spa" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.ok(res.headers.get("x-robots-tag").includes("noindex"));
  assert.deepEqual(assets.calls, ["/desk/showdou-spa/index.html"]);

  const missing = await callHandler({ token, path: "showdou-spa", pages: {} });
  assert.equal(missing.res.status, 404);

  const evil = await callHandler({ token, path: "../secret" });
  assert.equal(evil.res.status, 404);
  assert.equal(evil.assets.calls.length, 0);
});

test("G6 小秘書打「工作台」只回綁定店家的連結，不能點名別家", async () => {
  const own = await buildSecretaryDeskReply({
    text: "工作台",
    tenant: "showdou-spa",
    secret: SECRET,
    nowSec: NOW,
  });
  assert.equal(own.matched, true);
  assert.match(own.reply, /https:\/\/anangeo\.com\/desk\/showdou-spa\?t=/);
  assert.ok(!own.reply.includes("glynis-spa"));

  const other = await buildSecretaryDeskReply({
    text: "工作台",
    tenant: "glynis-spa",
    secret: SECRET,
    nowSec: NOW,
  });
  assert.match(other.reply, /\/desk\/glynis-spa\?t=/);
  assert.ok(!other.reply.includes("showdou-spa"));

  const askOther = await buildSecretaryDeskReply({
    text: "工作台 showdou-spa",
    tenant: "glynis-spa",
    secret: SECRET,
    nowSec: NOW,
  });
  assert.equal(askOther.matched, false);
  assert.equal(askOther.reply, null);

  const unbound = await buildSecretaryDeskReply({
    text: "工作台",
    tenant: "",
    secret: SECRET,
    nowSec: NOW,
  });
  assert.equal(unbound.matched, true);
  assert.doesNotMatch(unbound.reply, /https?:\/\//);
});

test("G7 沒設定密鑰或密鑰太短就拒絕，不產生可用連結", async () => {
  for (const secret of ["", "short", undefined]) {
    await assert.rejects(
      () => createDeskToken({ tenant: "showdou-spa", secret, nowSec: NOW }),
      /desk_secret/
    );
    const reply = await buildSecretaryDeskReply({
      text: "工作台",
      tenant: "showdou-spa",
      secret,
      nowSec: NOW,
    });
    assert.equal(reply.matched, true);
    assert.doesNotMatch(reply.reply, /https?:\/\//);
  }

  const token = await createDeskToken({ tenant: "showdou-spa", secret: SECRET, nowSec: NOW });
  const wrong = await callHandler({ token, path: "showdou-spa", secret: "another-secret-0123456789" });
  assert.equal(wrong.res.status, 403);
  assert.equal(wrong.assets.calls.length, 0);
});

test("G9 小秘書回覆的連結真的打得開自家頁", async () => {
  const reply = await buildSecretaryDeskReply({
    text: "工作台",
    tenant: "showdou-spa",
    secret: SECRET,
    nowSec: NOW,
  });
  const url = new URL(reply.url);
  assert.equal(url.pathname, "/desk/showdou-spa");
  const { res, assets } = await callHandler({
    token: url.searchParams.get("t"),
    path: url.pathname.replace(/^\/desk\//, ""),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(assets.calls, ["/desk/showdou-spa/index.html"]);
  assert.match(await res.text(), /夏朵工作台/);
});

test("G8 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const words = ["AI", "人工智慧", "優惠", "折扣", "限時"];
  const files = [
    "functions/lib/desk-link.js",
    "functions/desk/[[path]].js",
    "desk/README.md",
  ];
  for (const p of files) {
    const text = readText(p);
    for (const word of words) {
      assert.ok(!text.includes(word), `${p} 命中禁字「${word}」`);
    }
  }
});
