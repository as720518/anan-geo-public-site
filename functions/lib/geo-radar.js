/**
 * geo-radar-1（2026-11-28）：GEO 雲端後台「🔎 問題雷達」
 *
 * 搜集網路上真實、公開的 GEO／SEO 提問 → 自己改寫成問題摘要 → 寫成解決文章或擬友善回覆（都只是草稿）。
 *
 * 來源：
 * 1. 手動貼網址（主要）：阿男貼網址＋把提問重點貼上。我們「不去抓」那個網站（PTT／Dcard／Mobile01
 *    沒有可確認允許自動收集的官方管道），貼上的原文只用來改寫，不存。
 * 2. Threads 關鍵字搜尋（官方 API，經 relay）：https://developers.facebook.com/docs/threads/keyword-search
 *    需要 threads_keyword_search 且通過 App Review；官方限額 2,200 次／滾動 24 小時。沒權限時優雅降級。
 *
 * 守則：存改寫後的標題／摘要、來源連結、搜到它的關鍵字、熱度、日期；沒有帳號欄位，不存 Email、電話、原文
 *       （Threads 來源連結 /@帳號/post/… 本身含作者帳號，隱私頁已寫明；改這裡要同步改 /privacy/#threads）；
 *       不自動發布、不自動在別人貼文下留言；禁詞照官網規範。
 *
 * API（只限站長；未登入 401、合夥人 403）：
 *   GET  /api/admin/radar                    本週熱門問題＋關鍵字＋搜尋狀態＋用量
 *   POST /api/admin/radar/keywords           {action:"add"|"remove", keyword}
 *   POST /api/admin/radar/paste              {url, text, heat?}
 *   POST /api/admin/radar/search             用關鍵字跑一次 Threads 搜尋（受每日上限控管）
 *   POST /api/admin/radar/reply              {question_id} → 友善回覆草稿（不發送）
 *   POST /api/admin/radar/status             {question_id, status:"open"|"done"|"hidden"}
 */

import { findWriterForbiddenTerms, stripWriterForbiddenTerms } from "./geo-writer.js";

export const RADAR_DEFAULT_KEYWORDS = Object.freeze([
  "官網沒人看",
  "Google 搜不到我的店",
  "SEO 有用嗎",
  "ChatGPT 推薦店家",
  "Google 商家",
  "網站詢問很少",
]);
// 官方 2,200 次／24 小時（跨 App 合計）；我們預設每天 30 次，最多可調到 2,000
export const RADAR_DAILY_SEARCH_LIMIT = 30;
export const RADAR_DAILY_SEARCH_HARD_CAP = 2000;
export const THREADS_OFFICIAL_DAILY_QUERIES = 2200;
export const MAX_COPY_RUN = 10;
export const MAX_KEYWORDS = 20;
export const MAX_KEYWORD_CHARS = 30;
export const MAX_PASTE_CHARS = 3000;
export const RADAR_AI_MODEL = "@cf/qwen/qwen3.8-27b";
const RADAR_AI_TIMEOUT_MS = 12000;
const WEEK_MS = 7 * 86400000;
const MERGE_WINDOW_MS = 30 * 86400000;
const MANUAL_HINT = "目前不能自動搜 Threads，請先用下面的「手動貼網址」：看到有人問 GEO／SEO 的貼文，把網址和提問重點貼進來，我幫你整理成問題。";

// ───────── 網址 ─────────

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|igshid$|ref$|ref_src$|xmt$|s$|mibextid$|si$)/i;

/** 正規化來源網址（去追蹤參數、#、www／m.、結尾斜線）；回 {url, site} 或 null */
export function normalizeSourceUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  let host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  if (!host.includes(".")) return null;
  if (host === "threads.com") host = "threads.net";
  const keep = [];
  for (const [k, v] of u.searchParams) {
    if (!TRACKING_PARAMS.test(k)) keep.push([k, v]);
  }
  keep.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const qs = keep.length ? `?${new URLSearchParams(keep).toString()}` : "";
  const path = u.pathname.replace(/\/+$/, "") || "";
  const site = /(^|\.)threads\.net$/.test(host)
    ? "threads"
    : /(^|\.)ptt\.cc$/.test(host)
      ? "ptt"
      : /(^|\.)dcard\.tw$/.test(host)
        ? "dcard"
        : /(^|\.)mobile01\.com$/.test(host)
          ? "mobile01"
          : "other";
  return { url: `https://${host}${path}${qs}`.slice(0, 500), site };
}

// ───────── 個資 ─────────

const PII_PATTERNS = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // Email
  /(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, // 手機
  /\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{4}/g, // 市話
  /@[A-Za-z0-9_.]{2,30}/g, // 帳號
  /line\s*(?:id)?\s*[:：]\s*\S+/gi, // LINE ID
  /https?:\/\/\S+/g, // 網址
];

