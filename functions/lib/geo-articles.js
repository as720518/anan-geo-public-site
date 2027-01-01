/**
 * geo-articles-1：官網貼文（發文幫手 relay 的 promotions）每篇獨立成頁
 *
 * - /articles/                       全部文章（每頁 10 篇）
 * - /articles/page/<N>/              分頁（可被搜尋引擎讀）
 * - /articles/category/<分類>/[page/<N>/]  分類篩選
 * - /articles/<易讀 slug>/           單篇（canonical、OG、Article JSON-LD、麵包屑）
 * - /articles/<relay id>/、標題改過的 slug → 301 到正確網址
 *
 * 資料：即時讀 relay（最多 50 篇）＋存一份在 GEO 的 D1（geo_articles）。
 * relay 清單滿 50 篇時，被擠出去的舊文仍從 D1 顯示（舊文不消失）；
 * relay 清單不滿 50 篇時就是完整清單，不在清單裡的視為下架。
 * relay 連不上時改用 D1 存檔。GEO 後台「立即發布」後最慢 60 秒自動出現，不用改程式。
 */

import { publicName } from "./public-name.js";

export const SITE_ORIGIN = "https://anangeo.com";
export const RELAY_ARTICLES_LIMIT = 50;
export const ARTICLES_PER_PAGE = 10;
export const HOME_LATEST_COUNT = 3;

const DEFAULT_RELAY_PROMOTIONS_URL = "https://relay.anangeo.com/api/promotions?tenant=geo-26d78867";
const RELAY_FALLBACK_HOST = "https://anan-social-relay.as720518.workers.dev/";
const RELAY_FETCH_TIMEOUT_MS = 2500;
const MEMO_TTL_MS = 60 * 1000;
const MEMO_TTL_FAIL_MS = 10 * 1000;
const SITE_NAME = "阿男 GEO 實戰工坊";
const AUTHOR_NAME = "阿男";
const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/og-geo-20261229.jpg`;
const DEFAULT_OG_ALT = "讓搜尋助理找得到你的店。陽光下，花店老闆在一盆玫瑰後微笑迎客。";

export const ARTICLE_CATEGORIES = [
  { key: "website", label: "官網改造" },
  { key: "google-business", label: "Google 商家" },
  { key: "ai-search", label: "AI 搜尋" },
  { key: "case-study", label: "實戰案例" },
];
const CATEGORY_BY_KEY = Object.fromEntries(ARTICLE_CATEGORIES.map((c) => [c.key, c]));

// 判斷順序：實戰案例 → Google 商家 → AI 搜尋 → 官網改造；標題先比，標題比不出來再看內文
const CATEGORY_RULES = [
  ["case-study", /案例|實錄|破案|個案|客戶故事|前後對比/],
  ["google-business", /google\s*商家|商家檔案|google\s*地圖|google\s*maps|地圖排名|\bgbp\b|google\s*評論/i],
  ["ai-search", /\bai\b|chatgpt|gemini|perplexity|copilot|\bgeo\b|geo|ai\s*搜尋|生成式/i],
  ["website", /官網|網站|網頁|改版|架站|首頁|落地頁/],
];

// 相關方案的三題快答（首頁 #services 內的錨點）
const PLAN_FAQ3 = {
  "full-geo": { href: "/#faq3-full-geo-title", label: "全代操＋GEO・三題快答" },
  semi: { href: "/#faq3-semi-title", label: "半代操・三題快答" },
  "entry-audit": { href: "/#faq3-entry-audit-title", label: "GEO 健檢・三題快答" },
  self: { href: "/#faq3-self-title", label: "自助版・三題快答" },
};
const CATEGORY_PLANS = {
  website: ["full-geo", "entry-audit", "semi", "self"],
  "google-business": ["semi", "entry-audit", "full-geo", "self"],
  "ai-search": ["entry-audit", "full-geo", "self", "semi"],
  "case-study": ["entry-audit", "full-geo", "semi", "self"],
};

/* ---------------- 小工具 ---------------- */

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripControlChars(value) {
  let out = "";
  const str = String(value ?? "");
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20) out += str[i];
  }
  return out;
}

function escapeXml(value) {
  return escapeHtml(stripControlChars(value));
}

function sanitizeHttpUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function toMs(iso) {
  const ms = Date.parse(String(iso ?? ""));
  return Number.isFinite(ms) ? ms : 0;
}

export function formatTaipeiDate(isoValue) {
  const ms = toMs(isoValue);
  if (!ms) return "";
  const t = new Date(ms + 8 * 60 * 60 * 1000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

function flatText(value) {
  return stripControlChars(value).replace(/\s+/g, " ").trim();
}

function excerpt(value, max) {
  const chars = Array.from(flatText(value));
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, max).join("").trim()}…`;
}

