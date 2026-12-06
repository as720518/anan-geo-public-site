// threads-review-2-fx1：隱私頁寫的「問題雷達存什麼」要跟程式真的入庫的內容一致
// 跑法：node --test test/threads-review-2-fx1.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runRadarSearch } from "../functions/lib/geo-radar.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const plain = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const article = (html, id) => new RegExp(`<article[^>]*id="${id}"[\\s\\S]*?</article>`).exec(html)[0];
const pane = (html, lang) => [...html.matchAll(new RegExp(`<div class="legal-lang-pane" lang="${lang}">([\\s\\S]*?)</div>`, "g"))].map((m) => m[1]).join("\n");
const bullet = (html, lang, key) => {
  const li = [...pane(html, lang).matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) => plain(m[0])).find((t) => t.startsWith(key));
  assert.ok(li, `${lang} 要有「${key}」`);
  return li;
};
const radarZh = () => bullet(article(read("privacy/index.html"), "threads"), "zh-Hant", "網站後台的問題雷達");
const radarEn = () => bullet(article(read("privacy/index.html"), "threads"), "en", "Question Radar in the web dashboard");

function memD1() {
  const db = new DatabaseSync(":memory:");
  const st = (q, b = []) => ({
    bind: (...a) => st(q, a.map((v) => (v === undefined ? null : v))),
    async first(c) {
      const r = db.prepare(q).get(...b);
      return r ? (c ? r[c] ?? null : { ...r }) : null;
    },
    all: async () => ({ results: db.prepare(q).all(...b).map((r) => ({ ...r })) }),
    async run() {
      const i = db.prepare(q).run(...b);
      return { meta: { changes: Number(i.changes), last_row_id: Number(i.lastInsertRowid) } };
    },
  });
  return { db, prepare: (q) => st(q) };
}

const AUTHOR = "example_author";
const SOURCE = "我在台中開小店，官網做好半年都沒有人看，想問大家 SEO 到底有用嗎？要花多少錢才合理？";
async function searchedDb() {
  const d1 = memD1();
  let n = 0;
  const r = await runRadarSearch({
    env: { DB: d1 },
    now: Date.parse("2026-11-29T02:00:00Z"),
    relaySearch: async () => ({
      available: true,
      items: n++ ? [] : [{ id: "1", text: SOURCE, username: AUTHOR, permalink: `https://www.threads.net/@${AUTHOR}/post/C0de123`, timestamp: "2026-11-28T00:00:00Z", has_replies: true }],
    }),
  });
  assert.equal(r.added, 1);
  const all = (t) => d1.db.prepare(`SELECT * FROM ${t}`).all().map((x) => ({ ...x }));
  return { sources: all("geo_radar_sources"), questions: all("geo_radar_questions") };
}

test("FX1-1 餵含 /@帳號/ 的 permalink：入庫連結帶帳號，隱私頁中英就要照實講，不可寫「不存作者帳號」", async () => {
  const { sources } = await searchedDb();
  const stored = JSON.stringify(sources).includes(AUTHOR);
  const zh = radarZh();
  const en = radarEn();
  if (stored) {
    assert.doesNotMatch(zh, /不存作者帳號/);
    assert.doesNotMatch(en, /not the author's username/i);
    assert.match(zh, /來源連結本身.*含.*作者.*帳號/);
    assert.match(en, /source link itself.*contain.*username/i);
  } else {
    assert.doesNotMatch(zh, /來源連結本身.*含.*作者.*帳號/, "程式已去帳號，隱私頁要同步改");
  }
});

test("FX1-2 除了連結，其他欄位真的沒有帳號與原文；隱私頁也說不另存帳號欄位與原文，且列出關鍵字", async () => {
  const { sources, questions } = await searchedDb();
  const rest = JSON.stringify([sources.map(({ url, ...o }) => o), questions.map(({ merge_key, ...o }) => o)]);
  assert.ok(!rest.includes(AUTHOR));
  assert.ok(!rest.includes(SOURCE.slice(0, 12)));
  assert.ok(sources[0].keyword, "程式有存搜到它的關鍵字");
  assert.match(radarZh(), /不另外存帳號欄位.*原文/);
  assert.match(radarZh(), /關鍵字/);
  assert.match(radarEn(), /no separate username field.*original text/i);
  assert.match(radarEn(), /keyword/i);
});

test("FX1-3 程式沒有到期刪除問題雷達清單 → 隱私頁中英都要講「目前不會自動到期刪除，可以要求刪除」", () => {
  const src = ["functions/lib/geo-radar.js", "worker.js", "functions/api/admin.js"].map(read).join("\n");
  const purges = /DELETE\s+FROM\s+geo_radar_(sources|questions)/i.test(src);
  assert.equal(purges, false, "若日後加了自動刪除，隱私頁與這條測試要一起改");
  assert.match(radarZh(), /不會自動到期刪除.*要求刪除/);
  assert.match(radarEn(), /not automatically deleted.*ask us to delete/i);
});

test("FX1-4 後台說明文字跟程式一致：不再寫「不存帳號」", () => {
  const hint = plain(/<p class="gr-hint">[\s\S]*?<\/p>/.exec(read("admin/index.html"))[0]);
  assert.doesNotMatch(hint, /不存帳號/);
  assert.match(hint, /來源連結.*帳號/);
  assert.doesNotMatch(read("functions/lib/geo-radar.js").slice(0, 1500), /；不存帳號/);
});

test("FX1-5（低項）刪除頁的項目表列出留言雷達、問題雷達、貼文底下的留言通知，並連同 sitemap 更新日", () => {
  const html = read("data-deletion/index.html");
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  for (const k of ["留言雷達", "問題雷達", "留言通知"]) {
    const row = rows.find((r) => plain(r).trim().startsWith(k));
    assert.ok(row, `刪除項目表要有 ${k}`);
    assert.match(row, /lang="en">[^<]{10,}/);
    assert.match(plain(row), /48 小時內（最遲 7 工作天）/);
  }
  assert.match(plain(rows.find((r) => plain(r).trim().startsWith("留言雷達"))), /最多保存 30 天/);
  assert.match(html, /最後更新：2026-12-01/);
  assert.match(html, /"dateModified": "2026-12-01/);
  assert.match(read("sitemap.xml"), /<loc>https:\/\/anangeo\.com\/data-deletion\/<\/loc>\s*<lastmod>2026-12-01<\/lastmod>/);
});

test("FX1-6（低項）隱私頁寫明每日內容的「發布」按鈕，以及付款卡號只做雜湊", () => {
  const html = read("privacy/index.html");
  assert.match(bullet(article(html, "data-usage"), "zh-Hant", "人工確認後才同步發文"), /「發布」/);
  assert.match(bullet(article(html, "data-usage"), "en", "Owner-Confirmed"), /"發布" \(Publish\)/);
  assert.match(bullet(article(html, "data-collection"), "zh-Hant", "線上付款核對碼"), /前六碼與末四碼.*雜湊.*不存/);
  assert.match(bullet(article(html, "data-collection"), "en", "Payment Check Code"), /first six and last four.*hash/i);
  // 說法要跟程式一致：用 card6no＋card4no 算 HMAC
  assert.match(read("functions/lib/geo-pay.js"), /hmacSha256Hex\(`card:\$\{card6\}:\$\{card4\}`/);
});
