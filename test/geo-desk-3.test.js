// geo-desk-3（gd-03）：讀發布台帳產「寫了什麼」。
// 驗收：跨平台各一列／壞連結不列／唯讀測試。
// 跑法：node --test --test-timeout=120000 test/geo-desk-3.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildPublishedCell } from "../functions/lib/desk-published.js";
import { validateDesk } from "../functions/lib/desk-contract.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const clone = (v) => JSON.parse(JSON.stringify(v));

const TENANT = "showdou-spa";

function baseItem(overrides = {}) {
  return {
    id: "pdv_test",
    entity_id: TENANT,
    tenant_slug: TENANT,
    channel: "",
    content_id: "content-1",
    platform: "website",
    title: "測試標題",
    url: "https://anangeo.com/showdou-spa/post-1",
    published_at: "2026-12-01",
    status: "published",
    source_type: "品牌自己說",
    url_http_status: null,
    ...overrides,
  };
}

function ledgerOf(items, extra = {}) {
  return {
    schema_version: 1,
    exported_at: "2026-12-04T00:00:00.000Z",
    count: items.length,
    items,
    ...extra,
  };
}

function cleanLedger() {
  return ledgerOf([
    baseItem({
      id: "pdv_web_1",
      platform: "website",
      title: "服務與價格說明頁",
      url: "https://anangeo.com/showdou-spa/price",
      published_at: "2026-12-01",
    }),
    baseItem({
      id: "pdv_web_2",
      platform: "website",
      title: "十二月服務時段",
      url: "https://anangeo.com/showdou-spa/hours",
      published_at: "2026-12-03",
    }),
    baseItem({
      id: "pdv_threads_1",
      platform: "threads",
      title: "楠梓臉部保養怎麼選（一）",
      url: "https://www.threads.net/@showdou/post/1",
      published_at: "2026-12-02",
    }),
    baseItem({
      id: "pdv_gbp_1",
      platform: "gbp",
      title: "十二月駐點整復時間",
      url: "https://maps.google.com/?cid=123",
      published_at: "2026-12-02",
    }),
  ]);
}

test("P1 跨平台各一列：同平台多篇合成一列，不同平台各一列", () => {
  const { cell, counts } = buildPublishedCell({ ledger: cleanLedger(), tenantSlug: TENANT });

  assert.equal(cell.label, "寫了什麼");
  assert.deepEqual(
    cell.items.map((it) => it.platform),
    ["website", "threads", "gbp"],
    "官網／Threads／商家動態 各一列，順序固定",
  );
  assert.deepEqual(
    cell.items.map((it) => it.channel),
    ["官網", "Threads", "商家動態"],
  );

  const website = cell.items[0];
  assert.equal(website.count, 2, "官網兩篇要合併成一列並記篇數");
  assert.equal(website.title, "十二月服務時段", "合併列取最新一篇標題");
  assert.equal(website.published_at, "2026-12-03", "合併列取最新發布日");
  assert.equal(website.url, "https://anangeo.com/showdou-spa/hours");

  assert.deepEqual(counts, { website: 2, threads: 1, gbp: 1 });
});