function jsonLdScript(obj) {
  const json = JSON.stringify(obj, null, 2).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<script type="application/ld+json">${json}</script>`;
}

/* ---------------- slug 與分類 ---------------- */

function shortIdOf(id) {
  const clean = String(id ?? "").replace(/^prm_/i, "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  return clean.slice(0, 8) || "post";
}

export function articleSlug(item) {
  const title = publicName(stripControlChars(item?.title ?? ""));
  let base = title
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  base = Array.from(base).slice(0, 40).join("").replace(/-+$/g, "");
  return `${base || "article"}-${shortIdOf(item?.id)}`;
}

export function categorizeArticle(item) {
  const title = String(item?.title ?? "");
  const summary = String(item?.summary ?? "");
  for (const text of [title, summary]) {
    for (const [key, re] of CATEGORY_RULES) {
      if (re.test(text)) return key;
    }
  }
  return "ai-search";
}

export function articlePath(article) {
  return `/articles/${encodeURIComponent(article.slug)}/`;
}

export function articleUrl(article) {
  return `${SITE_ORIGIN}${articlePath(article)}`;
}

function normalizeArticle(raw, idx) {
  if (!raw || typeof raw !== "object") return null;
  const title = stripControlChars(raw.title ?? "").trim().slice(0, 180);
  const summary = stripControlChars(raw.summary ?? "").trim().slice(0, 20000);
  if (!title && !summary) return null;
  const id = stripControlChars(raw.id ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || `item_${idx + 1}`;
  const publishedAt = stripControlChars(raw.published_at || raw.updated_at || "").trim();
  const updatedAt = stripControlChars(raw.updated_at || raw.published_at || "").trim();
  const article = {
    id,
    shortId: shortIdOf(id),
    title: title || "最新實戰動態",
    summary,
    priceSummary: stripControlChars(raw.price_summary ?? "").trim().slice(0, 120),
    imageUrl: sanitizeHttpUrl(raw.image_url),
    threadsPermalink: sanitizeHttpUrl(raw.threads_permalink),
    publishedAt,
    updatedAt,
  };
  article.slug = articleSlug(article);
  article.category = categorizeArticle(article);
  return article;
}

// 在存檔流程之後建立公開副本。含本名的外部網址不能自行改指別處。
function publicArticle(article) {
  return {
    ...article,
    title: publicName(article.title),
    summary: publicName(article.summary),
    priceSummary: publicName(article.priceSummary),
    imageUrl: publicName(article.imageUrl) === article.imageUrl ? article.imageUrl : "",
    threadsPermalink: publicName(article.threadsPermalink) === article.threadsPermalink ? article.threadsPermalink : "",
    publishedAt: publicName(article.publishedAt),
    updatedAt: publicName(article.updatedAt),
  };
}

function sortArticles(list) {
  return list.sort((a, b) => toMs(b.publishedAt) - toMs(a.publishedAt) || (a.id < b.id ? 1 : -1));
}

/* ---------------- 資料：relay ＋ D1 存檔 ---------------- */

const memo = { at: 0, ttl: 0, list: null, pending: null, syncedSig: "" };
const readyDbs = new WeakSet();

export function resetArticlesCache() {
  memo.at = 0;
  memo.ttl = 0;
  memo.list = null;
  memo.pending = null;
  memo.syncedSig = "";
}

async function fetchRelayRaw(env) {
  const customUrl = typeof env?.RELAY_PROMOTIONS_URL === "string" ? env.RELAY_PROMOTIONS_URL.trim() : "";
  const base = customUrl || DEFAULT_RELAY_PROMOTIONS_URL;
  if (!sanitizeHttpUrl(base)) return { ok: false, items: [] };
  const withLimit = new URL(base);
  withLimit.searchParams.set("limit", String(RELAY_ARTICLES_LIMIT));
  const endpoints = [withLimit.toString()];
  if (!customUrl && endpoints[0].startsWith("https://relay.anangeo.com/")) {
    endpoints.push(endpoints[0].replace("https://relay.anangeo.com/", RELAY_FALLBACK_HOST));
  }
  for (const target of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RELAY_FETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(target, { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal });
      if (!resp.ok) continue;
      const data = await resp.json();
      if (!data || !Array.isArray(data.promotions)) continue;
      return { ok: true, items: data.promotions.slice(0, RELAY_ARTICLES_LIMIT) };
    } catch {
      // 改試備援網址
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, items: [] };
}

async function ensureArchiveTable(db) {
  if (readyDbs.has(db)) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS geo_articles (id TEXT PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', price_summary TEXT NOT NULL DEFAULT '', image_url TEXT, threads_permalink TEXT, published_at TEXT, updated_at TEXT, removed INTEGER NOT NULL DEFAULT 0, synced_at TEXT)"
    )
    .run();
  readyDbs.add(db);
}

async function readArchive(db) {
  const res = await db
    .prepare(
      "SELECT id, title, summary, price_summary, image_url, threads_permalink, published_at, updated_at FROM geo_articles WHERE removed = 0 ORDER BY published_at DESC LIMIT 2000"
    )
    .all();
  return res?.results || [];
}

async function writeArchive(db, liveRaw, removeIds) {
  const now = new Date().toISOString();
  const stmts = [];
  for (const r of liveRaw) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO geo_articles (id, title, summary, price_summary, image_url, threads_permalink, published_at, updated_at, removed, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, summary = excluded.summary, price_summary = excluded.price_summary,
             image_url = excluded.image_url, threads_permalink = excluded.threads_permalink, published_at = excluded.published_at,
             updated_at = excluded.updated_at, removed = 0, synced_at = excluded.synced_at
           WHERE geo_articles.removed = 1 OR geo_articles.updated_at IS NOT excluded.updated_at OR geo_articles.title IS NOT excluded.title
             OR geo_articles.summary IS NOT excluded.summary OR geo_articles.image_url IS NOT excluded.image_url
             OR geo_articles.threads_permalink IS NOT excluded.threads_permalink OR geo_articles.price_summary IS NOT excluded.price_summary`
        )
        .bind(r.id, r.title, r.summary, r.price_summary, r.image_url || null, r.threads_permalink || null, r.published_at, r.updated_at, now)
    );
  }
  for (const id of removeIds) {
    stmts.push(db.prepare("UPDATE geo_articles SET removed = 1, synced_at = ? WHERE id = ?").bind(now, id));
  }
  if (stmts.length) await db.batch(stmts);
}

function toArchiveRow(a) {
  return {
    id: a.id,
    title: a.title,
    summary: a.summary,
    price_summary: a.priceSummary,
    image_url: a.imageUrl,
    threads_permalink: a.threadsPermalink,
    published_at: a.publishedAt,
    updated_at: a.updatedAt,
  };
}

// geo-daily-1：IndexNow（Bing、Yandex、Naver、Seznam 共用）。金鑰檔在網站根目錄 <金鑰>.txt（scripts/indexnow-submit.mjs 同一把）
const INDEXNOW_ENDPOINT = "https://api.indexnow.org/IndexNow";
const INDEXNOW_DEFAULT_KEY = "a7c4e91b3f824d60b51e8a2c9d407f31";
const INDEXNOW_FRESH_MS = 48 * 60 * 60 * 1000;

