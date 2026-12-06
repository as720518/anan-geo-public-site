/**
 * geo-writer-1（2026-11-28）：GEO 雲端後台「官網貼文」的 ✨ 文章助手
 *
 * - GET  /api/admin/writer/topics?offset=N   依五行逐日輪替，從心法庫 GEO 題目出 3 題（不算次數）
 * - POST /api/admin/writer/draft {idea, topic_id?}
 *     Workers AI（@cf/qwen/qwen3.8-27b、enable_thinking:false、12 秒逾時）產出標題／分段摘要／標籤；
 *     失敗、逾時、格式不對或含禁詞 → 退回簡單模板。只回草稿，絕不發布。
 * - 只有站長（未登入 401、合夥人 403）；每日上限（GEO_WRITER_DAILY_LIMIT，預設 50）；用量寫入 D1。
 */

import { GEO_WRITER_TOPICS } from "./geo-writer-topics.js";

export const WRITER_MODEL = "@cf/qwen/qwen3.8-27b";
export const WRITER_AI_TIMEOUT_MS = 12000;
export const WRITER_DAILY_LIMIT = 50;
export const THREADS_MAX_BYTES = 470;
export const MAX_IDEA_CHARS = 1000;
// 輪替順序：水（共鳴）→木（常識）→金（見證）→土（日常）→火（透明行動），5 天一輪，火約每週 1～2 次
export const WRITER_ELEMENT_CYCLE = Object.freeze(["水", "木", "金", "土", "火"]);

const ELEMENT_TAG = Object.freeze({
  金: "實測紀錄",
  木: "GEO 小常識",
  水: "老闆心聲",
  火: "服務說明",
  土: "日常筆記",
});
const DEFAULT_TAG = "實戰筆記";
const DEFAULT_CLOSING = "有想問的，留言或私訊我都可以，我們慢慢聊。";

// 禁詞以碼位編碼，原始碼不出現字面（同發文幫手 copy_engine 做法）：
// 外部老師／平台名（含繁簡短詞與全稱）、官網禁詞（人工智慧、優惠、折扣、限時、保證排名…）、微商黑話
const FORBIDDEN_CODEPOINTS = Object.freeze([
  [0x4f0a, 0x795e],
  [0x5fae, 0x9818, 0x6642, 0x4ee3],
  [0x5fae, 0x9886, 0x65f6, 0x4ee3],
  [0x5fae, 0x9818],
  [0x5fae, 0x9886],
  [0x8303, 0x5152],
  [0x8303, 0x513f],
  [0x7bc4, 0x5152],
  [0x7bc4, 0x513f],
  [0x76e7, 0x5a01],
  [0x5362, 0x5a01],
  [0x7345, 0x5b50, 0x8001, 0x5e2b],
  [0x72ee, 0x5b50, 0x8001, 0x5e08],
  [0x7345, 0x5b50],
  [0x72ee, 0x5b50],
  [0x975c, 0x84ee],
  [0x9759, 0x83b2],
  [0x5fc3, 0x5546, 0x696d],
  [0x5fc3, 0x5546, 0x4e1a],
  [0x6d0b, 0x54e5],
  [0x7834, 0x5c40],
  [0x65cb, 0x5b50],
  [0x4eba, 0x5de5, 0x667a, 0x6167],
  [0x4eba, 0x5de5, 0x667a, 0x80fd],
  [0x512a, 0x60e0],
  [0x4f18, 0x60e0],
  [0x6298, 0x6263],
  [0x9650, 0x6642],
  [0x9650, 0x65f6],
  [0x4fdd, 0x8b49, 0x6392, 0x540d],
  [0x4fdd, 0x8bc1, 0x6392, 0x540d],
  [0x4fdd, 0x8b49, 0x7b2c, 0x4e00],
  [0x4fdd, 0x8bc1, 0x7b2c, 0x4e00],
  [0x4fdd, 0x8b49, 0x63a8, 0x85a6],
  [0x4fdd, 0x8bc1, 0x63a8, 0x8350],
  [0x641e, 0x9322],
  [0x641e, 0x94b1],
  [0x6536, 0x7c73],
  [0x88dd, 0x903c],
  [0x88c5, 0x903c],
  [0x6d17, 0x8166],
  [0x6d17, 0x8111],
  [0x5272, 0x97ed, 0x83dc],
  [0x8eba, 0x8cfa],
  [0x8eba, 0x8d5a],
]);
// 日常在地組織與星座安全例外（避免誤擋「獅子會／獅子座」繁簡詞彙）
const SAFE_COMPOUND_CODEPOINTS = Object.freeze([
  [0x7345, 0x5b50, 0x6703],
  [0x72ee, 0x5b50, 0x4f1a],
  [0x7345, 0x5b50, 0x5ea7],
  [0x72ee, 0x5b50, 0x5ea7],
]);
const SAFE_COMPOUNDS = Object.freeze(SAFE_COMPOUND_CODEPOINTS.map((s) => String.fromCodePoint(...s)));
const INLINE_GAP_PATTERN = "[ \\t\\u3000\\u200b-\\u200f\\u2060\\ufeff\\u00ad]*";
const COMPAT_IDEOGRAPH_RE = /[\uF900-\uFAFF\u2F800-\u2FA1F]/u;

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 長詞先比對，避免四字詞被拆後殘留尾字
const FORBIDDEN_TERMS = Object.freeze(
  FORBIDDEN_CODEPOINTS.map((s) => String.fromCodePoint(...s)).sort((a, b) => b.length - a.length)
);
const FORBIDDEN_MATCHERS = Object.freeze(
  FORBIDDEN_TERMS.map((term) => {
    const pattern = Array.from(term).map(escapeRegex).join(INLINE_GAP_PATTERN);
    return Object.freeze({
      term,
      matchRe: new RegExp(pattern, "u"),
      stripRe: new RegExp(pattern, "gu"),
    });
  })
);

