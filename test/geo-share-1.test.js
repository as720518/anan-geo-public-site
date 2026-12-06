// geo-share-1：後台「分享我的網頁」卡片 — 分享連結產生規則與公開站頁面清單驗證
// 跑法：node --test test/geo-share-1.test.js
// 驗證三件事：
//   1) 老闆（admin）身分產生的連結不含 ref=（沒有推薦人＝阿男直客）
//   2) 合夥人（partner）身分且帶推薦碼 → 網址自動加 ?ref=<碼>（格式不符／缺碼則不帶）
//   3) 頁面清單每項都真的存在於 sitemap.xml（4～6 頁）
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import {
  PUBLIC_SHARE_PAGES,
  buildShareUrl,
  buildLineShareUrl,
  normalizeRefCode,
  SHARE_ORIGIN,
} from "../admin/share-links.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");

function sitemapPaths() {
  const xml = read("sitemap.xml");
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  return locs.map((l) => {
    const p = new URL(l).pathname;
    return p === "/" ? "/" : p.replace(/\/+$/, "/");
  });
}

test("老闆身分產生的連結不含 ref=（原網址直出）", () => {
  for (const page of PUBLIC_SHARE_PAGES) {
    const url = buildShareUrl(page.path, { role: "admin", refCode: "AN8K3M2P" });
    assert.equal(url.includes("ref="), false, `老闆分享 ${page.path} 不該帶 ref`);
    assert.equal(url, `${SHARE_ORIGIN}${page.path}`, `老闆分享 ${page.path} 應為原網址`);
  }
});

test("合夥人身分且有推薦碼 → 自動加 ?ref=<碼>；缺碼或格式不符則不帶", () => {
  // 有推薦碼：自動大寫並帶 ?ref=
  assert.equal(
    buildShareUrl("/", { role: "partner", refCode: "an8k3m2p" }),
    "https://anangeo.com/?ref=AN8K3M2P"
  );
  assert.equal(
    buildShareUrl("/faq/", { role: "partner", refCode: "AB_12-34" }),
    "https://anangeo.com/faq/?ref=AB_12-34"
  );
  // 缺推薦碼：原網址，不帶 ref
  assert.equal(buildShareUrl("/", { role: "partner", refCode: "" }), "https://anangeo.com/");
  assert.equal(buildShareUrl("/enterprise/", { role: "partner" }), "https://anangeo.com/enterprise/");
  // 格式不合（太短／含非法字元）：不帶 ref
  assert.equal(buildShareUrl("/", { role: "partner", refCode: "AB" }), "https://anangeo.com/");
  assert.equal(buildShareUrl("/", { role: "partner", refCode: "<script>" }), "https://anangeo.com/");
  // 非合夥人角色一律不帶
  assert.equal(buildShareUrl("/", { role: "admin", refCode: "AN8K3M2P" }), "https://anangeo.com/");
});

test("頁面清單每項都在 sitemap.xml 裡（4～6 頁）", () => {
  assert.ok(
    PUBLIC_SHARE_PAGES.length >= 4 && PUBLIC_SHARE_PAGES.length <= 6,
    `公開站分享清單應為 4～6 頁，實際 ${PUBLIC_SHARE_PAGES.length}`
  );
  const inSitemap = sitemapPaths();
  for (const page of PUBLIC_SHARE_PAGES) {
    assert.ok(inSitemap.includes(page.path), `${page.path} 應存在於 sitemap.xml`);
  }
  // 每個頁面都有名稱與一句用途
  for (const page of PUBLIC_SHARE_PAGES) {
    assert.ok(typeof page.name === "string" && page.name.trim(), `${page.path} 缺頁名`);
    assert.ok(typeof page.desc === "string" && page.desc.trim(), `${page.path} 缺用途說明`);
  }
});

test("LINE 分享網址格式正確（lineit share url 參數）", () => {
  const url = buildShareUrl("/faq/", { role: "admin" });
  const line = buildLineShareUrl(url);
  assert.ok(line.startsWith("https://social-plugins.line.me/lineit/share?url="), "LINE 分享網址前綴");
  const encoded = new URL(line).searchParams.get("url");
  assert.equal(encoded, url, "LINE share url 參數要對應分享網址");
  // 合夥人帶 ref 的網址也要正確編碼進 LINE 分享網址
  const withRef = buildShareUrl("/", { role: "partner", refCode: "AN8K3M2P" });
  const lineRef = buildLineShareUrl(withRef);
  assert.equal(new URL(lineRef).searchParams.get("url"), withRef);
});

test("推薦碼正規化：去空白、大寫、只收合法格式", () => {
  assert.equal(normalizeRefCode("  an8k3m2p  "), "AN8K3M2P");
  assert.equal(normalizeRefCode(""), "");
  assert.equal(normalizeRefCode("bad"), "");
  assert.equal(normalizeRefCode("A1"), "");
});