async function pingIndexNow(env, urls) {
  const key = /^[0-9a-f]{32}$/.test(String(env?.INDEXNOW_KEY || "")) ? env.INDEXNOW_KEY : INDEXNOW_DEFAULT_KEY;
  const host = new URL(SITE_ORIGIN).host;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation: `${SITE_ORIGIN}/${key}.txt`, urlList: [...new Set(urls)].slice(0, 100) }),
      signal: controller.signal,
    });
    console.log(JSON.stringify({ event: "geo_articles_indexnow", status: resp.status, count: urls.length }));
  } catch (err) {
    console.error(JSON.stringify({ event: "geo_articles_indexnow_failed", error: String(err?.message || err).slice(0, 120) }));
  } finally {
    clearTimeout(timer);
  }
}

async function buildArticleList(env, ctx) {
  const relay = await fetchRelayRaw(env);
  const live = [];
  const seen = new Set();
  relay.items.forEach((raw, i) => {
    const a = normalizeArticle(raw, i);
    if (a && !seen.has(a.id)) {
      seen.add(a.id);
      live.push(a);
    }
  });

  const db = env?.DB && typeof env.DB.prepare === "function" ? env.DB : null;
  if (!db) return { ok: relay.ok, list: sortArticles(live) };

  let archive = [];
  try {
    await ensureArchiveTable(db);
    archive = await readArchive(db);
  } catch (err) {
    console.error(JSON.stringify({ event: "geo_articles_archive_read_failed", error: String(err?.message || err).slice(0, 200) }));
    return { ok: relay.ok, list: sortArticles(live) };
  }
  const archived = archive.map((r, i) => normalizeArticle(r, i)).filter(Boolean);

  if (!relay.ok) {
    return { ok: false, list: sortArticles(archived) };
  }

  const complete = relay.items.length < RELAY_ARTICLES_LIMIT;
  const oldestLiveMs = live.length ? Math.min(...live.map((a) => toMs(a.publishedAt))) : Infinity;
  const kept = [];
  const removeIds = [];
  for (const a of archived) {
    if (seen.has(a.id)) continue;
    if (!complete && toMs(a.publishedAt) < oldestLiveMs) kept.push(a);
    else removeIds.push(a.id);
  }

  // geo-daily-1：存檔裡還沒有、48 小時內發布的新文章 → 通知搜尋引擎（IndexNow）一次
  const archivedIds = new Set(archived.map((a) => a.id));
  const fresh = live.filter((a) => !archivedIds.has(a.id) && Date.now() - toMs(a.publishedAt) < INDEXNOW_FRESH_MS);
  if (fresh.length && String(env?.INDEXNOW_AUTO ?? "").trim().toLowerCase() !== "false") {
    const ping = pingIndexNow(env, [`${SITE_ORIGIN}/articles/`, ...fresh.map(articleUrl)]);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(ping);
    else await ping;
  }

  const sig = `${live.map((a) => `${a.id}@${a.updatedAt}#${a.title.length}:${a.summary.length}`).join("|")}::${removeIds.join(",")}`;
  if (sig !== memo.syncedSig) {
    const job = writeArchive(db, live.map(toArchiveRow), removeIds)
      .then(() => {
        memo.syncedSig = sig;
      })
      .catch((err) => {
        console.error(JSON.stringify({ event: "geo_articles_archive_write_failed", error: String(err?.message || err).slice(0, 200) }));
      });
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(job);
    else await job;
  }

  return { ok: true, list: sortArticles([...live, ...kept]) };
}

/** 取得全部文章（新 → 舊）；同一個 Worker 執行個體 60 秒內共用結果 */
export async function loadArticles(env, ctx) {
  const now = Date.now();
  if (memo.list && now - memo.at < memo.ttl) return memo.list;
  if (memo.pending) return memo.pending;
  memo.pending = buildArticleList(env, ctx)
    .then(({ ok, list }) => {
      memo.list = list.map(publicArticle);
      memo.at = Date.now();
      memo.ttl = ok ? MEMO_TTL_MS : MEMO_TTL_FAIL_MS;
      return memo.list;
    })
    .catch(() => [])
    .finally(() => {
      memo.pending = null;
    });
  return memo.pending;
}

/* ---------------- 頁面外框 ---------------- */

const HEADER_HTML = `  <a class="skip-link" href="#main">跳到主要內容</a>

  <header class="site-header">
    <div class="container header-inner">
      <a class="brand-lockup" href="/" aria-label="返回阿男 GEO 實戰工坊首頁">
        <span class="brand-mark" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 34 34" fill="none">
            <rect x="1.5" y="1.5" width="31" height="31" rx="8" stroke="#D9A74A" stroke-width="1.6"/>
            <path d="M9 22.5L14.2 11.5L18.5 19.5L22 14.2L25.5 22.5" stroke="#ECF1F6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="25.5" cy="10.5" r="2.5" fill="#34B399"/>
          </svg>
        </span>
        <span class="brand-text">
          <strong>阿男 GEO 實戰工坊</strong>
          <small>1,298 筆實測證據</small>
        </span>
      </a>

      <button class="nav-toggle" id="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">選單</button>

      <nav class="site-nav" id="site-nav" aria-label="主要導覽">
        <a href="/#live-check">免費看網站分數</a>
        <a href="/articles/">實戰文章</a>
        <a href="/#guides">實戰教學</a>
        <a href="/enterprise/">企業專頁</a>
        <a href="/about/">關於阿男</a>
        <a href="/faq/">常見問答</a>
        <a class="nav-cta" href="/#contact">預約 GEO 健檢</a>
      </nav>
    </div>
  </header>`;