test("P2 壞連結不列：沒網址、非 http(s)、HTTP 錯誤都不進畫面", () => {
  const ledger = ledgerOf([
    baseItem({ id: "ok", url: "https://anangeo.com/showdou-spa/ok" }),
    baseItem({ id: "empty", platform: "threads", url: "" }),
    baseItem({ id: "relative", platform: "threads", url: "/showdou-spa/no-host" }),
    baseItem({ id: "ftp", platform: "gbp", url: "ftp://example.com/file" }),
    baseItem({ id: "gone", platform: "gbp", url: "https://example.com/gone", url_http_status: 404 }),
    baseItem({ id: "down", platform: "facebook", url: "https://example.com/down", url_http_status: 503 }),
  ]);

  const { cell, skipped } = buildPublishedCell({ ledger, tenantSlug: TENANT });
  assert.equal(cell.items.length, 1, "只有一個好連結");
  assert.equal(cell.items[0].url, "https://anangeo.com/showdou-spa/ok");
  assert.ok(cell.items.every((it) => /^https?:\/\//i.test(it.url)));

  const reasons = skipped.map((s) => `${s.id}:${s.reason}`).sort();
  assert.deepEqual(reasons, [
    "down:http_error",
    "empty:no_url",
    "ftp:bad_url",
    "gone:http_error",
    "relative:bad_url",
  ]);
});

test("P3 唯讀：不修改輸入、不寫檔、不連網、不碰資料庫", () => {
  const ledger = cleanLedger();
  const snapshot = JSON.stringify(ledger);

  // 深凍結後仍能產出；若模組試圖改輸入會直接丟錯。
  const deepFreeze = (obj) => {
    for (const v of Object.values(obj)) {
      if (v && typeof v === "object") deepFreeze(v);
    }
    return Object.freeze(obj);
  };
  const frozen = deepFreeze(clone(ledger));
  const out = buildPublishedCell({ ledger: frozen, tenantSlug: TENANT });
  assert.equal(out.cell.items.length, 3);

  const source = readText("functions/lib/desk-published.js");
  for (const banned of ["node:fs", "writeFile", "node:sqlite", "child_process", "fetch("]) {
    assert.ok(!source.includes(banned), `台帳讀取模組不可用「${banned}」，要保持唯讀且可在 Workers 執行`);
  }

  buildPublishedCell({ ledger, tenantSlug: TENANT });
  assert.equal(JSON.stringify(ledger), snapshot, "呼叫後台帳內容不可被改寫");
});

test("P4 只列自家店：其他 tenant 的台帳不混入", () => {
  const ledger = ledgerOf([
    baseItem({ id: "mine" }),
    baseItem({ id: "other", tenant_slug: "other-spa", url: "https://anangeo.com/other-spa/post" }),
  ]);
  const { cell, skipped } = buildPublishedCell({ ledger, tenantSlug: TENANT });
  assert.deepEqual(cell.items.map((it) => it.title), ["測試標題"]);
  assert.ok(skipped.some((s) => s.id === "other" && s.reason === "other_tenant"));
});

test("P5 只列已發布：草稿、待貼、已刪除不列，已發布與更正回覆可列", () => {
  const ledger = ledgerOf([
    baseItem({ id: "pub", status: "published" }),
    baseItem({ id: "fix", platform: "threads", status: "replied_correction", url: "https://www.threads.net/@showdou/post/2" }),
    baseItem({ id: "draft", platform: "facebook", status: "draft", url: "https://www.facebook.com/showdou/p/3" }),
    baseItem({ id: "pending", platform: "gbp", status: "copied_pending", url: "https://maps.google.com/?cid=9" }),
    baseItem({ id: "removed", platform: "x", status: "removed", url: "https://x.com/showdou/4" }),
  ]);
  const { cell, skipped } = buildPublishedCell({ ledger, tenantSlug: TENANT });
  assert.deepEqual(cell.items.map((it) => it.platform), ["website", "threads"]);
  assert.ok(skipped.some((s) => s.id === "draft" && s.reason === "status:draft"));
  assert.ok(skipped.some((s) => s.id === "pending" && s.reason === "status:copied_pending"));
  assert.ok(skipped.some((s) => s.id === "removed" && s.reason === "status:removed"));
});

test("P6 連結取用順序與平台別名：url→canonical_url→permalink，ig／fb／google_business 正規化", () => {
  const ledger = ledgerOf([
    baseItem({ id: "canon", platform: "website", url: "", canonical_url: "https://anangeo.com/showdou-spa/canon" }),
    baseItem({ id: "perma", platform: "ig", url: "", permalink: "https://www.instagram.com/p/abc" }),
    baseItem({ id: "fb", platform: "fb", url: "https://www.facebook.com/showdou/p/1" }),
    baseItem({ id: "gbp", platform: "google_business", url: "https://maps.google.com/?cid=5" }),
  ]);
  const { cell } = buildPublishedCell({ ledger, tenantSlug: TENANT });
  assert.deepEqual(cell.items.map((it) => it.platform), ["website", "facebook", "instagram", "gbp"]);
  assert.equal(cell.items[0].url, "https://anangeo.com/showdou-spa/canon");
  assert.equal(cell.items[2].url, "https://www.instagram.com/p/abc");
});

test("P7 產出的「寫了什麼」可過 desk 契約（整份五格仍全綠）", () => {
  const desk = clone(readJson("desk/_example/desk.json"));
  const built = buildPublishedCell({ ledger: cleanLedger(), tenantSlug: TENANT });
  desk.cells.published = built.cell;

  const result = validateDesk(desk);
  assert.equal(result.ok, true, JSON.stringify(result.cells, null, 2));
  assert.equal(result.cells.find((c) => c.key === "published").status, "green");
});

test("P8 台帳全空時不假造：items 空、附註原因、契約會標紅", () => {
  const { cell } = buildPublishedCell({ ledger: ledgerOf([]), tenantSlug: TENANT });
  assert.deepEqual(cell.items, []);
  assert.match(cell.note, /沒有可列/);

  const desk = clone(readJson("desk/_example/desk.json"));
  desk.cells.published = cell;
  const result = validateDesk(desk);
  assert.equal(result.cells.find((c) => c.key === "published").status, "red", "沒有已發布內容不可標綠");
});

test("P9 契約文件寫明台帳對應規則", () => {
  const doc = readText("desk/README.md");
  assert.match(doc, /buildPublishedCell/);
  assert.match(doc, /已發布/);
  assert.match(doc, /壞連結/);
  assert.match(doc, /唯讀|不改台帳/);
});

test("P10 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const words = ["AI", "人工智慧", "優惠", "折扣", "限時"];
  for (const p of [
    "functions/lib/desk-published.js",
    "desk/README.md",
    "desk/desk.schema.json",
    "desk/_example/desk.json",
  ]) {
    const text = readText(p);
    for (const word of words) {
      assert.ok(!text.includes(word), `${p} 命中禁字「${word}」`);
    }
  }
});
