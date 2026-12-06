// geo-banner-1：GEO 共用 announcements.js、首頁／/all/／/updates/ 公告條與更新頁。
// ① 兩頁顯示：全站插共用 script，首頁與 /all/ 期內挑得到公告並產生公告條 HTML。
// ② 更新頁可讀：/updates/ 存在、新到舊、只列近 12 個月、內容轉義、空狀態。
// ③ 過期消失：頭尾含，過期／未到／沒到期日／別站／已關閉都不顯示。
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");

function loadApi() {
  const window = {};
  const context = vm.createContext({ window, console });
  vm.runInContext(read("announcements.js"), context, { filename: join(ROOT, "announcements.js") });
  assert.ok(window.AnanAnnouncements, "announcements.js 要掛上 window.AnanAnnouncements");
  return window.AnanAnnouncements;
}

const A = (over = {}) => ({
  id: "20261206-geo-site-test",
  product: "geo-site",
  type: "update",
  title: "測試公告",
  body: "測試內容",
  start_date: "2026-12-06",
  end_date: "2026-12-20",
  banner: true,
  link: null,
  line_hint: false,
  ...over,
});

const docOf = (...items) => ({ schema_version: "1.0", product: "geo-site", announcements: items });

test("geo-banner-1 ① 兩頁顯示：全站插共用 script，首頁與 /all/ 有公告插槽，期內挑得到公告", () => {
  const api = loadApi();

  // desk/_example 是 scripts/desk-render.mjs 產生的後台預覽範例（noindex），不是對外公開頁，
  // 由產生器重建，故不插公告 script；其餘公開頁全站都要有。
  const pages = readdirSync(ROOT, { recursive: true })
    .filter((f) => f.endsWith(".html"))
    .filter((f) => f !== "desk/_example/index.html");
  assert.ok(pages.includes("index.html"), "找不到首頁 index.html");
  assert.ok(pages.includes("all/index.html"), "找不到 /all/ 頁");
  for (const page of pages) {
    const html = read(page);
    assert.match(html, /<script src="\/announcements\.js" defer><\/script>/, `${page} 缺共用 announcements.js`);
    assert.match(html, /data-announcement-banner/, `${page} 缺公告插槽`);
  }

  const hit = api.pickActiveBanner(docOf(A()), { today: "2026-12-10" });
  assert.ok(hit, "期內應挑到公告");
  const html = api.renderBannerHtml(hit);
  assert.match(html, /測試公告/);
  assert.match(html, /測試內容/);
  assert.match(html, /data-announcement-close/);
});

test("geo-banner-1 ② 更新頁可讀：新到舊、近 12 個月、轉義、空狀態", () => {
  const page = read("updates/index.html");
  assert.match(page, /data-announcements-list/);
  assert.match(page, /<script src="\/announcements\.js" defer><\/script>/);
  assert.match(page, /最新消息/);

  const api = loadApi();
  const doc = docOf(
    A({ id: "a", title: "較新", start_date: "2026-12-02", end_date: "2026-12-31" }),
    A({ id: "b", title: "較舊", start_date: "2026-11-01", end_date: "2026-11-30" }),
    A({ id: "old", title: "超過一年", start_date: "2025-11-01", end_date: "2025-11-30" }),
    A({ id: "future", title: "還沒到", start_date: "2026-12-31", end_date: "2027-01-10" }),
    A({ id: "other", product: "line-namecard", title: "別站" })
  );
  const list = api.recentAnnouncements(doc, { today: "2026-12-10" });
  assert.deepEqual(Array.from(list, (x) => x.title), ["較新", "較舊"]);

  const html = api.renderUpdatesHtml(doc, { today: "2026-12-10" });
  assert.ok(html.indexOf("較新") < html.indexOf("較舊"), "更新頁應新到舊");
  assert.doesNotMatch(html, /超過一年|還沒到|別站/);

  const bad = docOf(A({ title: "<script>alert(1)</script>", link: "javascript:alert(1)", body: "<b>粗</b>" }));
  const safe = api.renderUpdatesHtml(bad, { today: "2026-12-10" });
  assert.doesNotMatch(safe, /<script>alert/);
  assert.doesNotMatch(safe, /javascript:/);
  assert.match(safe, /&lt;script&gt;/);

  assert.match(api.renderUpdatesHtml(docOf(), { today: "2026-12-10" }), /目前沒有更新消息/);
});

test("geo-banner-1 ③ 過期消失：頭尾含、過期／未到／沒到期日／已關閉都不顯示", () => {
  const api = loadApi();
  assert.ok(api.pickActiveBanner(docOf(A()), { today: "2026-12-06" }), "開始日當天要顯示");
  assert.ok(api.pickActiveBanner(docOf(A()), { today: "2026-12-20" }), "結束日當天要顯示");
  assert.equal(api.pickActiveBanner(docOf(A()), { today: "2026-12-21" }), null, "過期要消失");
  assert.equal(api.pickActiveBanner(docOf(A()), { today: "2026-12-05" }), null, "還沒到不顯示");
  assert.equal(api.pickActiveBanner(docOf(A({ end_date: null })), { today: "2026-12-10" }), null, "沒到期日不顯示");
  assert.equal(api.pickActiveBanner(docOf(A({ banner: false })), { today: "2026-12-10" }), null, "banner:false 不顯示");
  assert.equal(api.pickActiveBanner(docOf(A({ product: "line-namecard" })), { today: "2026-12-10" }), null, "別站不顯示");
  assert.equal(
    api.pickActiveBanner(docOf(A()), { today: "2026-12-10", closedIds: ["20261206-geo-site-test"] }),
    null,
    "已關閉不顯示"
  );

  const store = new Map([["ann:20261206-geo-site-test", "1"]]);
  const storage = {
    get length() {
      return store.size;
    },
    key(i) {
      return [...store.keys()][i] ?? null;
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
  };
  assert.deepEqual([...api.readClosedIds(storage)], ["20261206-geo-site-test"]);
});

test("geo-banner-1 對外文字沒有禁字（只掃本單新檔）", () => {
  // 以碼位組禁字，避免測試檔本身出現字面禁詞。
  const W = (...cps) => String.fromCodePoint(...cps);
  const re = new RegExp(
    `(?<![A-Za-z0-9])${W(0x41, 0x49)}(?![A-Za-z0-9])|` +
      `${W(0x4eba, 0x5de5, 0x667a, 0x6167)}|` +
      `${W(0x512a, 0x60e0)}|${W(0x6298, 0x6263)}|${W(0x9650, 0x6642)}`,
    "i"
  );
  // 頁尾是站上既有的定稿版（geo-footer-1 鎖定），不是本單新寫的對外文字；
  // 這裡只掃本單新增的公告程式與更新頁正文。
  const stripFooter = (s) => s.replace(/<footer class="site-footer">[\s\S]*?<\/footer>/g, "");
  for (const file of ["announcements.js", "updates/index.html"]) {
    assert.doesNotMatch(stripFooter(read(file)), re, `${file} 出現對外禁字`);
  }
});