// geo-footer-1：頁尾只留品牌、白話一句、官方 LINE、三個連結，最後一行小字「最後更新｜開源授權（MIT LICENSE）」
const footerHtml = (updated) => `  <footer class="site-footer">
    <div class="container footer-inner">
      <div>
        <strong class="footer-brand">阿男 GEO 實戰工坊</strong>
        <p class="footer-note">
          幫店家檢查 AI 會不會推薦你，並一起修好。與創辦人的客製歌曲品牌
          <a href="https://www.cccnan.art/work/" target="_blank" rel="noopener noreferrer">阿男音樂（cccnan.art）</a>分開營運。
        </p>
        <p class="footer-updated">官方 LINE：@954pwtpz</p>
        <p class="footer-updated"><a href="https://line.me/R/ti/p/@954pwtpz" target="_blank" rel="noopener noreferrer">看到寫錯的地方，請用 LINE 告訴我</a></p>
      </div>
      <nav class="footer-links" aria-label="頁尾連結">
        <a href="/">首頁</a>
        <a href="/faq/">常見問答</a>
        <a href="/guides/why-ai-misses-your-site/">實戰教學</a>
        <a href="/wallet/?from=footer#voucher" rel="nofollow">兌換體驗券</a>
        <a href="/terms/">服務條款</a>
      </nav>
    </div>
    <div class="container">
      <p class="footer-legal">最後更新：${escapeHtml(updated)} ｜ <a href="/LICENSE" rel="license nofollow">開源授權</a></p>
    </div>
  </footer>
  <script>
    (function () {
      var btn = document.getElementById("nav-toggle");
      var nav = document.getElementById("site-nav");
      if (btn && nav) {
        btn.addEventListener("click", function () {
          var open = nav.classList.toggle("is-open");
          btn.setAttribute("aria-expanded", String(open));
        });
      }
    })();
  </script>`;

function renderShell({ title, description, canonical, ogType = "website", ogImage = DEFAULT_OG_IMAGE, extraHead = "", jsonLd, body, noindex = false, updated = formatTaipeiDate(new Date().toISOString()) }) {
  const isDefaultImage = ogImage === DEFAULT_OG_IMAGE;
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="robots" content="${noindex ? "noindex, follow" : "index, follow, max-image-preview:large"}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="alternate icon" href="/favicon.ico">
  <link rel="alternate" type="application/rss+xml" title="阿男 GEO 實戰工坊 RSS" href="https://anangeo.com/rss.xml">
  <meta property="og:type" content="${ogType}">
  <meta property="og:locale" content="zh_TW">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:title" content="${escapeHtml(title.replace(/｜阿男 GEO 實戰工坊$/, ""))}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${escapeHtml(ogImage)}">${isDefaultImage ? `
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${DEFAULT_OG_ALT}">` : ""}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(ogImage)}">${isDefaultImage ? `
  <meta name="twitter:image:alt" content="${DEFAULT_OG_ALT}">` : ""}
${extraHead}  <link rel="stylesheet" href="/styles.css">
  <script src="/share-panel.js" defer></script>
  ${jsonLdScript(jsonLd)}
</head>
<body class="articles-page">
${HEADER_HTML}

  <main id="main">
${body}
  </main>

${footerHtml(updated)}
</body>
</html>
`;
}

const ORG_NODE = {
  "@type": "Organization",
  "@id": `${SITE_ORIGIN}/#organization`,
  name: SITE_NAME,
  url: `${SITE_ORIGIN}/`,
  logo: DEFAULT_OG_IMAGE,
};
const AUTHOR_NODE = {
  "@type": "Person",
  "@id": `${SITE_ORIGIN}/#founder`,
  name: AUTHOR_NAME,
  // geo15-an-08：作者實體連到 /about/ 作者頁，不只連首頁
  url: `${SITE_ORIGIN}/about/`,
  sameAs: ["https://www.threads.com/@cccnan.music", "https://youtube.com/@as720518"],
};

// geo15-an-08：每篇文章文末的作者框，連到 /about/ 作者頁
const AUTHOR_BOX_HTML = `      <aside class="article-author" aria-label="關於作者">
        <p class="article-author-kicker">ABOUT THE AUTHOR・關於作者</p>
        <p class="article-author-name">${AUTHOR_NAME}</p>
        <p class="article-author-bio">阿男獨立經營「阿男 GEO 實戰工坊」。他先用自己的品牌「阿男音樂」做公開實測，截至 2026-11-24 累積 1,298 筆跨平台實測原答，再把同一套可查證的方法用在台灣實體店與品牌的官網上。</p>
        <a class="article-author-link" href="/about/">看阿男的完整介紹與實測來源 →</a>
      </aside>`;

/* ---------------- 卡片 ---------------- */

function renderCardMedia(article) {
  if (article.imageUrl) {
    return `<div class="article-card-media"><img src="${escapeHtml(article.imageUrl)}" alt="${escapeHtml(article.title)}" loading="lazy" decoding="async"></div>`;
  }
  const cat = CATEGORY_BY_KEY[article.category];
  return `<div class="article-card-media article-card-media-fallback" aria-hidden="true"><span class="article-fallback-kicker">ANANGEO JOURNAL</span><strong>${escapeHtml(cat?.label || "實戰筆記")}</strong><span class="article-fallback-date">${escapeHtml(formatTaipeiDate(article.publishedAt) || "最新發布")}</span></div>`;
}

export function renderArticleCard(article, { headingTag = "h2", extraClass = "" } = {}) {
  const cat = CATEGORY_BY_KEY[article.category];
  const date = formatTaipeiDate(article.publishedAt);
  return [
    `<article class="article-card${extraClass ? ` ${extraClass}` : ""}" data-article-card="true" data-article-category="${escapeHtml(article.category)}">`,
    `<a class="article-card-link" href="${articlePath(article)}">`,
    renderCardMedia(article),
    `<div class="article-card-body">`,
    `<div class="article-card-meta"><span class="article-cat-chip">${escapeHtml(cat?.label || "實戰筆記")}</span>${date ? `<time datetime="${escapeHtml(date)}">${escapeHtml(date)}</time>` : ""}</div>`,
    `<${headingTag} class="article-card-title">${escapeHtml(article.title)}</${headingTag}>`,
    article.summary ? `<p class="article-card-excerpt">${escapeHtml(excerpt(article.summary, 72))}</p>` : "",
    `<span class="article-card-more">閱讀全文 →</span>`,
    `</div>`,
    `</a>`,
    `</article>`,
  ].join("");
}

/* ---------------- 首頁：最新 3 篇 ---------------- */

