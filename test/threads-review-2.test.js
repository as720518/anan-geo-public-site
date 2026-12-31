// threads-review-2：Threads 送審用的隱私權政策「Threads 串接」段落＋服務條款頁 /terms/
// 跑法：node --test test/threads-review-2.test.js
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import worker from "../worker.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const TYPES = { ".html": "text/html", ".xml": "application/xml" };
const env = {
  ASSETS: {
    async fetch(input) {
      let p = new URL(typeof input === "string" ? input : input.url).pathname;
      if (p.endsWith("/")) p += "index.html";
      try {
        return new Response(readFileSync(path.join(ROOT, p)), { headers: { "content-type": TYPES[path.extname(p)] || "text/plain" } });
      } catch {
        return new Response("not found", { status: 404 });
      }
    },
  },
};
const get = (p) => worker.fetch(new Request(`https://anangeo.com${p}`), env, { waitUntil() {} });
const plain = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const mainOf = (html) => /<main id="main">[\s\S]*?<\/main>/.exec(html)?.[0] || "";
const threadsCard = (html) => /<article[^>]*id="threads"[\s\S]*?<\/article>/.exec(html)?.[0] || "";
const pane = (html, lang) => [...html.matchAll(new RegExp(`<div class="legal-lang-pane" lang="${lang}">([\\s\\S]*?)</div>`, "g"))].map((m) => m[1]).join("\n");

const SCOPES = ["threads_basic", "threads_content_publish", "threads_manage_replies", "threads_read_replies", "threads_keyword_search"];
// 「Cloudflare Workers AI」是服務商專有名詞，工作單准許照寫；其他獨立的 AI 照擋
const BANNED = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時/;
const assertClean = (html, label) => {
  const t = plain(mainOf(html)).replaceAll("Cloudflare Workers AI", "");
  const hit = BANNED.exec(t);
  assert.ok(!hit, `${label} 有禁字：…${hit && t.slice(Math.max(0, hit.index - 15), hit.index + 15)}…`);
};