function maskSafeCompounds(text) {
  let out = text;
  const saved = [];
  let tokenBase = "\uE000";
  while (out.includes(tokenBase)) tokenBase += "\uE001";
  for (const safe of SAFE_COMPOUNDS) {
    if (!out.includes(safe)) continue;
    const token = `${tokenBase}${saved.length}\uE002`;
    saved.push([token, safe]);
    out = out.split(safe).join(token);
  }
  return { masked: out, saved };
}

function unmaskSafeCompounds(text, saved) {
  let out = text;
  for (let i = saved.length - 1; i >= 0; i -= 1) {
    out = out.split(saved[i][0]).join(saved[i][1]);
  }
  return out;
}

export function findWriterForbiddenTerms(text) {
  const s = String(text ?? "");
  if (!s) return [];
  const { masked } = maskSafeCompounds(s);
  const maskedNfkc = masked.normalize("NFKC");
  const hasNfkcDiff = maskedNfkc !== masked;
  return FORBIDDEN_MATCHERS.filter((m) => m.matchRe.test(masked) || (hasNfkcDiff && m.matchRe.test(maskedNfkc))).map(
    (m) => m.term
  );
}

export function stripWriterForbiddenTerms(text) {
  const raw = String(text ?? "");
  if (!raw) return "";
  const { masked, saved } = maskSafeCompounds(raw);
  let out = masked;
  for (const m of FORBIDDEN_MATCHERS) out = out.replace(m.stripRe, "");
  const outNfkc = out.normalize("NFKC");
  if (outNfkc !== out && FORBIDDEN_MATCHERS.some((m) => m.matchRe.test(outNfkc))) {
    out = Array.from(out)
      .map((ch) => (COMPAT_IDEOGRAPH_RE.test(ch) ? ch.normalize("NFKC") : ch))
      .join("");
    for (const m of FORBIDDEN_MATCHERS) out = out.replace(m.stripRe, "");
  }
  out = unmaskSafeCompounds(out, saved);
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/([，。！？、])\1+/g, "$1")
    .replace(/^[，。！？、 \t]+/gm, "")
    .trim();
}