export function renderHomeLatestSection(articles) {
  const latest = articles.slice(0, HOME_LATEST_COUNT);
  if (!latest.length) return "";
  return [
    `<section class="section relay-updates-section home-articles-section" id="relay-updates" aria-label="最新文章">`,
    `      <div class="container">`,
    `        <div class="relay-updates-head">`,
    `          <div>`,
    `            <p class="eyebrow">EDITORIAL JOURNAL・最新文章</p>`,
    `            <h2>最新實戰文章</h2>`,
    `            <p class="section-lede">阿男同步發布的實戰筆記，每篇都有自己的網頁，點進去就能完整閱讀。</p>`,
    `          </div>`,
    `          <span class="pill pill-teal">共 ${articles.length} 篇文章</span>`,
    `        </div>`,
    `        <div class="home-articles-grid">`,
    ...latest.map((a) => `          ${renderArticleCard(a, { headingTag: "h3", extraClass: "relay-update-card" })}`),
    `        </div>`,
    `        <div class="home-articles-more"><a class="btn btn-secondary" href="/articles/">看全部文章 →</a></div>`,
    `      </div>`,
    `    </section>`,
  ].join("\n");
}

/* ---------------- 單篇 ---------------- */

// geo-daily-1：每日自動文章用「## 小標」分段、最後「## 常見問題」放 Q：／A：
const FAQ_HEADING_RE = /^##\s*(常見問題|FAQ)\s*$/i;
const FAQ_Q_RE = /^Q[：:]\s*/;
const FAQ_A_RE = /^A[：:]\s*/;

/** 從正文抓出「## 常見問題」裡的問答（給 FAQPage 結構化資料）。 */
export function extractFaq(text) {
  const lines = stripControlChars(text).replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => FAQ_HEADING_RE.test(l));
  if (start < 0) return [];
  const out = [];
  let cur = null;
  for (const l of lines.slice(start + 1)) {
    if (/^##\s/.test(l)) break;
    if (FAQ_Q_RE.test(l)) {
      cur = { q: l.replace(FAQ_Q_RE, "").trim(), a: "" };
      out.push(cur);
    } else if (FAQ_A_RE.test(l) && cur) {
      cur.a = l.replace(FAQ_A_RE, "").trim();
    } else if (l && cur && cur.a) {
      cur.a += `\n${l}`;
    }
  }
  return out.filter((f) => f.q && f.a).slice(0, 10);
}

function stripMarkdownMarks(text) {
  return String(text ?? "").replace(/^#{2,3}\s*/gm, "").replace(/^[QA][：:]\s*/gm, "");
}

function renderProse(text) {
  const blocks = stripControlChars(text).replace(/\r\n?/g, "\n").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return blocks
    .map((block) => {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length && /^###?\s/.test(lines[0])) {
        const tag = /^###\s/.test(lines[0]) ? "h3" : "h2";
        const head = `<${tag} class="article-subhead">${escapeHtml(lines[0].replace(/^###?\s*/, ""))}</${tag}>`;
        const rest = lines.slice(1);
        return rest.length ? `${head}\n<p>${rest.map(escapeHtml).join("<br>")}</p>` : head;
      }
      if (lines.length && FAQ_Q_RE.test(lines[0])) {
        const q = lines[0].replace(FAQ_Q_RE, "");
        const a = lines.slice(1).map((l) => l.replace(FAQ_A_RE, ""));
        return `<h3 class="article-faq-q">${escapeHtml(q)}</h3>${a.length ? `\n<p class="article-faq-a">${a.map(escapeHtml).join("<br>")}</p>` : ""}`;
      }
      if (lines.length && lines.every((l) => /^\d+[.、)）]\s*/.test(l))) {
        return `<ol>${lines.map((l) => `<li>${escapeHtml(l.replace(/^\d+[.、)）]\s*/, ""))}</li>`).join("")}</ol>`;
      }
      if (lines.length && lines.every((l) => /^[-•・*]\s*/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${escapeHtml(l.replace(/^[-•・*]\s*/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p>${lines.map(escapeHtml).join("<br>")}</p>`;
    })
    .join("\n");
}

function renderArticlePage(article, all) {
  const url = articleUrl(article);
  const cat = CATEGORY_BY_KEY[article.category];
  const pubDate = formatTaipeiDate(article.publishedAt);
  const modDate = formatTaipeiDate(article.updatedAt);
  const description = excerpt(stripMarkdownMarks(article.summary) || article.title, 110);
  const image = article.imageUrl || DEFAULT_OG_IMAGE;
  const faqItems = extractFaq(article.summary);

  const plans = (CATEGORY_PLANS[article.category] || CATEGORY_PLANS["ai-search"]).map((k) => PLAN_FAQ3[k]);
  const related = [
    ...all.filter((a) => a.id !== article.id && a.category === article.category),
    ...all.filter((a) => a.id !== article.id && a.category !== article.category),
  ].slice(0, 3);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        "@id": `${url}#article`,
        headline: article.title,
        description,
        url,
        mainEntityOfPage: url,
        image,
        inLanguage: "zh-Hant",
        articleSection: cat?.label || "實戰筆記",
        datePublished: article.publishedAt,
        dateModified: article.updatedAt || article.publishedAt,
        author: AUTHOR_NODE,
        publisher: ORG_NODE,
        isPartOf: { "@type": "Blog", "@id": `${SITE_ORIGIN}/articles/#blog`, name: "阿男實戰筆記", url: `${SITE_ORIGIN}/articles/` },
        breadcrumb: { "@id": `${url}#breadcrumb` },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "首頁", item: `${SITE_ORIGIN}/` },
          { "@type": "ListItem", position: 2, name: "全部文章", item: `${SITE_ORIGIN}/articles/` },
          { "@type": "ListItem", position: 3, name: article.title, item: url },
        ],
      },
      // geo-daily-1：正文有「## 常見問題」就加 FAQPage
      ...(faqItems.length
        ? [
            {
              "@type": "FAQPage",
              "@id": `${url}#faq`,
              inLanguage: "zh-Hant",
              mainEntity: faqItems.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
            },
          ]
        : []),
    ],
  };

  const extraHead = [
    article.publishedAt ? `  <meta property="article:published_time" content="${escapeHtml(article.publishedAt)}">\n` : "",
    article.updatedAt ? `  <meta property="article:modified_time" content="${escapeHtml(article.updatedAt)}">\n` : "",
    `  <meta property="article:section" content="${escapeHtml(cat?.label || "實戰筆記")}">\n`,
    `  <meta property="article:author" content="${AUTHOR_NAME}">\n`,
  ].join("");

  const body = `    <div class="container article-container">
      <ol class="breadcrumb" aria-label="麵包屑導覽">
        <li><a href="/">首頁</a></li>
        <li class="breadcrumb-sep" aria-hidden="true">/</li>
        <li><a href="/articles/">實戰筆記</a></li>
        <li class="breadcrumb-sep" aria-hidden="true">/</li>
        <li aria-current="page">${escapeHtml(article.title)}</li>
      </ol>

      <article class="article-single">
        <header class="article-head">
          <div class="article-meta">
            <a class="article-cat-chip" href="/articles/category/${escapeHtml(article.category)}/">${escapeHtml(cat?.label || "實戰筆記")}</a>
            ${pubDate ? `<span>發布 <time datetime="${escapeHtml(article.publishedAt)}">${escapeHtml(pubDate)}</time></span>` : ""}
            ${modDate && modDate !== pubDate ? `<span>更新 <time datetime="${escapeHtml(article.updatedAt)}">${escapeHtml(modDate)}</time></span>` : ""}
            <span>作者 <a href="/about/">${AUTHOR_NAME}</a></span>
          </div>
          <h1 class="article-title">${escapeHtml(article.title)}</h1>
          ${article.priceSummary ? `<p class="article-tag-line">${escapeHtml(article.priceSummary)}</p>` : ""}
        </header>
        ${article.imageUrl ? `<figure class="article-figure"><img src="${escapeHtml(article.imageUrl)}" alt="${escapeHtml(article.title)}" decoding="async"></figure>` : ""}
        <div class="article-prose">
${renderProse(article.summary)}
        </div>
        ${article.threadsPermalink ? `<p class="article-threads"><a href="${escapeHtml(article.threadsPermalink)}" target="_blank" rel="noopener noreferrer">這篇也發在 Threads，去那裡留言 →</a></p>` : ""}
      </article>

      <div data-share-end></div>

${AUTHOR_BOX_HTML}

      <aside class="article-next" aria-label="相關方案與免費看網站分數">
        <h2>想知道哪個方案適合你？先看三題快答</h2>
        <ul class="article-faq3-links">
${plans.map((p, i) => `          <li><a class="article-faq3-link${i === 0 ? " is-primary" : ""}" href="${p.href}">${escapeHtml(p.label)} →</a>${i === 0 ? '<span class="article-faq3-hint">跟這篇最相關</span>' : ""}</li>`).join("\n")}
        </ul>
        <div class="article-cta">
          <p>不確定 AI 讀不讀得懂你的網站？輸入網址，10 秒看結果，不用留資料。</p>
          <a class="btn btn-primary article-cta-btn" href="/#live-check">免費看網站分數 →</a>
        </div>
      </aside>

${
  related.length
    ? `      <section class="article-related" aria-label="延伸閱讀">
        <h2>延伸閱讀</h2>
        <div class="articles-grid articles-grid-related">
${related.map((a) => `          ${renderArticleCard(a, { headingTag: "h3" })}`).join("\n")}
        </div>
      </section>
`
    : ""
}
      <nav class="article-back" aria-label="繼續閱讀">
        <a href="/articles/">← 回實戰筆記</a>　<a href="/guides/">看實用文章 →</a>
      </nav>
    </div>`;

  return renderShell({
    title: `${article.title}｜${SITE_NAME}`,
    description,
    canonical: url,
    ogType: "article",
    ogImage: image,
    extraHead,
    jsonLd,
    body,
    updated: formatTaipeiDate(article.updatedAt) || formatTaipeiDate(article.publishedAt) || undefined,
  });
}