test("TR2-1 /privacy/ 有「Threads 串接」段落：五個權限各有說明（中英都有）", async () => {
  const res = await get("/privacy/");
  assert.equal(res.status, 200);
  const html = await res.text();
  const card = threadsCard(html);
  assert.ok(card, "要有 id=threads 的段落");
  assert.match(plain(card), /Threads 串接/);
  assert.match(html, /<a href="#threads">/, "目錄要連得到");
  const rows = [...card.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  for (const s of SCOPES) {
    const row = rows.find((r) => r.includes(`<code>${s}</code>`));
    assert.ok(row, `權限表要有 ${s}`);
    assert.match(row.replace(/<span class="muted" lang="en">[\s\S]*?<\/span>/g, ""), /[一-鿿]{6,}/, `${s} 要有中文說明`);
    assert.match(row, /lang="en">[^<]{20,}/, `${s} 要有英文說明`);
  }
});

test("TR2-2 擬稿服務商、30 天自動刪除、本人按發出、解除授權與刪除：中英都寫到", async () => {
  const card = threadsCard(await (await get("/privacy/")).text());
  const zh = plain(pane(card, "zh-Hant"));
  const en = plain(pane(card, "en"));
  for (const t of [zh, en]) {
    assert.match(t, /Cloudflare Workers AI/);
    assert.match(t, /Google Gemini/);
  }
  assert.match(zh, /作者帳號.*原文片段.*最多保存 30 天.*自動刪除/);
  assert.match(en, /username.*30 days.*automatically deleted/i);
  assert.match(zh, /本人.*按.*「發出」/);
  assert.match(zh, /不會自動留言、自動追蹤、自動按讚/);
  assert.match(en, /never auto-reply, auto-follow or auto-like/i);
  assert.match(zh, /解除授權/);
  assert.match(en, /revoke/i);
  for (const lang of ["zh-Hant", "en"]) assert.match(pane(card, lang), /<a href="\/data-deletion\/">/, `${lang} 要連到 /data-deletion/`);
});

test("TR2-3 隱私頁其他段落不跟新段落打架：適用範圍五個權限、處理商清單含 Google Gemini", () => {
  const html = read("privacy/index.html");
  const lead = /<p class="subpage-lead">[\s\S]*?<\/p>/.exec(html)[0];
  const [zhLead, enLead] = lead.split("<br>");
  for (const s of SCOPES) {
    assert.ok(zhLead.includes(s), `適用範圍中文要有 ${s}`);
    assert.ok(enLead.includes(s), `適用範圍英文要有 ${s}`);
  }
  const storage = /<article[^>]*id="data-storage"[\s\S]*?<\/article>/.exec(html)[0];
  for (const lang of ["zh-Hant", "en"]) assert.match(pane(storage, lang), /Google Gemini/, `${lang} 處理商清單`);
  assertClean(html, "privacy");
  // 政策本文與 JSON-LD 的更新日仍是 2026-12-01；頁尾是站上定稿版頁尾，
  // 最後更新日 2026-12-02（geo-home-live-1 已記錄此既有差異）。
  assert.match(html, /生效與更新日期 Effective \/ Updated：2026-12-01/);
  assert.match(html, /最後更新：2026-12-02/);
});

test("TR2-4 /terms/ 200、繁中＋英文摘要、六項內容都在、照站上版型、無禁字", async () => {
  const res = await get("/terms/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  const html = await res.text();
  assert.match(html, /<link rel="canonical" href="https:\/\/anangeo\.com\/terms\/">/);
  for (const c of ['class="site-header"', 'class="subpage-hero"', 'class="subpage-card legal-card"', 'class="site-footer"', 'href="/styles.css"']) assert.ok(html.includes(c), c);
  for (const id of ["service", "responsibility", "no-guarantee", "payment", "termination", "contact", "english"]) {
    assert.ok(html.includes(`id="${id}"`), `要有 #${id}`);
    assert.ok(html.includes(`<a href="#${id}">`), `目錄要有 #${id}`);
  }
  const t = plain(html);
  for (const w of ["服務內容", "使用者責任", "不保證排名", "付費與退款", "終止與資料刪除", "聯絡方式", "@954pwtpz", "privacy@anangeo.com"]) assert.ok(t.includes(w), w);
  for (const href of ["/#services", "/wallet/", "/privacy/", "/data-deletion/"]) assert.ok(mainOf(html).includes(`href="${href}"`), `要連到 ${href}`);
  const en = /<article[^>]*id="english"[\s\S]*?<\/article>/.exec(html)[0];
  for (const w of [/Service/, /responsibilit/i, /no guarantee/i, /refund/i, /terminat/i, /contact/i]) assert.match(en, w);
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => JSON.parse(m[1]));
  assertClean(html, "terms");
});

test("TR2-5 每個有頁尾的公開頁（含動態文章頁樣板）都連到 /terms/；連結指到的頁內錨點真的存在", () => {
  const walk = (d, out = []) => {
    for (const n of readdirSync(d)) {
      if ([".git", ".wrangler", "node_modules", "test"].includes(n)) continue;
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (n.endsWith(".html")) out.push(p);
    }
    return out;
  };
  const files = [...walk(ROOT), path.join(ROOT, "functions/lib/geo-articles.js")];
  let n = 0;
  for (const f of files) {
    const footer = /<footer class="site-footer">[\s\S]*?<\/footer>/.exec(readFileSync(f, "utf8"))?.[0];
    if (!footer) continue;
    n += 1;
    assert.match(footer, /<a href="\/terms\/">服務條款<\/a>/, path.relative(ROOT, f));
  }
  // 12-02 首頁瘦身新增 /all/、/from-video/、/from-card/，12-03 新增 /about/：
  // 18 個靜態頁＋動態文章頁樣板，共 19 個有頁尾的公開頁（12-05 geo-banner-1 新增 /updates/）。
  // 12-25 loop-line-1 新增 /guides/line-how-to-post/：19 個靜態頁＋樣板，共 20 個。
  // 12-25 free-check-1 新增 /free-check/：20 個靜態頁＋樣板，共 21 個。
  // 12-31 geo-art-ship-1 新增網站合約到期指南。
  // 01-01 geo-art-ship-2 新增費用、地圖排名與簽約指南。
  // 01-01 geo-art-ship-3 新增春節營業時間、AI 查店家資料與關鍵字指南。
  assert.equal(n, 28, "27 個靜態頁＋文章頁樣板");
  // 完整價目與服務分頁隨舊首頁搬到 /all/。
  assert.match(read("all/index.html"), /id="services"/);
});

test("TR2-6 sitemap 收錄 /terms/，隱私頁更新日同步", async () => {
  const res = await get("/sitemap.xml");
  assert.equal(res.status, 200);
  const xml = await res.text();
  assert.equal(xml.split("<loc>https://anangeo.com/terms/</loc>").length - 1, 1);
  assert.match(xml, /<loc>https:\/\/anangeo\.com\/privacy\/<\/loc>\s*<lastmod>2026-12-01<\/lastmod>/);
});