export function utf8Bytes(text) {
  return new TextEncoder().encode(String(text ?? "")).byteLength;
}

function cleanText(value, max) {
  let s = "";
  for (const ch of String(value ?? "")) {
    const c = ch.codePointAt(0);
    if (c === 0x0a || c >= 0x20) s += ch;
  }
  s = s.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return Array.from(s).slice(0, max).join("");
}

// ───────── 出題 ─────────

function taipeiDayIndex(nowMs) {
  return Math.floor((nowMs + 8 * 3600 * 1000) / 86400000);
}

export function taipeiDayKey(nowMs = Date.now()) {
  const d = new Date(nowMs + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

export function todayElement(nowMs = Date.now()) {
  return WRITER_ELEMENT_CYCLE[taipeiDayIndex(nowMs) % WRITER_ELEMENT_CYCLE.length];
}

function publicTopic(t) {
  return {
    id: t.id,
    element: t.element,
    element_key: t.element_key,
    tag: ELEMENT_TAG[t.element] || DEFAULT_TAG,
    title: t.title,
    goal: t.goal,
    prompts: [...t.prompts],
    closing: t.closing,
  };
}

/** 依台北日期輪替：今天的五行＋後面兩個五行各 1 題；offset 用於「換一批」 */
export function pickWriterTopics({ now = Date.now(), offset = 0 } = {}) {
  const day = taipeiDayIndex(now);
  const off = Math.max(0, Math.min(999, Math.floor(Number(offset) || 0)));
  const start = day % WRITER_ELEMENT_CYCLE.length;
  const out = [];
  for (let k = 0; k < 3; k += 1) {
    const el = WRITER_ELEMENT_CYCLE[(start + k) % WRITER_ELEMENT_CYCLE.length];
    const pool = GEO_WRITER_TOPICS.filter((t) => t.element === el);
    if (pool.length === 0) continue;
    const idx = (Math.floor(day / WRITER_ELEMENT_CYCLE.length) + off + k) % pool.length;
    out.push(publicTopic(pool[idx]));
  }
  return out;
}

export function findTopicById(id) {
  const t = GEO_WRITER_TOPICS.find((x) => x.id === String(id || ""));
  return t ? publicTopic(t) : null;
}

// ───────── 模板 ─────────

function splitSentences(text) {
  const parts = String(text || "")
    .replace(/\n+/g, "\n")
    .split(/(?<=[。！？!?\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts;
}

function toParagraphs(text) {
  const sents = splitSentences(text);
  const paras = [];
  let cur = "";
  for (const s of sents) {
    if (cur && Array.from(cur + s).length > 48) {
      paras.push(cur);
      cur = s;
    } else {
      cur += s;
    }
  }
  if (cur) paras.push(cur);
  return paras;
}

function titleFromIdea(idea) {
  const first = splitSentences(idea)[0] || idea;
  const t = first.replace(/[。！？!?，,、；;：:\s]+$/u, "");
  const chars = Array.from(t);
  return chars.length > 26 ? `${chars.slice(0, 25).join("")}…` : t;
}

export function buildTemplateDraft({ idea = "", topic = null } = {}) {
  const cleanIdea = stripWriterForbiddenTerms(cleanText(idea, MAX_IDEA_CHARS));
  const paras = toParagraphs(cleanIdea);
  const closing = topic?.closing || DEFAULT_CLOSING;
  if (paras.length === 0) {
    paras.push(topic?.title || "今天整理了一點在地店家實務觀察，跟大家分享。");
  }
  if (!paras.some((p) => p.includes(closing))) paras.push(closing);
  if (paras.length < 2) {
    paras.push(closing === DEFAULT_CLOSING ? "先整理重點放在官網，讓搜尋與客人都看得懂。" : DEFAULT_CLOSING);
  }
  const title = topic?.title || titleFromIdea(cleanIdea) || "今天想跟你聊的一件事";
  const tags = [topic ? ELEMENT_TAG[topic.element] || DEFAULT_TAG : DEFAULT_TAG];
  if (!tags.includes(DEFAULT_TAG)) tags.push(DEFAULT_TAG);
  return {
    title: stripWriterForbiddenTerms(title).slice(0, 180),
    summary: stripWriterForbiddenTerms(paras.join("\n\n")).slice(0, 1200),
    tags,
  };
}

// ───────── AI ─────────

function buildMessages(idea, topic) {
  const system = [
    "你是「阿男 GEO」官網貼文的寫手，幫阿男把一句話想法寫成官網首頁貼文。",
    "阿男做 GEO：幫在地店家與小老闆讓 AI 搜尋（ChatGPT、Gemini、Google AI 摘要）讀懂、提到並說對他們的店。",
    "口氣：第一人稱、真誠白話的台灣用語，像跟朋友聊天；不誇大、不催單、給足退路。",
    "嚴禁：任何外部老師或培訓平台名稱、大陸微商黑話；不可寫「優惠、折扣、限時、保證排名、保證第一」這類字。",
    "不可捏造客戶名、數字或見證；只根據阿男給的內容延伸。",
    "只輸出一個 JSON 物件，不要其他文字：",
    '{"title":"標題，12～26 個字","summary":"摘要 2～4 段，每段 1～2 句，段落之間用空一行（\\n\\n）分開，全文 90～140 個字","tags":["2～3 個短標籤，每個 8 字以內"]}',
  ].join("\n");
  const lines = [`阿男的想法：${idea}`];
  if (topic) {
    lines.push(`這篇的題目：${topic.title}`);
    lines.push(`這題要達成：${topic.goal}`);
    lines.push(`可以用這句收尾（可微調）：${topic.closing}`);
  }
  return [
    { role: "system", content: system },
    { role: "user", content: lines.join("\n") },
  ];
}

function parseAiOutput(raw) {
  if (!raw) return null;
  if (typeof raw === "object") {
    if (typeof raw.title === "string" && typeof raw.summary === "string") return raw;
    const c = raw?.choices?.[0]?.message?.content;
    if (typeof c === "string") return parseAiOutput(c);
    if (raw.response && typeof raw.response === "object") return parseAiOutput(raw.response);
    const s = raw.response || raw.text || raw.content || raw.result?.response;
    return typeof s === "string" ? parseAiOutput(s) : null;
  }
  if (typeof raw !== "string") return null;
  const noThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = noThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const txt = fence ? fence[1] : noThink;
  const a = txt.indexOf("{");
  const b = txt.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const obj = JSON.parse(txt.slice(a, b + 1));
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

function normalizeAiDraft(obj) {
  if (!obj) return null;
  const title = cleanText(obj.title, 180).replace(/\n+/g, " ");
  let summary = cleanText(obj.summary, 1200);
  if (!title || !summary) return null;
  if (!summary.includes("\n\n")) {
    summary = summary.includes("\n") ? summary.replace(/\n+/g, "\n\n") : toParagraphs(summary).join("\n\n");
  }
  const rawTags = Array.isArray(obj.tags) ? obj.tags : typeof obj.tags === "string" ? obj.tags.split(/[,，、・#\s]+/) : [];
  const tags = rawTags
    .filter((t) => typeof t === "string" || (typeof t === "number" && Number.isFinite(t)))
    .map((t) => cleanText(String(t).replace(/^#/, ""), 12).replace(/\n/g, ""))
    .filter(Boolean)
    .slice(0, 3);
  return { title, summary, tags: tags.length ? tags : [DEFAULT_TAG] };
}

function runWithTimeout(promiseFactory, ms) {
  let timer;
  return Promise.race([
    Promise.resolve().then(promiseFactory),
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error("timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function generateWriterDraft({ idea, topic = null, env = {} }) {
  const ideaBlocked = findWriterForbiddenTerms(idea);
  const blocked = new Set(ideaBlocked);
  let source = "template";
  let reason = "no_ai_binding";
  let draft = null;

  if (env?.AI && typeof env.AI.run === "function") {
    const timeoutMs = Math.max(20, Number(env.GEO_WRITER_AI_TIMEOUT_MS) || WRITER_AI_TIMEOUT_MS);
    try {
      const raw = await runWithTimeout(
        () =>
          env.AI.run(WRITER_MODEL, {
            messages: buildMessages(stripWriterForbiddenTerms(idea), topic),
            max_tokens: 700,
            chat_template_kwargs: { enable_thinking: false },
          }),
        timeoutMs
      );
      const cand = normalizeAiDraft(parseAiOutput(raw));
      if (!cand) {
        reason = "bad_format";
      } else {
        const hits = findWriterForbiddenTerms(`${cand.title}\n${cand.summary}\n${cand.tags.join(" ")}`);
        if (hits.length) {
          hits.forEach((h) => blocked.add(h));
          reason = "forbidden_terms";
        } else {
          draft = cand;
          source = "ai";
          reason = "";
        }
      }
    } catch (err) {
      reason = String(err?.message || "") === "timeout" ? "timeout" : "ai_error";
    }
  }

  if (!draft) draft = buildTemplateDraft({ idea, topic });
  // 最後一道保險：整份草稿零禁詞
  draft = {
    title: stripWriterForbiddenTerms(draft.title),
    summary: stripWriterForbiddenTerms(draft.summary),
    tags: draft.tags.map(stripWriterForbiddenTerms).filter(Boolean),
  };
  if (!draft.tags.length) draft.tags = [DEFAULT_TAG];
  return { source, fallback_reason: reason, draft, blocked_terms: [...blocked] };
}

// ───────── 用量（D1；沒有 DB 時退回記憶體） ─────────

const memUsage = new Map();
const schemaReadyDbs = new WeakMap();

async function ensureSchema(db) {
  let pending = schemaReadyDbs.get(db);
  if (!pending) {
    pending = (async () => {
      await db
        .prepare(
          "CREATE TABLE IF NOT EXISTS geo_writer_usage (day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, updated_at TEXT)"
        )
        .run();
      await db
        .prepare(
          "CREATE TABLE IF NOT EXISTS geo_writer_log (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, source TEXT, fallback_reason TEXT, idea_chars INTEGER, blocked_count INTEGER)"
        )
        .run();
    })().catch((err) => {
      schemaReadyDbs.delete(db);
      throw err;
    });
    schemaReadyDbs.set(db, pending);
  }
  await pending;
}

async function getUsed(env, day) {
  const db = env?.DB;
  if (!db) return memUsage.get(day) || 0;
  await ensureSchema(db);
  const n = await db.prepare("SELECT count FROM geo_writer_usage WHERE day = ?").bind(day).first("count");
  return Number(n) || 0;
}

async function reserveDraftUse(env, day, limit) {
  const db = env?.DB;
  if (!db) {
    const cur = memUsage.get(day) || 0;
    if (cur >= limit) return { allowed: false, used: cur };
    const next = cur + 1;
    memUsage.set(day, next);
    return { allowed: true, used: next };
  }
  await ensureSchema(db);
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      "INSERT INTO geo_writer_usage (day, count, updated_at) VALUES (?, 1, ?) ON CONFLICT(day) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at WHERE count < ?"
    )
    .bind(day, nowIso, limit)
    .run();
  const used = await getUsed(env, day);
  return { allowed: Number(res?.meta?.changes ?? 0) > 0, used };
}

async function recordWriterLog(env, day, log) {
  const db = env?.DB;
  if (!db) return;
  const nowIso = new Date().toISOString();
  await ensureSchema(db);
  await db
    .prepare(
      "INSERT INTO geo_writer_log (created_at, day, kind, source, fallback_reason, idea_chars, blocked_count) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(nowIso, day, log.kind, log.source || null, log.fallback_reason || null, log.idea_chars || 0, log.blocked_count || 0)
    .run();
}

function dailyLimit(env) {
  const n = Math.floor(Number(env?.GEO_WRITER_DAILY_LIMIT));
  return Number.isFinite(n) && n > 0 ? n : WRITER_DAILY_LIMIT;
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

/**
 * @param {Request} request
 * @param {object} env
 * @param {{isAdminAuthorized: Function, verifySessionRequest: Function}} auth
 */
export async function handleWriterRequest(request, env, auth) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();

  if (!(await auth.isAdminAuthorized(request, env))) {
    const s = await auth.verifySessionRequest(request, env);
    if (s.ok && s.role === "partner") {
      return json({ ok: false, code: "FORBIDDEN", error: "文章助手只有站長能用。" }, 403);
    }
    return json({ ok: false, code: "UNAUTHORIZED", error: "請先輸入站長管理密碼登入後台。" }, 401);
  }

  const now = Date.now();
  const day = taipeiDayKey(now);
  const limit = dailyLimit(env);

  if (path === "/api/admin/writer/topics") {
    if (method !== "GET") return json({ ok: false, code: "METHOD_NOT_ALLOWED", error: "只支援 GET。" }, 405);
    const topics = pickWriterTopics({ now, offset: url.searchParams.get("offset") });
    let used = 0;
    try {
      used = await getUsed(env, day);
      await recordWriterLog(env, day, { kind: "topics" });
    } catch {}
    return json({ ok: true, today_element: todayElement(now), topics, usage: { used, limit, day } });
  }

  if (path === "/api/admin/writer/draft") {
    if (method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED", error: "只支援 POST。" }, 405);
    let body = null;
    try {
      const raw = await request.text();
      if (utf8Bytes(raw) > 16 * 1024) return json({ ok: false, code: "PAYLOAD_TOO_LARGE", error: "內容太長了。" }, 413);
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ ok: false, code: "INVALID_JSON", error: "請傳入正確的 JSON。" }, 400);
    }
    const idea = typeof body.idea === "string" ? cleanText(body.idea, MAX_IDEA_CHARS) : "";
    if (!idea) return json({ ok: false, code: "MISSING_IDEA", error: "先講一句話或貼上想法，再按「幫我寫成貼文」。" }, 400);
    const topic = body.topic_id ? findTopicById(body.topic_id) : null;

    let reservation;
    try {
      reservation = await reserveDraftUse(env, day, limit);
    } catch {
      return json(
        {
          ok: false,
          code: "USAGE_STORE_ERROR",
          error: "目前無法確認今日使用次數，請稍後再試。",
        },
        503
      );
    }
    if (!reservation.allowed) {
      return json(
        {
          ok: false,
          code: "DAILY_LIMIT",
          error: `今天已經用了 ${reservation.used} 次（上限 ${limit} 次），明天再來，或先自己動手改下面的表單。`,
          usage: { used: reservation.used, limit, day },
        },
        429
      );
    }

    const result = await generateWriterDraft({ idea, topic, env });
    try {
      await recordWriterLog(env, day, {
        kind: "draft",
        source: result.source,
        fallback_reason: result.fallback_reason,
        idea_chars: Array.from(idea).length,
        blocked_count: result.blocked_terms.length,
      });
    } catch {}
    const summaryBytes = utf8Bytes(result.draft.summary);
    return json({
      ok: true,
      published: false,
      source: result.source,
      fallback_reason: result.fallback_reason || undefined,
      draft: result.draft,
      topic_id: topic?.id || null,
      blocked_terms: result.blocked_terms,
      summary_bytes: summaryBytes,
      threads_ok: summaryBytes <= THREADS_MAX_BYTES,
      usage: { used: reservation.used, limit, day },
    });
  }

  return json({ ok: false, code: "NOT_FOUND", error: "找不到這個文章助手功能。" }, 404);
}