/* ---------------- 列表 ---------------- */

function listBasePath(categoryKey) {
  return categoryKey ? `/articles/category/${categoryKey}/` : "/articles/";
}

function pagePath(categoryKey, page) {
  const base = listBasePath(categoryKey);
  return page <= 1 ? base : `${base}page/${page}/`;
}

function renderPagination(categoryKey, page, totalPages) {
  if (totalPages <= 1) return "";
  const items = [];
  if (page > 1) items.push(`<a class="pager-prev" href="${pagePath(categoryKey, page - 1)}" rel="prev">← 上一頁</a>`);
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === page) items.push(`<span class="pager-num is-current" aria-current="page">${p}</span>`);
    else items.push(`<a class="pager-num" href="${pagePath(categoryKey, p)}">${p}</a>`);
  }
  if (page < totalPages) items.push(`<a class="pager-next" href="${pagePath(categoryKey, page + 1)}" rel="next">下一頁 →</a>`);
  return `<nav class="articles-pager" aria-label="文章分頁">${items.join("")}</nav>`;
}

function renderListPage(all, categoryKey, page) {
  const cat = categoryKey ? CATEGORY_BY_KEY[categoryKey] : null;
  const list = cat ? all.filter((a) => a.category === categoryKey) : all;
  const totalPages = Math.max(1, Math.ceil(list.length / ARTICLES_PER_PAGE));
  if (page > totalPages) return null;
  const pageItems = list.slice((page - 1) * ARTICLES_PER_PAGE, page * ARTICLES_PER_PAGE);
  const canonical = `${SITE_ORIGIN}${pagePath(categoryKey, page)}`;
  const pageSuffix = page > 1 ? `（第 ${page} 頁）` : "";
  const heading = cat ? `${cat.label}文章` : "實戰筆記";
  const title = `${heading}${pageSuffix}｜${SITE_NAME}`;
  // 本次只改畫面與分享文案，保留既有 CollectionPage 的名稱和介紹。
  const schemaDescription = cat
    ? `阿男 GEO 實戰工坊「${cat.label}」分類的實戰筆記，共 ${list.length} 篇${pageSuffix}，白話講解老闆做得到的做法。`
    : `阿男 GEO 實戰工坊的全部實戰筆記，共 ${list.length} 篇${pageSuffix}：官網改造、Google 商家、AI 搜尋與實戰案例。`;

  const description = cat ? schemaDescription : `阿男的實戰筆記${pageSuffix}，聊官網改造、Google 商家和 AI 搜尋。`;

  const counts = Object.fromEntries(ARTICLE_CATEGORIES.map((c) => [c.key, all.filter((a) => a.category === c.key).length]));
  const chips = [
    `<a class="articles-filter-chip${!cat ? " is-active" : ""}" href="/articles/"${!cat ? ' aria-current="page"' : ""}>全部 <span>${all.length}</span></a>`,
    ...ARTICLE_CATEGORIES.map(
      (c) =>
        `<a class="articles-filter-chip${categoryKey === c.key ? " is-active" : ""}" href="/articles/category/${c.key}/"${categoryKey === c.key ? ' aria-current="page"' : ""}>${escapeHtml(c.label)} <span>${counts[c.key]}</span></a>`
    ),
  ].join("");

  const extraHead = [
    page > 1 ? `  <link rel="prev" href="${SITE_ORIGIN}${pagePath(categoryKey, page - 1)}">\n` : "",
    page < totalPages ? `  <link rel="next" href="${SITE_ORIGIN}${pagePath(categoryKey, page + 1)}">\n` : "",
  ].join("");

  const crumbs = [
    { "@type": "ListItem", position: 1, name: "首頁", item: `${SITE_ORIGIN}/` },
    { "@type": "ListItem", position: 2, name: "全部文章", item: `${SITE_ORIGIN}/articles/` },
  ];
  if (cat) crumbs.push({ "@type": "ListItem", position: 3, name: cat.label, item: `${SITE_ORIGIN}/articles/category/${cat.key}/` });

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${canonical}#page`,
        url: canonical,
        name: cat ? title : `全部文章${pageSuffix}｜${SITE_NAME}`,
        description: schemaDescription,
        inLanguage: "zh-Hant",
        isPartOf: { "@type": "Blog", "@id": `${SITE_ORIGIN}/articles/#blog`, name: "阿男實戰筆記", url: `${SITE_ORIGIN}/articles/`, publisher: { "@id": `${SITE_ORIGIN}/#organization` } },
        breadcrumb: { "@id": `${canonical}#breadcrumb` },
        mainEntity: {
          "@type": "ItemList",
          itemListElement: pageItems.map((a, i) => ({
            "@type": "ListItem",
            position: (page - 1) * ARTICLES_PER_PAGE + i + 1,
            url: articleUrl(a),
            name: a.title,
          })),
        },
      },
      { "@type": "BreadcrumbList", "@id": `${canonical}#breadcrumb`, itemListElement: crumbs },
    ],
  };

  const crumbHtml = cat
    ? `<li><a href="/">首頁</a></li><li class="breadcrumb-sep" aria-hidden="true">/</li><li><a href="/articles/">實戰筆記</a></li><li class="breadcrumb-sep" aria-hidden="true">/</li><li aria-current="page">${escapeHtml(cat.label)}</li>`
    : `<li><a href="/">首頁</a></li><li class="breadcrumb-sep" aria-hidden="true">/</li><li aria-current="page">實戰筆記</li>`;

  const body = `    <div class="container articles-container">
      <ol class="breadcrumb" aria-label="麵包屑導覽">${crumbHtml}</ol>
      <header class="articles-head">
        <p class="eyebrow">EDITORIAL JOURNAL</p>
        <h1>${escapeHtml(heading)}${escapeHtml(pageSuffix)}</h1>
        <p class="subpage-lead">筆記按日期排，想查 AI 為什麼報錯價錢，可以到實用文章按問題找。</p>
        <a class="btn btn-secondary" href="/guides/">看實用文章 →</a>
      </header>
      <nav class="articles-filter" aria-label="文章分類">${chips}</nav>
${
  pageItems.length
    ? `      <div class="articles-grid">\n${pageItems.map((a) => `        ${renderArticleCard(a)}`).join("\n")}\n      </div>`
    : all.length
      ? `      <p class="articles-empty">這個分類還沒有筆記，可以看看<a href="/articles/">其他分類的筆記</a>。</p>`
      : `      <p class="articles-empty">目前沒有筆記可以顯示，晚點再來看看。</p>`
}
      ${renderPagination(categoryKey, page, totalPages)}
      <div class="article-cta articles-list-cta">
        <p>想知道 AI 讀不讀得懂你的網站？輸入網址，10 秒看結果。</p>
        <a class="btn btn-primary" href="/#live-check">免費看網站分數 →</a>
      </div>
    </div>`;

  return renderShell({ title, description, canonical, extraHead, jsonLd, body, noindex: pageItems.length === 0 });
}

