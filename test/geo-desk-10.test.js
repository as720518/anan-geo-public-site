// geo-desk-10（gd-10）：把諮詢來源統計接成工作台「詢問來源」這一格。
// 驗收：未接通 N/A／30 天去重／測試過。
// 跑法：node --test --test-timeout=120000 test/geo-desk-10.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { validateDesk } from "../functions/lib/desk-contract.js";
import { renderDeskPage } from "../functions/lib/desk-page.js";
import {
  INQUIRY_SOURCE_LABELS,
  UNKNOWN_SOURCE_LABEL,
  buildInquiriesCell,
} from "../functions/lib/desk-inquiries.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const clone = (v) => JSON.parse(JSON.stringify(v));

const TENANT = "showdou-spa";
const EXAMPLE_PATH = "desk/_example/desk.json";

// fs-08（POST /api/funnel/stats）回傳形狀的縮小版；inquiries 已是去識別化清單。
function statsOf(inquiries, extra = {}) {
  return {
    ok: true,
    source: "social_relay",
    entity_id: TENANT,
    from_date: "2026-11-04",
    to_date: "2026-12-03",
    window_days: 30,
    dedup_complete: true,
    identity_resolution: { complete: true },
    inquiries,
    inquiries_count: inquiries.length,
    source_breakdown: {},
    ...extra,
  };
}

function withInquiries(cell) {
  const desk = clone(readJson(EXAMPLE_PATH));
  desk.cells.inquiries = cell;
  return desk;
}

function assertGreen(desk) {
  const result = validateDesk(desk);
  assert.equal(result.ok, true, JSON.stringify(result.cells.find((c) => c.key === "inquiries")));
  const cell = result.cells.find((c) => c.key === "inquiries");
  assert.equal(cell.status, "green");
}

function assertNa(cell) {
  assert.equal(cell.label, "詢問來源");
  assert.equal(cell.status, "na");
  assert.equal(cell.count_30d, undefined);
  assert.equal(cell.sources, undefined);
  assert.equal(typeof cell.note, "string");
  assert.ok(cell.note.length > 0);
}

test("I1 未接通要 N/A：沒有統計或 ok 不為 true，不填 0 也不列來源", () => {
  for (const stats of [null, undefined, {}, { ok: false }]) {
    const cell = buildInquiriesCell({ stats, tenantSlug: TENANT });
    assertNa(cell);
    assertGreen(withInquiries(cell));
  }
});

test("I2 別家店的詢問資料不顯示，避免混入與外洩", () => {
  const stats = statsOf([{ actor_hash: "h1", self_reported_source: "google_search" }], {
    entity_id: "other-spa",
  });
  const cell = buildInquiriesCell({ stats, tenantSlug: TENANT });
  assertNa(cell);
  assert.match(cell.note, /不是本店|本店/);
});

test("I3 30 天去重：同一身分重複只算一次，不同身分分開算", () => {
  const cell = buildInquiriesCell({
    stats: statsOf([
      { account_id: "acct_1", actor_hash: "h1", self_reported_source: "google_search" },
      { account_id: "acct_1", actor_hash: "h1", self_reported_source: "google_search" },
      { actor_hash: "h2", self_reported_source: "friend" },
      { actor_hash: "h2", self_reported_source: "friend" },
      { account_id: "acct_3", actor_hash: "h3", self_reported_source: "other" },
    ]),
    tenantSlug: TENANT,
  });
  assert.equal(cell.status, "connected");
  assert.equal(cell.count_30d, 3, "5 筆去重後應為 3 人");
  assert.deepEqual(cell.sources, [
    { name: INQUIRY_SOURCE_LABELS.google_search, count: 1 },
    { name: INQUIRY_SOURCE_LABELS.friend, count: 1 },
    { name: INQUIRY_SOURCE_LABELS.other, count: 1 },
  ]);
  assertGreen(withInquiries(cell));
});

test("I4 自報來源明細合計等於 count_30d；沒有來源的歸「未說明」", () => {
  const cell = buildInquiriesCell({
    stats: statsOf([
      { actor_hash: "h1", self_reported_source: "google_maps" },
      { actor_hash: "h2", self_reported_source: "google_maps" },
      { actor_hash: "h3", self_reported_source: "social" },
      { actor_hash: "h4", self_reported_source: "" },
      { actor_hash: "h5" },
    ]),
    tenantSlug: TENANT,
  });
  assert.equal(cell.status, "connected");
  assert.equal(cell.count_30d, 5);
  assert.equal(
    cell.sources.reduce((sum, s) => sum + s.count, 0),
    cell.count_30d,
  );
  assert.equal(cell.sources.at(-1).name, UNKNOWN_SOURCE_LABEL);
  assert.equal(cell.sources.at(-1).count, 2);
  assertGreen(withInquiries(cell));
});

