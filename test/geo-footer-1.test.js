// geo-footer-1：頁尾瘦身（阿男 11-28 手機看頁尾「很多東西可以隱藏」，總經理定稿）
// 頁尾只留：品牌名、一句白話、官方 LINE、三個連結（首頁／常見問答／實戰教學）、最後一行小字「最後更新：日期 ｜ 開源授權」。
// 頁首副標只留「1,298 筆實測證據」。llms.txt／robots.txt／case-cccnan.json／LICENSE／sitemap 檔案本身與 <head> 連結都要保留。
// 跑法：node --test test/geo-footer-1.test.js
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");

function allHtml(dir = GEO_ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if ([".git", ".wrangler", "node_modules", "test"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) allHtml(p, out);
    else if (name.endsWith(".html")) out.push(relative(GEO_ROOT, p));
  }
  return out.sort();
}

// 對外公開、本來就有頁尾的頁面（admin 後台、pay／wallet 付款與錢包小程式、store-owner-vip 會員頁原本就沒有 site-footer）
const PUBLIC_PAGES_WITH_FOOTER = [
  "index.html",
  "ai-instructions/index.html",
  "data-deletion/index.html",
  "enterprise/index.html",
  "faq/index.html",
  "privacy/index.html",
  "terms/index.html",
  "guides/ai-wrong-price-detective/index.html",
  "guides/line-assistant-guide/index.html",
  "guides/llms-txt-and-schema-guide/index.html",
  "guides/multi-platform-citation-matrix/index.html",
  "guides/store-owner-lesson-1/index.html",
  "guides/why-ai-misses-your-site/index.html",
];

const BANNED_IN_FOOTER = [
  "純靜態",
  "Cloudflare Workers",
  "即時基礎初檢",
  "GeoLook",
  "延伸改作",
  "llms.txt",
  "robots.txt",
  "case-cccnan",
  "MIT LICENSE",
  "ard.json",
];
const SLOGAN = "幫店家檢查 AI 會不會推薦你，並一起修好。";

const footerOf = (html) => /<footer class="site-footer">[\s\S]*?<\/footer>/.exec(html)?.[0] || "";
const text = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