function renderNotFound() {
  const body = `    <div class="container articles-container">
      <header class="articles-head">
        <h1>找不到這篇文章</h1>
        <p class="section-lede">文章可能已經下架或網址打錯了。</p>
      </header>
      <p><a class="btn btn-primary" href="/articles/">看實戰筆記 →</a> <a class="btn btn-secondary" href="/guides/">看實用文章 →</a></p>
    </div>`;
  return renderShell({
    title: `找不到這篇文章｜${SITE_NAME}`,
    description: "找不到這篇文章，可以看實戰筆記或實用文章。",
    canonical: `${SITE_ORIGIN}/articles/`,
    jsonLd: { "@context": "https://schema.org", "@type": "WebPage", name: "找不到這篇文章" },
    body,
    noindex: true,
  });
}

/* ---------------- 路由 ---------------- */

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=60" : "public, max-age=30",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function redirect(location) {
  return new Response(null, { status: 301, headers: { Location: publicName(location), "Cache-Control": "public, max-age=300" } });
}

/** 處理 /articles 與 /articles/* ；其他路徑回 null */
export async function handleArticlesRequest(request, env, ctx) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (p !== "/articles" && !p.startsWith("/articles/")) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (!p.endsWith("/")) return redirect(`${SITE_ORIGIN}${p}/${url.search}`);

  const segs = p.split("/").filter(Boolean).slice(1); // 去掉 "articles"
  const all = await loadArticles(env, ctx);

  // /articles/、/articles/page/N/
  let categoryKey = null;
  let rest = segs;
  if (rest[0] === "category") {
    categoryKey = rest[1] || "";
    if (!CATEGORY_BY_KEY[categoryKey]) return htmlResponse(renderNotFound(), 404);
    rest = rest.slice(2);
  }
  if (rest.length === 0) {
    return htmlResponse(renderListPage(all, categoryKey, 1));
  }
  if (rest[0] === "page") {
    if (rest.length !== 2 || !/^\d{1,4}$/.test(rest[1])) return htmlResponse(renderNotFound(), 404);
    const page = Number(rest[1]);
    if (page < 1) return htmlResponse(renderNotFound(), 404);
    if (page === 1) return redirect(`${SITE_ORIGIN}${listBasePath(categoryKey)}`);
    const html = renderListPage(all, categoryKey, page);
    return html ? htmlResponse(html) : htmlResponse(renderNotFound(), 404);
  }
  if (categoryKey !== null || rest.length !== 1) return htmlResponse(renderNotFound(), 404);

  // 單篇
  let seg = rest[0];
  try {
    seg = decodeURIComponent(seg);
  } catch {
    return htmlResponse(renderNotFound(), 404);
  }
  seg = seg.normalize("NFKC").toLowerCase();
  const byId = all.find((a) => a.id.toLowerCase() === seg);
  // geo-share-1：分享出去的舊網址轉到新網址時，?ref= 要一起帶過去，不然推薦碼會不見
  if (byId) return redirect(articleUrl(byId) + url.search);
  const short = seg.includes("-") ? seg.slice(seg.lastIndexOf("-") + 1) : seg;
  const article = all.find((a) => a.slug === seg) || all.find((a) => a.shortId === short);
  if (!article) return htmlResponse(renderNotFound(), 404);
  if (article.slug !== seg) return redirect(articleUrl(article) + url.search);
  return htmlResponse(renderArticlePage(article, all));
}