test("I5 不是 30 天區間就 N/A，避免拿 7 天或 90 天數字冒充", () => {
  for (const windowDays of [7, 90, null, "30"]) {
    const cell = buildInquiriesCell({
      stats: statsOf([{ actor_hash: "h1", self_reported_source: "friend" }], {
        window_days: windowDays,
      }),
      tenantSlug: TENANT,
    });
    assertNa(cell);
    assert.match(cell.note, /30 天/);
  }
});

test("I6 身分去重未完成就 N/A，不顯示可能重複的數字", () => {
  const stats = statsOf([{ actor_hash: "h1", self_reported_source: "friend" }], {
    dedup_complete: false,
    identity_resolution: { complete: false },
  });
  const cell = buildInquiriesCell({ stats, tenantSlug: TENANT });
  assertNa(cell);
  assert.match(cell.note, /去重/);
});

test("I7 已接通但近 30 天 0 筆：N/A 並寫明，不填 0 假裝有資料", () => {
  const cell = buildInquiriesCell({ stats: statsOf([]), tenantSlug: TENANT });
  assertNa(cell);
  assert.match(cell.note, /0 筆|沒有詢問/);
  assertGreen(withInquiries(cell));
});

test("I8 來源代碼對外標籤：沒有禁字，且未知代碼歸其他", () => {
  const cell = buildInquiriesCell({
    stats: statsOf([
      { actor_hash: "h1", self_reported_source: "ai_assistant" },
      { actor_hash: "h2", self_reported_source: "chatgpt" },
      { actor_hash: "h3", self_reported_source: "google_search" },
      { actor_hash: "h4", self_reported_source: "something_new" },
    ]),
    tenantSlug: TENANT,
  });
  assert.equal(cell.status, "connected");
  const names = cell.sources.map((s) => s.name);
  assert.equal(names.filter((n) => n === INQUIRY_SOURCE_LABELS.ai_assistant).length, 1);
  assert.equal(cell.sources.find((s) => s.name === INQUIRY_SOURCE_LABELS.ai_assistant).count, 2);
  assert.equal(cell.sources.find((s) => s.name === INQUIRY_SOURCE_LABELS.google_search).count, 1);
  assert.equal(cell.sources.find((s) => s.name === INQUIRY_SOURCE_LABELS.other).count, 1);
  for (const name of names) {
    for (const banned of ["AI", "人工智慧", "優惠", "折扣", "限時"]) {
      assert.equal(name.includes(banned), false, `${name} 含禁字 ${banned}`);
    }
  }
});

test("I9 沒有可去重鍵的條目跳過，不亂算成人數", () => {
  const cell = buildInquiriesCell({
    stats: statsOf([
      { self_reported_source: "friend" },
      { actor_hash: "", account_id: "", self_reported_source: "friend" },
      { actor_hash: "h1", self_reported_source: "friend" },
    ]),
    tenantSlug: TENANT,
  });
  assert.equal(cell.count_30d, 1);
  assert.deepEqual(cell.sources, [{ name: INQUIRY_SOURCE_LABELS.friend, count: 1 }]);
});

test("I10 模組唯讀：不讀檔、不連網、不寫檔", () => {
  const src = readText("functions/lib/desk-inquiries.js");
  assert.equal(/node:fs|require\(["']fs["']\)/.test(src), false);
  assert.equal(/\bfetch\s*\(/.test(src), false);
  assert.equal(/writeFile|createWriteStream/.test(src), false);
});

test("I11 成效頁：接通時顯示去重數與來源，未接通顯示 N/A", () => {
  const cell = buildInquiriesCell({
    stats: statsOf([
      { actor_hash: "h1", self_reported_source: "google_search" },
      { actor_hash: "h2", self_reported_source: "friend" },
      { actor_hash: "h3", self_reported_source: "google_search" },
    ]),
    tenantSlug: TENANT,
  });
  const html = renderDeskPage(withInquiries(cell));
  assert.ok(html.includes("3 則"), "要顯示 30 天去重數");
  assert.ok(html.includes("近 30 天去重"));
  assert.ok(html.includes("Google 搜尋"));
  assert.ok(html.includes("親友介紹"));

  const naHtml = renderDeskPage(withInquiries(buildInquiriesCell({ stats: null })));
  assert.ok(naHtml.includes("N/A"));
  assert.equal(naHtml.includes("0 則"), false, "未接通不可顯示 0 則");
});

test("I12 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const files = ["functions/lib/desk-inquiries.js", "desk/README.md"];
  for (const file of files) {
    const text = readText(file);
    for (const word of ["AI", "人工智慧", "優惠", "折扣", "限時"]) {
      assert.equal(text.includes(word), false, `${file} 含禁字 ${word}`);
    }
  }
});
