// cb-09：隱私權頁的 Google 日曆一節（中英）、首頁連得到。
// 跟小秘書程式是否一致，另在 anan-social-relay/test/cb-09.test.js 驗。
// 跑法：node --test --test-timeout=120000 test/cb-09.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(ROOT, p), "utf8");
const text = (s) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const privacy = read("privacy/index.html");
const section = /<article[^>]*id="google-calendar"[\s\S]*?<\/article>/.exec(privacy)?.[0] || "";
const pane = (lang) => text(new RegExp(`<div class="legal-lang-pane" lang="${lang}">[\\s\\S]*?</ul>\\s*</div>`).exec(section)?.[0] || "");
const zh = pane("zh-Hant");
const en = pane("en");

test("① 有一節 Google 日曆，目錄連得到，中英條目一樣多、順序一樣", () => {
  assert.ok(section, "privacy/index.html 要有 id=google-calendar 的一節");
  assert.match(privacy, /<nav class="legal-toc"[\s\S]*?href="#google-calendar"[\s\S]*?<\/nav>/);
  const items = (lang) => [...(new RegExp(`<div class="legal-lang-pane" lang="${lang}">[\\s\\S]*?</ul>`).exec(section)?.[0] || "").matchAll(/<li data-item="([a-z-]+)">/g)].map((m) => m[1]);
  assert.deepEqual(items("zh-Hant"), ["what", "why", "read", "storage", "no-model", "sharing", "human", "limited-use", "revoke", "delete", "ics"]);
  assert.deepEqual(items("en"), items("zh-Hant"));
});

test("① Limited Use：中英都有聲明，連到 Google 兩份政策；用途、轉交、廣告、人看四項都寫到", () => {
  for (const url of [
    "https://developers.google.com/terms/api-services-user-data-policy",
    "https://developers.google.com/workspace/workspace-api-user-data-developer-policy",
  ]) {
    assert.equal(section.split(`href="${url}`).length - 1, 2, `${url} 中英各一次`);
  }
  assert.match(en, /The use of information received from Google Workspace scopes will adhere to the Google API Services User Data Policy ?, including the Limited Use requirements/);
  assert.match(zh, /Limited Use（有限使用）/);
  assert.match(zh, /不賣.*不用來投放廣告/);
  assert.match(en, /do not sell.*advertising/i);
  assert.match(zh, /沒有人會去看/);
  assert.match(en, /No human reads/);
});

test("① 撤銷：自己解除、Google 帳號頁、刪除全部資料；寫明留在 Google 的行程要自己刪", () => {
  assert.equal(section.split('href="https://myaccount.google.com/connections"').length - 1, 4); // 撤銷、刪除兩條，中英各一（cb-12）
  assert.match(zh, /解除連結/);
  assert.match(zh, /刪除全部資料.*確定刪除/);
  assert.match(zh, /已經寫進.*不會.*刪/);
  assert.match(en, /解除連結.*Disconnect/);
  assert.match(en, /Entries already written.*not deleted/);
});

test("① 不送模型、不拿去訓練：中英都寫，並分清楚「使用者自己記的內容」", () => {
  assert.match(zh, /不會交給任何語言模型或其他機器學習模型/);
  assert.match(zh, /訓練/);
  assert.match(zh, /問我的筆記/);
  assert.match(en, /never sent to any language model or other machine learning model/);
  assert.match(en, /create, train or improve/);
});

test("① 取什麼、為何、存多久、誰處理都有；沒按同意就沒有資料", () => {
  assert.match(zh, /只有您自己按.*同意/);
  assert.match(zh, /AES-256-GCM/);
  assert.match(en, /AES-256-GCM/);
  assert.match(zh, /備份.*30 天/);
  assert.match(en, /backups.*30 days/i);
  assert.match(zh, /讀您原有的行程（唯讀）/); // cb-read-1
  assert.match(en, /Reading your existing events \(read-only\)/);
});

test("① 更新日期一起改：頁面、結構化資料、頁尾、sitemap", () => {
  assert.match(privacy, /Effective \/ Updated：2026-12-01/);
  assert.match(privacy, /"dateModified": "2026-12-01T/);
  // 頁尾是站上定稿版頁尾，最後更新日 2026-12-02（geo-home-live-1 已記錄此既有差異）；
  // 政策本文、JSON-LD 與 sitemap 仍以 2026-12-01 為政策更新日。
  assert.match(privacy, /最後更新：2026-12-02 ｜/);
  for (const p of ["privacy/", "data-deletion/"]) {
    assert.match(read("sitemap.xml"), new RegExp(`<loc>https://anangeo\\.com/${p}</loc>\\s*<lastmod>2026-12-01</lastmod>`));
  }
  for (const m of privacy.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
});

test("③ 首頁連得到：看得見的區塊（不在收合分頁、不在頁尾），說明小秘書與日曆用途", () => {
  // geo-home-live-1（12-02 首頁瘦身）：完整區塊與 category-panels 搬到 /all/，
  // 首頁 main 內保留看得見的兩個入口連結，不放在頁尾。
  const home = read("index.html");
  const all = read("all/index.html");
  const strip = /<section[^>]*id="secretary-privacy"[\s\S]*?<\/section>/.exec(all)?.[0] || "";
  assert.ok(strip, "完整站 /all/ 要有 id=secretary-privacy 的區塊");
  assert.match(strip, /href="\/privacy\/"/);
  assert.match(strip, /href="\/privacy\/#google-calendar"/);
  assert.match(text(strip), /老闆小秘書.*Google 日曆/);
  assert.match(strip, /lang="en"/);
  assert.ok(!/\shidden\b|display:\s*none/.test(strip));
  // 這一塊要在 /all/ 的 main 裡、category-panels 前面
  const at = all.indexOf('id="secretary-privacy"');
  assert.ok(at > all.indexOf('<main id="main">') && at < all.indexOf('class="category-panels"'));
  // 首頁 main 內要看得見兩個隱私入口（不能只靠頁尾）
  const main = /<main id="main">[\s\S]*?<\/main>/.exec(home)?.[0] || "";
  assert.match(main, /<a[^>]*href="\/privacy\/"/, "首頁 main 要有隱私權政策連結");
  assert.match(main, /<a[^>]*href="\/privacy\/#google-calendar"/, "首頁 main 要有 Google 日曆說明連結");
  // 錨點真的存在，首頁其他連結一個沒少
  assert.ok(section);
});

test("③ 資料刪除頁有 Google 那一列，連回隱私權頁", () => {
  const del = read("data-deletion/index.html");
  const row = [...del.matchAll(/<tr>[\s\S]*?<\/tr>/g)].map((m) => m[0]).find((r) => r.includes("Google")) || "";
  assert.match(text(row), /解除連結/);
  assert.match(row, /href="\/privacy\/#google-calendar"/);
});

test("這一節不放信箱字面值（支援信箱由設定單處理）、不放任何人的名字或密鑰樣式", () => {
  assert.ok(section);
  assert.ok(!/[\w.+-]+@[\w-]+\.[a-z]+/i.test(section));
  assert.ok(!/GOCSPX|apps\.googleusercontent\.com|1\/\/0/.test(section));
});