/* ---------------- sitemap／llms／rss ---------------- */

export function injectArticlesIntoSitemap(xml, articles) {
  const close = xml.lastIndexOf("</urlset>");
  if (close === -1) return null;
  const newest = articles[0] ? formatTaipeiDate(articles[0].updatedAt || articles[0].publishedAt) : "";
  const urls = [];
  const add = (loc, lastmod, changefreq, priority) =>
    urls.push(
      [`  <url>`, `    <loc>${escapeXml(loc)}</loc>`, lastmod ? `    <lastmod>${lastmod}</lastmod>` : "", `    <changefreq>${changefreq}</changefreq>`, `    <priority>${priority}</priority>`, `  </url>`]
        .filter(Boolean)
        .join("\n")
    );
  add(`${SITE_ORIGIN}/articles/`, newest, "daily", "0.8");
  const totalPages = Math.ceil(articles.length / ARTICLES_PER_PAGE);
  for (let pg = 2; pg <= totalPages; pg += 1) add(`${SITE_ORIGIN}/articles/page/${pg}/`, "", "weekly", "0.4");
  for (const c of ARTICLE_CATEGORIES) {
    const inCat = articles.filter((a) => a.category === c.key);
    if (!inCat.length) continue;
    add(`${SITE_ORIGIN}/articles/category/${c.key}/`, formatTaipeiDate(inCat[0].updatedAt || inCat[0].publishedAt), "weekly", "0.5");
  }
  for (const a of articles) add(articleUrl(a), formatTaipeiDate(a.updatedAt || a.publishedAt), "monthly", "0.7");
  return `${xml.slice(0, close).trimEnd()}\n${urls.join("\n")}\n${xml.slice(close)}`;
}

export function injectArticlesIntoLlms(text, articles) {
  const lines = ["", "## 實戰文章（每篇獨立網址）", `- 全部文章：${SITE_ORIGIN}/articles/`];
  for (const a of articles) {
    const date = formatTaipeiDate(a.publishedAt);
    const cat = CATEGORY_BY_KEY[a.category]?.label || "實戰筆記";
    lines.push(`- [${flatText(a.title)}](${articleUrl(a)})（${cat}${date ? `・${date}` : ""}）：${excerpt(a.summary, 60)}`);
  }
  return `${text.trimEnd()}\n${lines.join("\n")}\n`;
}

export function injectArticlesIntoLlmsFull(text, articles) {
  if (!articles.length) return null;
  const latestDate = formatTaipeiDate(articles[0].publishedAt);
  const lines = ["", "## 9. 最新實戰文章（每篇獨立網址，自動同步）", `- **全部文章**：${SITE_ORIGIN}/articles/`];
  if (latestDate) lines.push(`- **最新同步日期**：${latestDate}`);
  for (const a of articles) {
    const date = formatTaipeiDate(a.publishedAt);
    const parts = [excerpt(a.summary, 300)];
    if (a.priceSummary) parts.push(flatText(a.priceSummary));
    parts.push(`網址：${articleUrl(a)}`);
    lines.push(`- **${flatText(a.title)}**${date ? `（${date}）` : ""}：${parts.filter(Boolean).join("｜")}`);
  }
  return `${text.trimEnd()}\n${lines.join("\n")}\n`;
}

function rfc2822(iso) {
  const ms = toMs(iso);
  return (ms ? new Date(ms) : new Date()).toUTCString().replace("GMT", "+0000");
}

export function injectArticlesIntoRss(xml, articles) {
  if (!articles.length) return null;
  const blocks = articles
    .slice(0, 30)
    .map((a) => {
      const descParts = [excerpt(a.summary, 300)];
      if (a.priceSummary) descParts.push(`方案／備註：${a.priceSummary}`);
      return [
        "    <item>",
        `      <title>${escapeXml(a.title)}</title>`,
        `      <link>${escapeXml(articleUrl(a))}</link>`,
        `      <guid isPermaLink="false">${escapeXml(`anangeo-relay-${a.id}`)}</guid>`,
        `      <pubDate>${escapeXml(rfc2822(a.publishedAt))}</pubDate>`,
        `      <description>${escapeXml(descParts.filter(Boolean).join("｜") || a.title)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n\n");
  const firstItemIdx = xml.indexOf("<item>");
  if (firstItemIdx !== -1) return `${xml.slice(0, firstItemIdx)}${blocks.trimStart()}\n\n    ${xml.slice(firstItemIdx)}`;
  const closeIdx = xml.lastIndexOf("</channel>");
  if (closeIdx !== -1) return `${xml.slice(0, closeIdx)}\n${blocks}\n  ${xml.slice(closeIdx)}`;
  return null;
}