function checkFooter(name, footer, { dynamicDate = false } = {}) {
  assert.ok(footer, `${name} 要有 site-footer`);
  for (const w of BANNED_IN_FOOTER) assert.equal(footer.includes(w), false, `${name} 頁尾不應再出現「${w}」`);
  const t = text(footer);
  assert.match(t, /阿男 GEO 實戰工坊/, `${name} 頁尾要有品牌名`);
  assert.ok(t.includes(SLOGAN), `${name} 頁尾要有白話一句`);
  assert.match(t, /與創辦人的客製歌曲品牌 阿男音樂（cccnan\.art）\s?分開營運。/, `${name} 頁尾要寫與阿男音樂分開營運`);
  assert.match(t, /官方 LINE：@954pwtpz/, `${name} 頁尾要有官方 LINE`);
  // 導覽連結只留三個
  const nav = /<nav class="footer-links"[^>]*>([\s\S]*?)<\/nav>/.exec(footer)?.[1] || "";
  const links = [...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(
    links,
    [["/", "首頁"], ["/faq/", "常見問答"], ["/guides/why-ai-misses-your-site/", "實戰教學"], ["/wallet/?from=footer#voucher", "兌換體驗券"], ["/terms/", "服務條款"]],
    `${name} 頁尾連結只留首頁／常見問答／實戰教學`,
  );
  // 原來的七個連結以外，只多一個官方 LINE 回報入口。
  const correction = 'https://line.me/R/ti/p/@954pwtpz';
  const allA = [...footer.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(allA.filter(url => url !== correction).length, 7, name);
  assert.equal(allA.filter(url => url === correction).length, 1, name);
  assert.ok(footer.includes('href="' + correction + '" target="_blank" rel="noopener noreferrer">看到寫錯的地方，請用 LINE 告訴我</a>'), name);
  // 最後一行小字灰色：最後更新：日期 ｜ 開源授權（連 MIT LICENSE）
  const legal = /<p class="footer-legal">([\s\S]*?)<\/p>/.exec(footer)?.[1] || "";
  assert.ok(legal, `${name} 頁尾要有 footer-legal 小字行`);
  if (dynamicDate) assert.match(legal, /最後更新：\$\{[^}]+\} ｜ /, `${name} 動態頁也要有最後更新`);
  else assert.match(text(legal), /^最後更新：\d{4}-\d{2}-\d{2} ｜ 開源授權$/, `${name} 小字行格式`);
  assert.match(legal, /<a href="\/LICENSE" rel="license nofollow">開源授權<\/a>/, `${name} 開源授權要連到 /LICENSE`);
  assert.match(footer, /<p class="footer-legal">[\s\S]*?<\/p>\s*(<\/div>\s*)?<\/footer>$/, `${name} 小字行要在最後一行`);
}

test("每個公開頁的頁尾都瘦身成定稿版", () => {
  for (const page of PUBLIC_PAGES_WITH_FOOTER) checkFooter(page, footerOf(read(page)));
});

test("掃全部 HTML：凡有 site-footer 的都符合定稿、不含技術字樣", () => {
  const pages = allHtml().filter((p) => !p.includes(".bak"));
  assert.ok(pages.length >= 16, `應掃到至少 16 個 HTML，實際 ${pages.length}`);
  for (const p of pages) {
    const html = read(p);
    if (html.includes('<footer class="site-footer">')) checkFooter(p, footerOf(html));
    for (const m of html.matchAll(/<span class="brand-text">[\s\S]*?<\/span>/g)) {
      assert.equal(m[0].includes("GeoLook"), false, `${p} 頁首副標不應再寫 GeoLook (MIT) 延伸`);
    }
  }
});

test("頁首副標只留「1,298 筆實測證據」", () => {
  // 首頁、privacy、data-deletion、line-assistant-guide 的副標本來就是別的字（沒有 GeoLook），不在這條
  const OWN_SUBTITLE = ["index.html", "privacy/index.html", "terms/index.html", "data-deletion/index.html", "guides/line-assistant-guide/index.html"];
  for (const page of PUBLIC_PAGES_WITH_FOOTER.filter((p) => !OWN_SUBTITLE.includes(p))) {
    assert.match(read(page), /<small>1,298 筆實測證據<\/small>/, `${page} 頁首副標`);
  }
});

test("動態文章頁（functions/lib/geo-articles.js）頁首頁尾樣板也改好", () => {
  const src = read("functions/lib/geo-articles.js");
  const footerTpl = /<footer class="site-footer">[\s\S]*?<\/footer>/.exec(src)?.[0] || "";
  checkFooter("geo-articles.js 樣板", footerTpl, { dynamicDate: true });
  assert.match(src, /<small>1,298 筆實測證據<\/small>/);
  assert.equal(/<small>[^<]*GeoLook/.test(src), false);
});

test("給 AI 爬蟲的檔案與 <head> 連結都還在", () => {
  for (const f of ["llms.txt", "llms-full.txt", "robots.txt", "sitemap.xml", "data/case-cccnan.json", "LICENSE"]) {
    assert.ok(existsSync(resolve(GEO_ROOT, f)), `${f} 不能刪`);
  }
  assert.match(read("robots.txt"), /Sitemap: https:\/\/anangeo\.com\/sitemap\.xml/);
  const lic = read("LICENSE");
  assert.match(lic, /^MIT License/);
  assert.match(lic, /Copyright \(c\) 2026 GeoLook contributors/, "MIT 授權聲明要保留");
  assert.match(lic, /The above copyright notice and this permission notice shall be included/);
  // <head> 的 <link> 跟改前快照完全一樣（canonical、RSS alternate、icon、stylesheet…）
  const snap = JSON.parse(read("test/fixtures/geo-footer-1-head-links.json"));
  for (const [page, links] of Object.entries(snap)) {
    const head = /<head>([\s\S]*?)<\/head>/.exec(read(page))?.[1] || "";
    assert.deepEqual(head.match(/<link\b[^>]*>/g) || [], links, `${page} <head> 連結不能少`);
  }
  // 文章頁動態 head 仍有 RSS alternate
  assert.match(read("functions/lib/geo-articles.js"), /<link rel="alternate" type="application\/rss\+xml"/);
});