export function containsPersonalData(text) {
  const s = String(text ?? "");
  return PII_PATTERNS.some((re) => {
    re.lastIndex = 0;
    return re.test(s);
  });
}

export function scrubPersonalData(text) {
  let s = String(text ?? "");
  for (const re of PII_PATTERNS) {
    re.lastIndex = 0;
    s = s.replace(re, " ");
  }
  return s.replace(/[ \t]{2,}/g, " ").trim();
}

// ───────── 照抄檢查 ─────────

function squash(s) {
  return Array.from(String(s ?? "").replace(/\s+/g, "").toLowerCase());
}

/** 兩段文字（去掉空白）最長的連續相同字數 */
export function longestCommonRun(a, b) {
  const x = squash(a);
  const y = squash(b);
  if (!x.length || !y.length) return 0;
  let prev = new Array(y.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= x.length; i += 1) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j += 1) {
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

// ───────── 改寫（規則版） ─────────

const CLUSTERS = Object.freeze([
  {
    key: "ai_recommend",
    words: ["chatgpt", "gpt", "gemini", "perplexity", "copilot", "ai推薦", "問ai", "ai搜尋", "ai摘要", "ai助理"],
    title: "問 ChatGPT 這類 AI 推薦店家，怎樣才會提到我的店？",
    alt: "AI 推薦店家時，自己的店怎麼被提到",
    need: "想知道 AI 推薦店家看的是什麼、自己的店要怎樣才會被提到",
  },
  {
    key: "google_business",
    words: ["google商家", "商家檔案", "googlemap", "google地圖", "地圖", "評論", "評價", "星等", "商家"],
    title: "Google 商家（地圖）要怎麼整理，附近的人才找得到？",
    alt: "Google 商家與評論怎麼經營",
    need: "想知道 Google 商家資料和評論該怎麼整理",
  },
  {
    key: "not_found",
    words: ["搜不到", "找不到", "搜尋不到", "查不到", "排名", "排不上", "第一頁", "搜不太到"],
    title: "為什麼在 Google 搜自己的店名或服務，卻找不到我？",
    alt: "搜尋時找不到自己的店",
    need: "想知道為什麼上網搜尋時找不到自己的店",
  },
  {
    key: "seo_worth",
    words: ["seo"],
    title: "小店做 SEO 到底有沒有用？值不值得花這筆錢？",
    alt: "SEO 對小店值不值得",
    need: "想知道 SEO 對小店值不值得投入",
  },
  {
    key: "few_inquiries",
    words: ["詢問", "詢價", "沒人問", "沒人聯絡", "沒客人", "沒有客人", "轉換", "表單", "來電", "沒人填"],
    title: "網站有人看卻很少人來問，該從哪裡改起？",
    alt: "網站帶不來詢問",
    need: "想知道網站為什麼帶不來詢問",
  },
  {
    key: "no_traffic",
    words: ["沒人看", "沒流量", "流量", "瀏覽", "沒人逛", "官網", "網站"],
    title: "官網做好了卻幾乎沒人看，問題出在哪？",
    alt: "官網沒人看",
    need: "想知道官網為什麼沒人看",
  },
]);
const OTHER_CLUSTER = Object.freeze({
  key: "other",
  title: "店家經營網路曝光的疑問",
  alt: "網路曝光",
  need: "想知道怎麼讓更多人在網路上找到自己",
});

const INDUSTRIES = Object.freeze([
  ["咖啡廳", ["咖啡"]],
  ["餐飲", ["餐廳", "小吃", "餐飲", "早餐", "早午餐", "午餐", "晚餐", "便當", "飲料", "甜點"]],
  ["診所", ["診所", "牙醫", "醫美", "中醫", "物理治療"]],
  ["美容美髮", ["美容", "美髮", "美甲", "美睫", "spa", "髮廊", "沙龍", "美體"]],
  ["教育課程", ["補習", "教室", "家教", "課程", "才藝"]],
  ["民宿旅宿", ["民宿", "旅宿", "飯店", "露營"]],
  ["寵物", ["寵物", "貓", "狗"]],
  ["電商網店", ["網拍", "電商", "蝦皮", "網店", "網路商店"]],
  ["裝修工程", ["裝潢", "室內設計", "水電", "工程", "修繕"]],
  ["健身運動", ["健身", "瑜珈", "教練"]],
]);

const SIGNALS = Object.freeze([
  ["官網剛做好不久", ["剛做好", "剛架", "新網站", "架好", "請人做", "架站"]],
  ["已經在花廣告費", ["廣告", "投放", "下廣告"]],
  ["找過行銷或 SEO 公司", ["seo公司", "行銷公司", "代操", "外包"]],
  ["擔心錢花了沒效果", ["值不值得", "值得", "有用嗎", "沒效", "浪費", "白花", "划算"]],
  ["生意最近變淡", ["生意", "業績", "客人變少", "沒客人"]],
  ["自認不太懂技術", ["不懂", "新手", "外行", "小白", "不會用"]],
]);

function scoreCluster(text) {
  const s = squash(text).join("");
  let best = OTHER_CLUSTER;
  let bestScore = 0;
  for (const c of CLUSTERS) {
    const score = c.words.reduce((n, w) => n + (s.includes(w) ? 1 : 0), 0);
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

function detectIndustry(text) {
  const s = squash(text).join("");
  for (const [label, words] of INDUSTRIES) if (words.some((w) => s.includes(w))) return label;
  return "小店";
}

function detectSignals(text) {
  const s = squash(text).join("");
  return SIGNALS.filter(([, words]) => words.some((w) => s.includes(w))).map(([label]) => label).slice(0, 2);
}

/** 規則版改寫：主題＋行業＋情況，組成自己的句子；保證不照抄來源長句、不含個資 */
export function rewriteQuestion(sourceText) {
  const src = scrubPersonalData(sourceText);
  const cluster = scoreCluster(src);
  const industry = detectIndustry(src);
  const signals = detectSignals(src);
  const who = industry === "小店" ? "有位小店老闆" : `有位${industry}老闆`;
  let title = cluster.title;
  let summary = signals.length
    ? `${who}提到${signals.join("、")}，${cluster.need}。`
    : `${who}${cluster.need}。`;
  if (longestCommonRun(title, sourceText) >= MAX_COPY_RUN) title = `${industry}老闆的提問：${cluster.alt}`;
  if (longestCommonRun(summary, sourceText) >= MAX_COPY_RUN) summary = `${who}在問「${cluster.alt}」這類問題。`;
  return {
    title: stripWriterForbiddenTerms(title),
    summary: stripWriterForbiddenTerms(summary),
    cluster: cluster.key,
    industry,
  };
}

/** 這段改寫能不能用：不照抄、不含個資、零禁詞、長度合理 */
export function isAcceptableRewrite({ title, summary } = {}, sourceText = "") {
  const t = String(title || "").trim();
  const s = String(summary || "").trim();
  if (Array.from(t).length < 6 || Array.from(t).length > 60) return false;
  if (Array.from(s).length < 10 || Array.from(s).length > 140) return false;
  if (longestCommonRun(t, sourceText) >= MAX_COPY_RUN) return false;
  if (longestCommonRun(s, sourceText) >= MAX_COPY_RUN) return false;
  if (containsPersonalData(`${t}\n${s}`)) return false;
  if (SIMPLIFIED_CHARS.test(`${t}\n${s}`)) return false;
  if (findWriterForbiddenTerms(`${t}\n${s}`).length) return false;
  return true;
}

function runWithTimeout(factory, ms) {
  let timer;
  return Promise.race([
    Promise.resolve().then(factory),
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error("timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function parseJsonObject(raw) {
  if (!raw) return null;
  if (typeof raw === "object") {
    if (typeof raw.title === "string") return raw;
    const c = raw?.choices?.[0]?.message?.content;
    if (typeof c === "string") return parseJsonObject(c);
    if (raw.response && typeof raw.response === "object") return parseJsonObject(raw.response);
    const s = raw.response || raw.text || raw.content || raw.result?.response;
    return typeof s === "string" ? parseJsonObject(s) : null;
  }
  const txt = String(raw).replace(/<think>[\s\S]*?<\/think>/gi, "");
  const a = txt.indexOf("{");
  const b = txt.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const o = JSON.parse(txt.slice(a, b + 1));
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

/** AI 改寫（可選）：不合格就退回規則版 */
async function rewriteWithAi(sourceText, env) {
  const rule = rewriteQuestion(sourceText);
  if (!env?.AI || typeof env.AI.run !== "function") return { ...rule, rewrite_source: "rule" };
  const scrubbed = scrubPersonalData(sourceText).slice(0, 1500);
  try {
    const raw = await runWithTimeout(
      () =>
        env.AI.run(RADAR_AI_MODEL, {
          messages: [
            {
              role: "system",
              content: [
                "你把網路上店家老闆的提問，用自己的話改寫成一個「問題」，給網站顧問整理用。",
                "規則：不可照抄原文任何長句（連續 8 個字以上都不行）；不可寫出任何人名、帳號、電話、Email、網址、店名；台灣用語。",
                '只輸出 JSON：{"title":"問句，12～30 字","summary":"一句話說明這位老闆的情況和想知道什麼，20～70 字"}',
              ].join("\n"),
            },
            { role: "user", content: `原文：${scrubbed}` },
          ],
          max_tokens: 300,
          chat_template_kwargs: { enable_thinking: false },
        }),
      Math.max(20, Number(env.GEO_RADAR_AI_TIMEOUT_MS) || RADAR_AI_TIMEOUT_MS)
    );
    const o = parseJsonObject(raw);
    const cand = { title: String(o?.title || "").trim(), summary: String(o?.summary || "").trim() };
    if (isAcceptableRewrite(cand, sourceText)) {
      return { ...rule, title: cand.title, summary: cand.summary, rewrite_source: "ai" };
    }
  } catch {}
  return { ...rule, rewrite_source: "rule" };
}

// ───────── 友善回覆（草稿） ─────────

const REPLY_TEMPLATES = Object.freeze({
  ai_recommend:
    "這個我也常被問到。AI 推薦店家時，多半是看網路上關於這家店的公開資訊夠不夠完整、說法一不一致，像店名、地址、營業時間、服務項目，在官網和 Google 商家寫得一樣，AI 比較敢提。可以先自己問 AI 一次「你知道某某店嗎」，看它說對多少，再從說錯的地方補起。希望有幫到你！",
  google_business:
    "Google 商家真的很值得花點時間整理。先確認營業時間、電話、服務項目都填完整，再固定放幾張真實的店內照片；評論的話，可以在客人滿意的時候自然邀請他們寫幾句，有評論也記得回。這幾件事做穩了，附近的人比較容易看到你。加油！",
  not_found:
    "搜不到通常不是做錯什麼，比較常見是 Google 還不太認識這家店。可以先確認網站有沒有被收錄（在 Google 打 site: 加上你的網址看看），再把店名、地區、主要服務寫清楚在網站標題和內文裡，Google 商家也一起建好。給它一點時間，通常會慢慢出現。",
  seo_worth:
    "SEO 有沒有用，要看客人會不會「上網搜尋」來找你這種店。如果會，把網站的基本功做好（每個服務一頁、寫清楚地區和常見問題）通常就有感，不一定要一開始就花大錢。可以先列出客人最常問的 5 個問題，一題寫成一篇，觀察一兩個月再決定要不要加碼。",
  few_inquiries:
    "有人看卻沒人問，常見是「看完不知道下一步」。可以檢查三件事：首頁一眼看得出你做什麼、適合誰嗎？價格範圍或流程有沒有大概說明？聯絡方式是不是在手機上一按就能用？先從這幾個小地方改，通常詢問會慢慢變多。",
  no_traffic:
    "官網剛做好沒人看其實很正常，網站不會自己被看到。可以先把官網連結放進 Google 商家和社群的個人簡介，再把客人常問的問題寫成幾篇文章，讓搜尋的人有機會找到你。一開始慢一點沒關係，持續更新最重要。",
  other:
    "謝謝你把問題分享出來，很多店家都有一樣的疑問。建議先從客人最常問你的問題開始，把答案寫清楚放在網站和 Google 商家上，讓想找你的人和 AI 都看得懂。一步一步來，會越來越好的！",
});
const SALESY = /https?:|www\.|私訊|加賴|line|報價|價格|找我|聯絡我|我們公司|免費諮詢|課程/i;
// 常見簡體字（繁體不會出現的字形）：AI 偶爾混入，台灣用語不收
const SIMPLIFIED_CHARS = /[们这个说请结账发么还让应该问题时为会对吗经营网络评价顾实觉没虑确开门检关线惯]/;
export function hasSimplifiedChars(text) {
  return SIMPLIFIED_CHARS.test(String(text ?? ""));
}
// Google 評論政策禁止用好處換評論、也不可只邀請好評：https://support.google.com/contributionpolicy/answer/7400114
const REVIEW_INCENTIVE = /好評|五星|5\s*星|(送|贈|回饋|小禮|小菜|折抵|招待|換).{0,12}(評論|評價)|(評論|評價).{0,12}(送|贈|回饋|小禮|小菜|折抵|招待)/;

export function buildReplyTemplate(cluster) {
  return REPLY_TEMPLATES[cluster] || REPLY_TEMPLATES.other;
}

export function isAcceptableReply(text) {
  const s = String(text || "").trim();
  if (Array.from(s).length < 30 || Array.from(s).length > 220) return false;
  if (SALESY.test(s)) return false;
  if (REVIEW_INCENTIVE.test(s)) return false;
  if (hasSimplifiedChars(s)) return false;
  if (containsPersonalData(s)) return false;
  if (findWriterForbiddenTerms(s).length) return false;
  return true;
}

async function generateReplyDraft(question, env) {
  const fallback = buildReplyTemplate(question.cluster);
  if (!env?.AI || typeof env.AI.run !== "function") return { reply: fallback, source: "template" };
  try {
    const raw = await runWithTimeout(
      () =>
        env.AI.run(RADAR_AI_MODEL, {
          messages: [
            {
              role: "system",
              content: [
                "你幫一位網站顧問，擬一則回覆別人網路提問的「友善留言」草稿，由他本人自己去回。",
                "口氣：台灣用語、像熱心的同行，先同理再給 1～2 個對方今天就能自己做的具體建議。",
                "嚴禁：放連結、叫人私訊或加 LINE、提到自己的服務或價格、任何推銷；不可捏造數字。",
                "講到評論時：只能建議「自然邀請客人分享真實感想」，不可建議送東西、給回饋換評論，也不可只要好評（違反 Google 評論政策）。",
                '只輸出 JSON：{"reply":"80～160 字的回覆"}',
              ].join("\n"),
            },
            { role: "user", content: `問題：${question.title}\n情況：${question.summary}` },
          ],
          max_tokens: 400,
          chat_template_kwargs: { enable_thinking: false },
        }),
      Math.max(20, Number(env.GEO_RADAR_AI_TIMEOUT_MS) || RADAR_AI_TIMEOUT_MS)
    );
    const o = parseJsonObject(raw);
    const reply = String(o?.reply || "").trim();
    if (isAcceptableReply(reply)) return { reply, source: "ai" };
  } catch {}
  return { reply: fallback, source: "template" };
}

// ───────── D1 ─────────

const schemaReadyDbs = new WeakSet();

async function ensureSchema(db) {
  if (schemaReadyDbs.has(db)) return;
  const stmts = [
    "CREATE TABLE IF NOT EXISTS geo_radar_meta (k TEXT PRIMARY KEY, v TEXT)",
    "CREATE TABLE IF NOT EXISTS geo_radar_keywords (keyword TEXT PRIMARY KEY, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS geo_radar_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, merge_key TEXT NOT NULL, cluster TEXT NOT NULL, industry TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, heat INTEGER NOT NULL DEFAULT 0, source_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', first_seen TEXT NOT NULL, last_seen TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_geo_radar_q_merge ON geo_radar_questions(merge_key, last_seen)",
    "CREATE TABLE IF NOT EXISTS geo_radar_sources (id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL, url TEXT NOT NULL UNIQUE, site TEXT NOT NULL, heat INTEGER NOT NULL DEFAULT 1, posted_at TEXT, collected_at TEXT NOT NULL, via TEXT NOT NULL, keyword TEXT)",
    "CREATE TABLE IF NOT EXISTS geo_radar_usage (day TEXT PRIMARY KEY, searches INTEGER NOT NULL DEFAULT 0)",
  ];
  for (const sql of stmts) await db.prepare(sql).run();
  const seeded = await db.prepare("SELECT v FROM geo_radar_meta WHERE k = 'keywords_seeded'").first("v");
  if (!seeded) {
    const now = new Date().toISOString();
    for (const k of RADAR_DEFAULT_KEYWORDS) {
      await db.prepare("INSERT OR IGNORE INTO geo_radar_keywords (keyword, created_at) VALUES (?, ?)").bind(k, now).run();
    }
    await db.prepare("INSERT OR REPLACE INTO geo_radar_meta (k, v) VALUES ('keywords_seeded', '1')").run();
  }
  schemaReadyDbs.add(db);
}

function requireDb(env) {
  if (!env?.DB) throw new Error("NO_DB");
  return env.DB;
}

async function listKeywords(db) {
  const r = await db.prepare("SELECT keyword FROM geo_radar_keywords ORDER BY created_at, keyword").all();
  return (r.results || []).map((x) => x.keyword);
}

async function getMeta(db, k) {
  const v = await db.prepare("SELECT v FROM geo_radar_meta WHERE k = ?").bind(k).first("v");
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

async function setMeta(db, k, obj) {
  await db.prepare("INSERT OR REPLACE INTO geo_radar_meta (k, v) VALUES (?, ?)").bind(k, JSON.stringify(obj)).run();
}

function mergeKeyOf(rw, url) {
  return rw.cluster === "other" ? `other|${url}` : `${rw.cluster}|${rw.industry}`;
}

/** 存一則來源：同網址→重複；同主題＋行業（30 天內）→合併；否則新題 */
async function upsertSource(db, { rw, norm, heat, postedAt, via, keyword, nowMs }) {
  const nowIso = new Date(nowMs).toISOString();
  const dup = await db.prepare("SELECT question_id FROM geo_radar_sources WHERE url = ?").bind(norm.url).first();
  if (dup) {
    await db.prepare("UPDATE geo_radar_questions SET last_seen = ? WHERE id = ?").bind(nowIso, dup.question_id).run();
    return { duplicate: true, merged: false, question_id: dup.question_id };
  }
  const key = mergeKeyOf(rw, norm.url);
  const since = new Date(nowMs - MERGE_WINDOW_MS).toISOString();
  const existing = await db
    .prepare("SELECT id FROM geo_radar_questions WHERE merge_key = ? AND last_seen >= ? AND status != 'hidden' ORDER BY last_seen DESC LIMIT 1")
    .bind(key, since)
    .first();
  let qid;
  let merged = false;
  if (existing) {
    qid = existing.id;
    merged = true;
    await db
      .prepare("UPDATE geo_radar_questions SET heat = heat + ?, source_count = source_count + 1, last_seen = ?, status = CASE WHEN status = 'done' THEN 'open' ELSE status END WHERE id = ?")
      .bind(heat, nowIso, qid)
      .run();
  } else {
    const ins = await db
      .prepare("INSERT INTO geo_radar_questions (merge_key, cluster, industry, title, summary, heat, source_count, status, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, 1, 'open', ?, ?)")
      .bind(key, rw.cluster, rw.industry, rw.title, rw.summary, heat, nowIso, nowIso)
      .run();
    qid = Number(ins?.meta?.last_row_id) || (await db.prepare("SELECT id FROM geo_radar_questions WHERE merge_key = ? ORDER BY id DESC LIMIT 1").bind(key).first("id"));
  }
  await db
    .prepare("INSERT INTO geo_radar_sources (question_id, url, site, heat, posted_at, collected_at, via, keyword) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(qid, norm.url, norm.site, heat, postedAt || null, nowIso, via, keyword || null)
    .run();
  return { duplicate: false, merged, question_id: qid };
}

async function getQuestion(db, id) {
  const q = await db.prepare("SELECT id, cluster, industry, title, summary, heat, source_count, status, first_seen, last_seen FROM geo_radar_questions WHERE id = ?").bind(id).first();
  if (!q) return null;
  const s = await db.prepare("SELECT url, site, heat, posted_at, collected_at, via FROM geo_radar_sources WHERE question_id = ? ORDER BY heat DESC, id").bind(id).all();
  return { ...q, sources: s.results || [] };
}

async function listWeekQuestions(db, nowMs) {
  const since = new Date(nowMs - WEEK_MS).toISOString();
  const r = await db
    .prepare("SELECT id FROM geo_radar_questions WHERE status = 'open' AND last_seen >= ? ORDER BY heat DESC, last_seen DESC LIMIT 20")
    .bind(since)
    .all();
  const out = [];
  for (const row of r.results || []) out.push(await getQuestion(db, row.id));
  return out.filter(Boolean);
}

function taipeiDay(nowMs) {
  return new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function radarDailyLimit(env) {
  const n = Math.floor(Number(env?.GEO_RADAR_DAILY_SEARCH_LIMIT));
  if (!Number.isFinite(n) || n <= 0) return RADAR_DAILY_SEARCH_LIMIT;
  return Math.min(n, RADAR_DAILY_SEARCH_HARD_CAP);
}

async function getUsage(db, day) {
  return Number(await db.prepare("SELECT searches FROM geo_radar_usage WHERE day = ?").bind(day).first("searches")) || 0;
}

async function addUsage(db, day) {
  await db
    .prepare("INSERT INTO geo_radar_usage (day, searches) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET searches = searches + 1")
    .bind(day)
    .run();
}

// ───────── 搜尋（Threads，經 relay） ─────────

const REASON_TEXT = Object.freeze({
  not_configured: "後台還沒設定貼文中繼權杖，暫時不能自動搜 Threads。",
  no_permission: "Threads 關鍵字搜尋權限（threads_keyword_search）還沒開通，Meta 回「沒有權限」。",
  own_posts_only: "Threads 目前只搜得到你自己的貼文（權限還沒通過 Meta 審查）。",
  not_connected: "Threads 帳號還沒綁定。",
  token_invalid: "Threads 授權過期了，需要重新授權。",
  rate_limited: "Threads 說今天搜太多次了，明天再試。",
  relay_error: "貼文中繼暫時連不上。",
});

export function mapRelayCode(code) {
  switch (String(code || "")) {
    case "NO_PERMISSION":
      return "no_permission";
    case "OWN_POSTS_ONLY":
      return "own_posts_only";
    case "NOT_CONNECTED":
      return "not_connected";
    case "TOKEN_INVALID":
      return "token_invalid";
    case "RATE_LIMITED":
      return "rate_limited";
    default:
      return "relay_error";
  }
}

/**
 * @param {{env:object, relaySearch:(q:string, since:string)=>Promise<{available:boolean, reason?:string, items?:Array}>, now?:number, trigger?:string}} p
 */
export async function runRadarSearch({ env, relaySearch, now = Date.now(), trigger = "manual" }) {
  const db = requireDb(env);
  await ensureSchema(db);
  const day = taipeiDay(now);
  const limit = radarDailyLimit(env);
  let used = await getUsage(db, day);
  const keywords = await listKeywords(db);
  const since = new Date(now - WEEK_MS).toISOString().slice(0, 10);
  const stats = { searched: 0, added: 0, merged: 0, duplicates: 0, limited: false };

  for (const kw of keywords) {
    if (used >= limit) {
      stats.limited = true;
      break;
    }
    await addUsage(db, day);
    used += 1;
    stats.searched += 1;
    let r;
    try {
      r = await relaySearch(kw, since);
    } catch {
      r = { available: false, reason: "relay_error" };
    }
    if (!r || !r.available) {
      const reason = r?.reason || "relay_error";
      const status = { available: false, reason, message: REASON_TEXT[reason] || REASON_TEXT.relay_error, checked_at: new Date(now).toISOString(), trigger };
      await setMeta(db, "search_status", status);
      return { ok: true, search_available: false, reason, message: status.message, hint: MANUAL_HINT, ...stats, usage: { used, limit, day } };
    }
    for (const it of r.items || []) {
      const norm = normalizeSourceUrl(it.permalink);
      if (!norm) continue;
      const text = String(it.text || "");
      if (!text.trim()) continue;
      const rw = rewriteQuestion(text);
      const heat = 1 + (it.has_replies ? 1 : 0);
      const res = await upsertSource(db, { rw, norm, heat, postedAt: it.timestamp, via: "threads_search", keyword: kw, nowMs: now });
      if (res.duplicate) stats.duplicates += 1;
      else if (res.merged) stats.merged += 1;
      else stats.added += 1;
    }
  }
  if (keywords.length && used >= limit && stats.searched < keywords.length) stats.limited = true;
  await setMeta(db, "search_status", { available: true, reason: "", message: "Threads 關鍵字搜尋正常。", checked_at: new Date(now).toISOString(), trigger });
  return { ok: true, search_available: true, ...stats, usage: { used, limit, day } };
}

// ───────── HTTP ─────────

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

async function readJson(request) {
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 24 * 1024) return { tooLarge: true };
    const body = raw ? JSON.parse(raw) : {};
    return body && typeof body === "object" && !Array.isArray(body) ? { body } : { body: null };
  } catch {
    return { body: null };
  }
}

function cleanLine(v, max) {
  let s = "";
  for (const ch of String(v ?? "")) {
    const c = ch.codePointAt(0);
    if (c === 0x0a || c >= 0x20) s += ch;
  }
  return Array.from(s.trim()).slice(0, max).join("");
}

async function radarPage(db, env, nowMs) {
  const day = taipeiDay(nowMs);
  return {
    ok: true,
    keywords: await listKeywords(db),
    questions: await listWeekQuestions(db, nowMs),
    search_status: (await getMeta(db, "search_status")) || { available: null, reason: "", message: "還沒試過自動搜尋。" },
    usage: { used: await getUsage(db, day), limit: radarDailyLimit(env), day, official_daily_limit: THREADS_OFFICIAL_DAILY_QUERIES },
    manual_hint: MANUAL_HINT,
  };
}

/**
 * @param {Request} request
 * @param {object} env
 * @param {{isAdminAuthorized:Function, verifySessionRequest:Function, relaySearch:Function}} deps
 */
export async function handleRadarRequest(request, env, deps) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();

  if (!(await deps.isAdminAuthorized(request, env))) {
    const s = await deps.verifySessionRequest(request, env);
    if (s.ok && s.role === "partner") return json({ ok: false, code: "FORBIDDEN", error: "問題雷達只有站長能用。" }, 403);
    return json({ ok: false, code: "UNAUTHORIZED", error: "請先輸入站長管理密碼登入後台。" }, 401);
  }
  if (!env?.DB) return json({ ok: false, code: "NO_DB", error: "後台資料庫沒有接上。" }, 503);
  const db = env.DB;
  await ensureSchema(db);
  const now = Date.now();

  if (path === "/api/admin/radar") {
    if (method !== "GET") return json({ ok: false, code: "METHOD_NOT_ALLOWED", error: "只支援 GET。" }, 405);
    return json(await radarPage(db, env, now));
  }
  if (method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED", error: "只支援 POST。" }, 405);
  const { body, tooLarge } = await readJson(request);
  if (tooLarge) return json({ ok: false, code: "PAYLOAD_TOO_LARGE", error: "內容太長了。" }, 413);
  if (!body) return json({ ok: false, code: "INVALID_JSON", error: "請傳入正確的 JSON。" }, 400);

  if (path === "/api/admin/radar/keywords") {
    const action = String(body.action || "");
    const kw = cleanLine(body.keyword, 200).replace(/\n/g, " ");
    if (!kw) return json({ ok: false, code: "MISSING_KEYWORD", error: "請輸入關鍵字。" }, 400);
    if (action === "add") {
      if (Array.from(kw).length > MAX_KEYWORD_CHARS) return json({ ok: false, code: "KEYWORD_TOO_LONG", error: `關鍵字最多 ${MAX_KEYWORD_CHARS} 個字。` }, 400);
      if (findWriterForbiddenTerms(kw).length) return json({ ok: false, code: "FORBIDDEN_TERM", error: "這個關鍵字含不適合的字，換一個說法。" }, 400);
      const list = await listKeywords(db);
      if (!list.includes(kw) && list.length >= MAX_KEYWORDS) return json({ ok: false, code: "TOO_MANY", error: `關鍵字最多 ${MAX_KEYWORDS} 個，先刪掉一些。` }, 400);
      await db.prepare("INSERT OR IGNORE INTO geo_radar_keywords (keyword, created_at) VALUES (?, ?)").bind(kw, new Date(now).toISOString()).run();
    } else if (action === "remove") {
      await db.prepare("DELETE FROM geo_radar_keywords WHERE keyword = ?").bind(kw).run();
    } else {
      return json({ ok: false, code: "BAD_ACTION", error: "action 只能是 add 或 remove。" }, 400);
    }
    return json({ ok: true, keywords: await listKeywords(db) });
  }

  if (path === "/api/admin/radar/paste") {
    const norm = normalizeSourceUrl(body.url);
    if (!norm) return json({ ok: false, code: "BAD_URL", error: "網址格式不對，請貼完整的 https:// 網址。" }, 400);
    const text = cleanLine(body.text, MAX_PASTE_CHARS);
    if (Array.from(text).length < 6) {
      return json({ ok: false, code: "MISSING_TEXT", error: "請把那則提問的重點貼上（我們不會去抓那個網站，只用你貼的內容整理）。" }, 400);
    }
    const heatIn = Math.max(0, Math.min(9999, Math.floor(Number(body.heat) || 0)));
    const dup = await db.prepare("SELECT question_id FROM geo_radar_sources WHERE url = ?").bind(norm.url).first();
    let rw;
    let rewriteSource = "skip";
    if (!dup) {
      rw = await rewriteWithAi(text, env);
      rewriteSource = rw.rewrite_source;
    } else {
      rw = rewriteQuestion(text);
    }
    const res = await upsertSource(db, { rw, norm, heat: 1 + heatIn, postedAt: null, via: "manual", keyword: null, nowMs: now });
    return json({
      ok: true,
      duplicate: res.duplicate,
      merged: res.merged,
      rewrite_source: rewriteSource,
      question: await getQuestion(db, res.question_id),
    });
  }

  if (path === "/api/admin/radar/search") {
    const result = await runRadarSearch({ env, relaySearch: deps.relaySearch, now, trigger: "manual" });
    return json(result);
  }

  if (path === "/api/admin/radar/reply") {
    const q = await getQuestion(db, Math.floor(Number(body.question_id) || 0));
    if (!q) return json({ ok: false, code: "NOT_FOUND", error: "找不到這個問題。" }, 404);
    const r = await generateReplyDraft(q, env);
    return json({
      ok: true,
      published: false,
      auto_post: false,
      source: r.source,
      reply: r.reply,
      note: "這只是草稿，請自己到原貼文看過再決定要不要回；系統不會自動留言。",
      question_id: q.id,
    });
  }

  if (path === "/api/admin/radar/status") {
    const id = Math.floor(Number(body.question_id) || 0);
    const status = String(body.status || "");
    if (!["open", "done", "hidden"].includes(status)) return json({ ok: false, code: "BAD_STATUS", error: "狀態只能是 open、done、hidden。" }, 400);
    const r = await db.prepare("UPDATE geo_radar_questions SET status = ? WHERE id = ?").bind(status, id).run();
    if (!Number(r?.meta?.changes)) return json({ ok: false, code: "NOT_FOUND", error: "找不到這個問題。" }, 404);
    return json({ ok: true, question_id: id, status });
  }

  return json({ ok: false, code: "NOT_FOUND", error: "找不到這個問題雷達功能。" }, 404);
}

/** 排程（每日 cron）：跑一次搜尋；沒權限就安靜記錄狀態 */
export async function runRadarCron({ env, relaySearch, now = Date.now() }) {
  if (!env?.DB) return { ok: false, reason: "no_db" };
  return runRadarSearch({ env, relaySearch, now, trigger: "cron" });
}
