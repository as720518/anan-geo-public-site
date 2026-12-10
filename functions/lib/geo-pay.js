// geo-pay-1：anangeo.com 綠界線上付款（固定方案＋客製付款單）。
//
// 原則：
// - 金額只在伺服器：固定方案查 GEO_PAY_PLANS；付款單金額只存 D1。瀏覽器送來的任何金額欄位都不讀。
// - 一張訂單一筆交易、金額原樣送綠界：不加手續費、不設最低金額、不拆單。
// - 回呼先驗 CheckMacValue 與特店編號，再比對金額，最後用 `UPDATE … WHERE status='pending'` 原子入帳，
//   同一筆通知重送不會重複記帳、重複通知或重複結算。
// - 付款單網址只帶隨機權杖，D1 只存權杖的 SHA-256。
// - 掛綠界公開測試金鑰時（任何人都能偽造通知）是「受限模式」：只有站長登入後能走到綠界測試付款頁，
//   而且付款通知／取號通知一律回 403 `0|Order Not Allowed`，訂單不會變成已付款（geo-pay-1b，H-1）。
//   只有「本機位址（localhost）＋ env.GEO_PAY_STAGE_PUBLIC === "1"」才完全開放；正式網域設了也沒用。
// - 本檔不印任何東西。

import {
  buildEcpayCheckoutParams,
  generateMerchantTradeNo,
  getEcpayConfig,
  randomHex,
  verifyCheckMacValue,
} from "./ecpay.js";
import { createPointsHubClientFromEnv, hmacSha256Hex } from "./points-hub-client.js";

// ref-bind-1（2026-11-28）：推薦改「帳號綁定」。env.REF_BIND_MODE === "account_v2" 時：
// - 付款成功不管訂單有沒有帶推薦碼，都送 points-hub，由帳本用買家帳號查綁定的推薦人；
// - 送給帳本的產品來源分細（自助／半代操／全代操／付款單），後台才看得到各產品成交；
// - 後台可標記「已退款」，自動扣回推薦獎勵。
// 沒設這個變數時，行為跟原本完全一樣（要切回舊規則把變數拿掉即可）。
export const isRefBindV2 = (env) => String(env?.REF_BIND_MODE || "").trim() === "account_v2";

export const GEO_HUB_SOURCE_LABELS = Object.freeze({
  geo_audit_3800: "GEO 健檢",
  geo_self_serve: "發文幫手自助版",
  geo_semi_managed: "半代操",
  geo_full_managed: "全代操＋GEO",
  geo_invoice: "後台付款單",
  geo_project: "GEO 專案",
  namecard_pro: "名片專業版",
  music_590: "阿男音樂 590 客製歌",
  music_arrange: "阿男音樂 編曲／自錄",
  music_custom_abcd: "阿男音樂 客製報價／線下成交",
  points_topup: "創作加油包",
});

/** 送給 points-hub 的產品來源（只看訂單本身，結算與退款扣回算出來一定一樣） */
export function hubOrderSource(order, env) {
  if (!isRefBindV2(env)) return order.order_source;
  if (order.order_source === "geo_audit_3800") return "geo_audit_3800";
  const planId = String(order.plan_id || "");
  if (planId.startsWith("self-")) return "geo_self_serve";
  if (planId.startsWith("semi-")) return "geo_semi_managed";
  if (planId.startsWith("full-")) return "geo_full_managed";
  if (order.kind === "invoice") return "geo_invoice";
  return order.order_source;
}

async function cardFingerprint(env, params) {
  const card6 = String(params?.card6no || "").replace(/\D/g, "");
  const card4 = String(params?.card4no || "").replace(/\D/g, "");
  const secret = typeof env?.POINTS_HUB_SHARED_SECRET === "string" ? env.POINTS_HUB_SHARED_SECRET : "";
  if (card4.length !== 4 || !secret) return null;
  try {
    return await hmacSha256Hex(`card:${card6}:${card4}`, secret);
  } catch {
    return null;
  }
}

const encoder = new TextEncoder();

/**
 * 固定價方案表：線上付款金額的唯一來源（geo-plans-1，阿男 2026-11-28 同意的價目）。
 * - unitAmountTwd：一期的價錢（月繳＝一個月；年繳＝一年；單次＝一次）。
 * - months：這次線上付款買幾個月（單次服務為 null）。
 * - amountTwd：這次線上付款要付的總額。代操首次＝月費 × 3 個月（3 個月起）。
 * - renewMonthly：可不可以用後台「續費付款單」按月續（金額＝unitAmountTwd × 月數）。
 * - relay：true 表示付款後要開通／延長發文幫手（目前只記錄，由人工處理）。
 * points-hub 只認得 geo_audit_3800 與 geo_project 兩種 GEO 來源，新方案一律用 geo_project。
 */
function definePlan(p) {
  return Object.freeze({ ...p, amountTwd: p.months && p.renewMonthly ? p.unitAmountTwd * p.months : p.unitAmountTwd });
}
const MANAGED_PAY_NOTE = "代操 3 個月起：這次一次付前 3 個月；第 4 個月起每月續費，到期前阿男會傳續費付款連結，不會自動扣款。不加收手續費；方案不含付費廣告投放。";
const SELF_MONTH_PAY_NOTE = "這次付 1 個月。到期前會提醒你，要續用再付下一個月，不會自動扣款。不加收手續費。";

export const GEO_PAY_PLANS = Object.freeze({
  "self-1p-month": definePlan({
    id: "self-1p-month",
    label: "發文幫手自助版 官網＋Threads",
    name: "發文幫手自助版 官網＋Threads（1 個月）",
    unitAmountTwd: 590,
    months: 1,
    renewMonthly: true,
    relay: true,
    orderSource: "geo_project",
    billingText: "月繳：這次付 1 個月",
    summary: "你在 LINE 講一句，發文幫手幫你寫好貼文，你看過按確認才發。發到你的官網和 Threads，每天最多 1 篇。",
    payNote: SELF_MONTH_PAY_NOTE,
  }),
  "self-all-month": definePlan({
    id: "self-all-month",
    label: "發文幫手自助版 全平台",
    name: "發文幫手自助版 全平台（1 個月）",
    unitAmountTwd: 990,
    months: 1,
    renewMonthly: true,
    relay: true,
    orderSource: "geo_project",
    billingText: "月繳：這次付 1 個月",
    summary: "官網＋Threads 再加 FB、IG，FB、IG 接線完成後開放；目前暫停線上付款，自助版請先選「官網＋Threads」NT$590／月。",
    payNote: SELF_MONTH_PAY_NOTE,
  }),
  "self-all-year": definePlan({
    id: "self-all-year",
    label: "發文幫手自助版 全平台 年繳",
    name: "發文幫手自助版 全平台 年繳（12 個月）",
    unitAmountTwd: 9900,
    months: 12,
    renewMonthly: false,
    relay: true,
    orderSource: "geo_project",
    billingText: "年繳：一次付清 12 個月",
    summary: "內容和全平台月繳一樣，一次付清 12 個月；FB、IG 接線完成後開放，目前暫停線上付款。",
    payNote: "一次付清 12 個月，不會自動扣款。不加收手續費。",
  }),
  "semi-8x2": definePlan({
    id: "semi-8x2",
    label: "半代操 4,800 方案",
    name: "半代操 4,800 方案（首次 3 個月）",
    unitAmountTwd: 4800,
    months: 3,
    renewMonthly: true,
    relay: false,
    orderSource: "geo_project",
    billingText: "首次一次付 3 個月：NT$4,800 × 3",
    summary: "在地小店 AI 搜尋整理與月度校準（穩健打底）：啟動建立單一標準資訊表與實體消歧、核對三端一致並每月巡檢爬蟲／robots／Bing／GSC；每月交服務或決策頁 1 頁（含 CIT 微調）與 4 題客服 FAQ；整理 Google 商家 4+ 分類與無壓力邀評小卡、首月補 5～8 個公開名錄、次月起每月 2 封在地合作提案（附清單，不保證刊登、不買假評）；每季 1 支實拍影音腳本與 YT 時間戳記指引；內含 NT$590 發文幫手自助版（官網＋Threads）與老闆小秘書基本版，每月拆 2～4 則草稿給老闆一鍵確認、零手工代發；第 1 週交 80 格探針（20 題×4 引擎）基線，之後每月重測與 4 層月報。只回報實測結果，不保證排名或一定被推薦，隨時可停照退款規則退。",
    payNote: MANAGED_PAY_NOTE,
  }),
  "semi-12x3": definePlan({
    id: "semi-12x3",
    label: "半代操 6,800 方案",
    name: "半代操 6,800 方案（首次 3 個月）",
    unitAmountTwd: 6800,
    months: 3,
    renewMonthly: true,
    relay: false,
    orderSource: "geo_project",
    billingText: "首次一次付 3 個月：NT$6,800 × 3",
    summary: "在地小店 AI 搜尋整理與月度校準（加速成長）：啟動建立單一標準資訊表與實體消歧、核對三端一致並每月巡檢爬蟲／robots／Bing／GSC（加每季跨平台舊說法清查）；每月交服務或決策頁 2 頁（含 CIT 微調）與 8 題客服 FAQ；整理 Google 商家 4+ 分類與無壓力邀評小卡、首月補 10～15 個公開名錄、次月起每月 4 封在地合作提案與未連結提及補鏈（附清單，不保證刊登、不買假評）；每月 1 支實拍影音腳本與 YT 時間戳記指引；內含 NT$590 發文幫手自助版（官網＋Threads）與老闆小秘書基本版，每月拆 4～8 則草稿給老闆一鍵確認、零手工代發；第 1 週交 80 格探針（20 題×4 引擎）基線，之後每月重測與 4 層月報（加核心 5 題 3 輪波動校驗與 2 家同行對照）。只回報實測結果，不保證排名或一定被推薦，隨時可停照退款規則退。",
    payNote: MANAGED_PAY_NOTE,
  }),
  "full-geo": definePlan({
    id: "full-geo",
    label: "全代操＋GEO",
    name: "全代操＋GEO（首次 3 個月）",
    unitAmountTwd: 16800,
    months: 3,
    renewMonthly: true,
    relay: false,
    orderSource: "geo_project",
    billingText: "首次一次付 3 個月：NT$16,800 × 3",
    summary: "包含半代操 6,800 方案全部 6 大模組（每月 2 頁服務／決策頁與 8 題客服 FAQ、首月 10～15 個公開名錄與每月 4 封合作提案、每月 1 支實拍影音、80 格探針＋4 層 AI 提及報告），再由阿男動手代執行：社群每月 12 篇、3 個平台由阿男代發（每篇先給老闆確認）、Google 商家貼文阿男人工發、評論回覆經老闆確認後代貼、影片素材代剪上架 YouTube、另加每月 2 篇官網問答文。半代操是老闆一鍵確認草稿，全代操是阿男代發代剪；開始前須先做 NT$3,800 健檢。只回報實測結果，不保證排名或一定被推薦，隨時可停照退款規則退。",
    payNote: MANAGED_PAY_NOTE,
  }),
  "entry-audit": definePlan({
    id: "entry-audit",
    label: "GEO 健檢",
    name: "基礎健檢與 20 題診斷報告",
    unitAmountTwd: 3800,
    months: null,
    renewMonthly: false,
    relay: false,
    orderSource: "geo_audit_3800",
    billingText: "單次付款",
    summary: "用 20 個真實客人提問跨平台實測，5 個工作天交付《診斷報告與優先修復清單》；30 天內升級改造可全額折抵。",
    payNote: "單次付款。不加收手續費。",
  }),
});

/**
 * geo-faq3-1b（總經理 2026-11-28 裁定）：發文幫手目前只接好「官網＋Threads」，FB／IG 尚未接線。
 * 下列方案暫停「新客線上付款」（沿用 geo-plans-1 的關閉機制：按鈕不顯示、付款頁顯示原因、伺服器拒絕建單），
 * 方案設定本身保留。後台開關打不開這裡的暫停；FB、IG 接好後把這兩行拿掉即可重新開放。
 */
const PLATFORM_PENDING_MESSAGE = "FB、IG 接線完成後開放，目前暫停線上付款。現在自助版請先選「官網＋Threads」NT$590／月，想先登記可加 LINE @954pwtpz。";
export const GEO_PAY_PAUSED_PLANS = Object.freeze({
  "self-all-month": PLATFORM_PENDING_MESSAGE,
  "self-all-year": PLATFORM_PENDING_MESSAGE,
});
const isPaused = (id) => Object.prototype.hasOwnProperty.call(GEO_PAY_PAUSED_PLANS, id);

export const RENEW_MAX_MONTHS = 12;
const getPlan = (id) => (typeof id === "string" && Object.prototype.hasOwnProperty.call(GEO_PAY_PLANS, id) ? GEO_PAY_PLANS[id] : null);

export const GEO_PAY_TRADE_DESC = "阿男 GEO 實戰工坊";
export const INVOICE_MAX_AMOUNT_TWD = 199999; // 綠界信用卡單筆上限內；沒有下限
export const INVOICE_DEFAULT_EXPIRES_DAYS = 7;
export const INVOICE_MAX_EXPIRES_DAYS = 60;
const INVOICE_ORDER_SOURCES = new Set(["geo_project", "geo_audit_3800"]);

const MAX_JSON_BYTES = 8 * 1024;
const MAX_CALLBACK_BYTES = 16 * 1024;
const PLAN_CHECKOUT_PER_IP_HOUR = 10;
const INVOICE_CHECKOUT_PER_ORDER_HOUR = 10;
const INVOICE_CHECKOUT_PER_IP_HOUR = 30;
const INVOICE_VIEW_PER_IP_HOUR = 120;
const NOTIFY_RECLAIM_SECONDS = 120;
const RESEND_TIMEOUT_MS = 8000;
const DEFAULT_FROM = "阿男 GEO 實戰工坊 <noreply@cccnan.art>";

const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;
const ORDER_ID_RE = /^GP[0-9A-Z]{10,40}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const TRADE_NO_RE = /^[0-9A-Za-z]{1,20}$/;
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS geo_pay_orders (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    plan_id TEXT,
    order_source TEXT NOT NULL,
    item_name TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    buyer_email TEXT,
    contact TEXT,
    site_url TEXT,
    note TEXT,
    ref_code TEXT,
    amount_twd INTEGER NOT NULL CHECK (amount_twd > 0),
    status TEXT NOT NULL DEFAULT 'pending',
    token_hash TEXT UNIQUE,
    expires_at INTEGER,
    is_stage INTEGER NOT NULL DEFAULT 0,
    paid_at INTEGER,
    paid_amount_twd INTEGER,
    paid_trade_no TEXT,
    ecpay_trade_no TEXT,
    payment_type TEXT,
    notify_status TEXT NOT NULL DEFAULT 'none',
    notify_claimed_at INTEGER,
    settle_status TEXT NOT NULL DEFAULT 'none',
    settle_note TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_geo_pay_orders_created ON geo_pay_orders (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS geo_pay_attempts (
    merchant_trade_no TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    amount_twd INTEGER NOT NULL CHECK (amount_twd > 0),
    merchant_id TEXT NOT NULL,
    is_stage INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'created',
    ecpay_trade_no TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_geo_pay_attempts_order ON geo_pay_attempts (order_id)`,
  `CREATE TABLE IF NOT EXISTS geo_pay_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_geo_pay_events_order ON geo_pay_events (order_id)`,
  `CREATE TABLE IF NOT EXISTS geo_pay_rate (
    bucket TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL
  )`,
  // geo-plans-1：名額滿時站長可關掉某個方案的線上付款
  `CREATE TABLE IF NOT EXISTS geo_pay_plan_switch (
    plan_id TEXT PRIMARY KEY,
    online_closed INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
];

// geo-plans-1：既有的 geo_pay_orders 補欄位（期數、一期單價）。舊訂單這兩欄是空的。
const ORDER_EXTRA_COLUMNS = [
  ["period_months", "period_months INTEGER"],
  ["unit_amount_twd", "unit_amount_twd INTEGER"],
  // ref-bind-1：退款標記與付款人指紋（卡號末四碼的加密雜湊，不存卡號）
  ["refunded_at", "refunded_at INTEGER"],
  ["refund_note", "refund_note TEXT"],
  ["payer_fp", "payer_fp TEXT"],
];

async function ensureOrderColumns(db) {
  const info = await db.prepare("PRAGMA table_info(geo_pay_orders)").all();
  const have = new Set((info.results || []).map((r) => r.name));
  for (const [name, ddl] of ORDER_EXTRA_COLUMNS) {
    if (have.has(name)) continue;
    try {
      await db.prepare(`ALTER TABLE geo_pay_orders ADD COLUMN ${ddl}`).run();
    } catch (err) {
      // 兩個請求同時補欄位時，後到的會遇到「欄位已存在」，可以忽略；其他錯誤照丟
      if (!/duplicate column/i.test(String(err?.message || err))) throw err;
    }
  }
}

const schemaReady = new WeakMap();

function ensureSchema(db) {
  let p = schemaReady.get(db);
  if (!p) {
    p = (async () => {
      for (const sql of SCHEMA_STATEMENTS) await db.prepare(sql).run();
      await ensureOrderColumns(db);
    })();
    schemaReady.set(db, p);
    p.catch(() => schemaReady.delete(db));
  }
  return p;
}

// ───────────────────────── 小工具 ─────────────────────────

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function textResponse(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function fail(status, code, error, extra = {}) {
  return jsonResponse({ ok: false, code, error, ...extra }, status);
}

function cleanText(value, maxLen) {
  if (typeof value !== "string") return "";
  let out = "";
  for (const ch of value) {
    const c = ch.codePointAt(0);
    out += c < 0x20 || c === 0x7f ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/** 綠界品名：去掉分隔符號 # 與角括號。 */
function cleanItemName(value) {
  return cleanText(value, 120).replace(/[#<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

function cleanEmail(value) {
  const email = cleanText(value, 254).toLowerCase();
  return EMAIL_RE.test(email) ? email : "";
}

function cleanRefCode(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return REF_CODE_RE.test(code) ? code : null;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  let hex = "";
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
  return hex;
}

function newToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function newOrderId(nowSec) {
  return `GP${Math.floor(nowSec).toString(36).toUpperCase()}${randomHex(8).toUpperCase()}`;
}

function formatTwd(n) {
  return Number(n).toLocaleString("en-US");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTaipei(sec) {
  if (!Number.isFinite(sec)) return "";
  const d = new Date((Math.floor(sec) + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

async function readJson(request) {
  let text = "";
  try {
    text = await request.text();
  } catch {
    return null;
  }
  if (!text || encoder.encode(text).byteLength > MAX_JSON_BYTES) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function makeDeps(context) {
  const env = context?.env || {};
  const nowMs = Number.isFinite(context?.now) ? context.now : Date.now();
  const customFetch = typeof context?.fetch === "function" ? context.fetch : null;
  // Workers 上不能把全域 fetch 存成物件屬性再呼叫，所以包一層
  const fetchFn = customFetch ? (u, i) => customFetch(u, i) : (u, i) => fetch(u, i);
  return {
    env,
    db: env.DB && typeof env.DB.prepare === "function" ? env.DB : null,
    nowSec: Math.floor(nowMs / 1000),
    fetchFn,
    context,
  };
}

/** 只有本機開發位址才算「本機」；正式網域、workers.dev 都不算。 */
function isLoopbackRequest(request) {
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/**
 * 綠界設定＋目前是否為「受限測試模式」。
 * geo-pay-1b（H-1）：測試金鑰是公開的，所以掛測試金鑰時一律受限；
 * 唯一例外是「本機位址＋GEO_PAY_STAGE_PUBLIC=1」。正式網域就算誤設這個開關也不會開放。
 */
export function resolvePayMode(env, request) {
  const res = getEcpayConfig(env);
  if (!res.ok) return { ok: false, code: res.code };
  const stagePublic = String(env?.GEO_PAY_STAGE_PUBLIC ?? "").trim() === "1" && isLoopbackRequest(request);
  const restricted = res.config.isStage && !stagePublic;
  return { ok: true, config: res.config, restricted };
}

async function addEvent(db, orderId, kind, detail, nowSec) {
  const text = detail ? JSON.stringify(detail).slice(0, 600) : null;
  await db
    .prepare("INSERT INTO geo_pay_events (order_id, kind, detail, created_at) VALUES (?, ?, ?, ?)")
    .bind(orderId, kind, text, nowSec)
    .run();
}

/** 回傳 true 表示還在額度內。 */
async function hitRateLimit(db, scope, subject, limit, nowSec) {
  const hour = Math.floor(nowSec / 3600);
  const bucket = `${scope}:${(await sha256Hex(`${scope}|${subject}`)).slice(0, 32)}:${hour}`;
  await db.prepare("DELETE FROM geo_pay_rate WHERE expires_at < ?").bind(nowSec).run();
  await db
    .prepare(
      "INSERT INTO geo_pay_rate (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1"
    )
    .bind(bucket, (hour + 2) * 3600)
    .run();
  const count = await db.prepare("SELECT count FROM geo_pay_rate WHERE bucket = ?").bind(bucket).first("count");
  return Number(count) <= limit;
}

function clientIp(request) {
  return (request.headers.get("CF-Connecting-IP") || "").trim().slice(0, 64) || "unknown";
}

function displayStatus(order, nowSec) {
  if (order.status === "pending" && order.kind === "invoice" && order.expires_at && nowSec > order.expires_at) {
    return "expired";
  }
  return order.status;
}

// ───────────────────────── 建立綠界交易 ─────────────────────────

async function createAttempt(deps, order, config, origin) {
  const { db, nowSec } = deps;
  const amount = Number(order.amount_twd);
  let merchantTradeNo = "";
  for (let i = 0; i < 3; i += 1) {
    merchantTradeNo = generateMerchantTradeNo(nowSec);
    try {
      await db
        .prepare(
          "INSERT INTO geo_pay_attempts (merchant_trade_no, order_id, amount_twd, merchant_id, is_stage, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'created', ?, ?)"
        )
        .bind(merchantTradeNo, order.id, amount, config.merchantId, config.isStage ? 1 : 0, nowSec, nowSec)
        .run();
      break;
    } catch (err) {
      if (i === 2) throw err;
    }
  }
  const params = await buildEcpayCheckoutParams({
    config,
    merchantTradeNo,
    tradeDateSeconds: nowSec,
    totalAmountTwd: amount,
    itemName: order.item_name,
    tradeDesc: GEO_PAY_TRADE_DESC,
    returnUrl: `${origin}/api/pay/ecpay-return`,
    clientBackUrl: `${origin}/pay/?o=${order.id}`,
    paymentInfoUrl: `${origin}/api/pay/ecpay-payment-info`,
    orderId: order.id,
  });
  return {
    ok: true,
    order_id: order.id,
    item_name: order.item_name,
    amount_twd: amount,
    is_test: Boolean(config.isStage),
    action_url: config.actionUrl,
    params,
  };
}

/** 受限測試模式下只有站長能走付款流程。 */
async function gateStage(deps, mode, request) {
  if (!mode.restricted) return true;
  const isAdmin = deps.context?.isAdmin;
  return typeof isAdmin === "function" ? Boolean(await isAdmin(request)) : false;
}

const NOT_OPEN_MESSAGE = "線上付款即將開放，目前請先加 LINE @954pwtpz 由阿男提供付款方式。";
const PLAN_CLOSED_MESSAGE = "這個方案本月名額已滿，線上付款先關閉。想排下一個名額請加 LINE @954pwtpz。";

/** 回傳不能線上付款的方案 id 集合：站長關掉的（名額滿）＋程式暫停的（geo-faq3-1b）。 */
async function closedPlanIds(db) {
  const res = await db.prepare("SELECT plan_id FROM geo_pay_plan_switch WHERE online_closed = 1").all();
  return new Set([...(res.results || []).map((r) => r.plan_id), ...Object.keys(GEO_PAY_PAUSED_PLANS)]);
}

/** 關閉原因：程式暫停的用暫停說明，其他是名額滿。 */
const closedMessage = (id) => (isPaused(id) ? GEO_PAY_PAUSED_PLANS[id] : PLAN_CLOSED_MESSAGE);

function publicPlanView(plan) {
  return {
    id: plan.id,
    name: plan.name,
    label: plan.label,
    amount_twd: plan.amountTwd,
    unit_amount_twd: plan.unitAmountTwd,
    months: plan.months,
    billing_text: plan.billingText,
    summary: plan.summary,
    pay_note: plan.payNote,
  };
}

// ───────────────────────── 公開端點 ─────────────────────────

export async function handlePlanInfo(context) {
  const deps = makeDeps(context);
  const id = new URL(context.request.url).searchParams.get("id") || "";
  const plan = getPlan(id);
  if (!plan) return fail(404, "PLAN_NOT_FOUND", "找不到這個方案。");
  const mode = resolvePayMode(deps.env, context.request);
  const available = mode.ok && Boolean(deps.db) && (await gateStage(deps, mode, context.request));
  let closed = isPaused(plan.id);
  if (deps.db) {
    await ensureSchema(deps.db);
    closed = (await closedPlanIds(deps.db)).has(plan.id);
  }
  return jsonResponse({
    ok: true,
    plan: publicPlanView(plan),
    online_available: available && !closed,
    closed,
    paused: isPaused(plan.id),
    closed_message: closed ? closedMessage(plan.id) : "",
    is_test: mode.ok ? Boolean(mode.config.isStage) : false,
  });
}

/** 首頁用：一次回所有方案能不能線上付款（金額也由這裡給，首頁不自己算）。 */
export async function handlePlansList(context) {
  const deps = makeDeps(context);
  const mode = resolvePayMode(deps.env, context.request);
  const available = mode.ok && Boolean(deps.db) && (await gateStage(deps, mode, context.request));
  let closed = new Set(Object.keys(GEO_PAY_PAUSED_PLANS));
  if (deps.db) {
    await ensureSchema(deps.db);
    closed = await closedPlanIds(deps.db);
  }
  return jsonResponse({
    ok: true,
    is_test: mode.ok ? Boolean(mode.config.isStage) : false,
    plans: Object.values(GEO_PAY_PLANS).map((plan) => ({
      id: plan.id,
      amount_twd: plan.amountTwd,
      unit_amount_twd: plan.unitAmountTwd,
      months: plan.months,
      closed: closed.has(plan.id),
      paused: isPaused(plan.id),
      closed_message: closed.has(plan.id) ? closedMessage(plan.id) : "",
      online_available: available && !closed.has(plan.id),
    })),
  });
}

export async function handlePlanCheckout(context) {
  const deps = makeDeps(context);
  const { db, nowSec } = deps;
  const request = context.request;
  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "此端點僅支援 POST。");
  const mode = resolvePayMode(deps.env, request);
  if (!mode.ok || !db) return fail(503, "ONLINE_PAY_NOT_CONFIGURED", NOT_OPEN_MESSAGE);
  if (!(await gateStage(deps, mode, request))) return fail(403, "ONLINE_PAY_NOT_OPEN", NOT_OPEN_MESSAGE);

  const body = await readJson(request);
  if (!body) return fail(400, "INVALID_JSON", "請求格式不正確。");
  const plan = getPlan(body.plan_id);
  if (!plan) return fail(400, "PLAN_NOT_FOUND", "找不到這個方案，請回方案頁重新選擇。");
  const customerName = cleanText(body.customer_name, 60);
  if (!customerName) return fail(400, "MISSING_NAME", "請填寫稱呼或店名。");
  const buyerEmail = cleanEmail(body.buyer_email);
  if (!buyerEmail) return fail(400, "INVALID_EMAIL", "請填寫正確的 Email，後續聯絡會寄到這裡。");

  await ensureSchema(db);
  // geo-plans-1：名額滿被站長關掉的方案不能線上付款（不建單、不送綠界）
  // geo-faq3-1b：程式暫停的方案（FB、IG 未接線）同樣 409、不建單，訊息寫暫停原因
  if ((await closedPlanIds(db)).has(plan.id)) return fail(409, "PLAN_CLOSED", closedMessage(plan.id));
  if (!(await hitRateLimit(db, "plan-ip", clientIp(request), PLAN_CHECKOUT_PER_IP_HOUR, nowSec))) {
    return fail(429, "TOO_MANY_REQUESTS", "操作太頻繁，請一小時後再試，或加 LINE @954pwtpz。");
  }

  const order = {
    id: newOrderId(nowSec),
    amount_twd: plan.amountTwd, // 金額、期數只看伺服器方案表；body 裡的金額／月數欄位一律不讀
    item_name: cleanItemName(plan.name),
  };
  await db
    .prepare(
      `INSERT INTO geo_pay_orders
        (id, kind, plan_id, order_source, item_name, customer_name, buyer_email, contact, site_url, ref_code,
         amount_twd, period_months, unit_amount_twd, status, is_stage, created_by, created_at, updated_at)
       VALUES (?, 'plan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 'customer', ?, ?)`
    )
    .bind(
      order.id,
      plan.id,
      plan.orderSource,
      order.item_name,
      customerName,
      buyerEmail,
      cleanText(body.contact, 80) || null,
      cleanText(body.site_url, 200) || null,
      cleanRefCode(body.ref_code),
      order.amount_twd,
      plan.months,
      plan.unitAmountTwd,
      mode.config.isStage ? 1 : 0,
      nowSec,
      nowSec
    )
    .run();
  await addEvent(db, order.id, "created", { kind: "plan", plan_id: plan.id }, nowSec);
  return jsonResponse(await createAttempt(deps, order, mode.config, new URL(request.url).origin));
}

async function findInvoiceByToken(db, token) {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  const hash = await sha256Hex(token);
  return db.prepare("SELECT * FROM geo_pay_orders WHERE token_hash = ? AND kind = 'invoice'").bind(hash).first();
}

export async function handleInvoiceView(context) {
  const deps = makeDeps(context);
  const { db, nowSec } = deps;
  const request = context.request;
  if (!db) return fail(503, "ONLINE_PAY_NOT_CONFIGURED", NOT_OPEN_MESSAGE);
  await ensureSchema(db);
  if (!(await hitRateLimit(db, "inv-view-ip", clientIp(request), INVOICE_VIEW_PER_IP_HOUR, nowSec))) {
    return fail(429, "TOO_MANY_REQUESTS", "操作太頻繁，請稍後再試。");
  }
  const order = await findInvoiceByToken(db, new URL(request.url).searchParams.get("t") || "");
  if (!order) return fail(404, "INVOICE_NOT_FOUND", "找不到這張付款單，連結可能已更新，請向阿男索取新的付款連結。");
  const mode = resolvePayMode(deps.env, request);
  const status = displayStatus(order, nowSec);
  return jsonResponse({
    ok: true,
    invoice: {
      customer_name: order.customer_name,
      item_name: order.item_name,
      amount_twd: order.amount_twd,
      status: status === "paid_review" ? "paid" : status,
      expires_at: order.expires_at,
    },
    online_available: mode.ok && (await gateStage(deps, mode, request)),
    is_test: mode.ok ? Boolean(mode.config.isStage) : false,
  });
}

export async function handleInvoiceCheckout(context) {
  const deps = makeDeps(context);
  const { db, nowSec } = deps;
  const request = context.request;
  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "此端點僅支援 POST。");
  const mode = resolvePayMode(deps.env, request);
  if (!mode.ok || !db) return fail(503, "ONLINE_PAY_NOT_CONFIGURED", NOT_OPEN_MESSAGE);
  const body = await readJson(request);
  if (!body) return fail(400, "INVALID_JSON", "請求格式不正確。");
  await ensureSchema(db);
  if (!(await hitRateLimit(db, "inv-co-ip", clientIp(request), INVOICE_CHECKOUT_PER_IP_HOUR, nowSec))) {
    return fail(429, "TOO_MANY_REQUESTS", "操作太頻繁，請稍後再試。");
  }
  const order = await findInvoiceByToken(db, body.token);
  if (!order) return fail(404, "INVOICE_NOT_FOUND", "找不到這張付款單，連結可能已更新，請向阿男索取新的付款連結。");
  if (order.status === "paid" || order.status === "paid_review") {
    return fail(409, "ALREADY_PAID", "這張付款單已經付款完成，不需要再付一次。");
  }
  if (order.status === "void") return fail(410, "INVOICE_VOID", "這張付款單已作廢，請向阿男索取新的付款連結。");
  if (order.status !== "pending") return fail(409, "INVOICE_NOT_PAYABLE", "這張付款單目前不能付款。");
  if (order.expires_at && nowSec > order.expires_at) {
    return fail(410, "INVOICE_EXPIRED", "這張付款單已過期，請向阿男索取新的付款連結。");
  }
  if (!(await gateStage(deps, mode, request))) return fail(403, "ONLINE_PAY_NOT_OPEN", NOT_OPEN_MESSAGE);
  if (!(await hitRateLimit(db, "inv-co-order", order.id, INVOICE_CHECKOUT_PER_ORDER_HOUR, nowSec))) {
    return fail(429, "TOO_MANY_REQUESTS", "操作太頻繁，請稍後再試。");
  }
  // 金額只看 D1 裡這張付款單
  return jsonResponse(await createAttempt(deps, order, mode.config, new URL(request.url).origin));
}

export async function handleOrderStatus(context) {
  const deps = makeDeps(context);
  const { db, nowSec } = deps;
  const id = new URL(context.request.url).searchParams.get("o") || "";
  if (!db || !ORDER_ID_RE.test(id)) return fail(404, "ORDER_NOT_FOUND", "找不到這筆訂單。");
  await ensureSchema(db);
  const order = await db
    .prepare("SELECT id, kind, item_name, amount_twd, status, expires_at, paid_at, is_stage FROM geo_pay_orders WHERE id = ?")
    .bind(id)
    .first();
  if (!order) return fail(404, "ORDER_NOT_FOUND", "找不到這筆訂單。");
  const status = displayStatus(order, nowSec);
  return jsonResponse({
    ok: true,
    order_id: order.id,
    item_name: order.item_name,
    amount_twd: order.amount_twd,
    status: status === "paid_review" ? "paid" : status,
    paid_at: order.paid_at,
    is_test: Boolean(order.is_stage),
  });
}

// ───────────────────────── 通知阿男 ─────────────────────────

async function sendOwnerMail(deps, subject, rows) {
  const { env, fetchFn } = deps;
  const apiKey = typeof env.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  const to = cleanEmail(env.GEO_PAY_NOTIFY_EMAIL) || cleanEmail(env.ADMIN_NOTIFY_EMAIL);
  if (!apiKey || !to) return { ok: false, skipped: true };
  const from =
    typeof env.RESEND_FROM === "string" && env.RESEND_FROM.trim()
      ? env.RESEND_FROM.replace(/[\r\n]+/g, " ").trim()
      : DEFAULT_FROM;
  const text = rows.map(([k, v]) => `${k}：${v}`).join("\n");
  const html =
    `<table cellpadding="6" style="border-collapse:collapse;font-size:15px">` +
    rows
      .map(([k, v]) => `<tr><td style="color:#666;white-space:nowrap">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
      .join("") +
    `</table>`;
  try {
    const resp = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: subject.replace(/[\r\n]+/g, " ").slice(0, 200), html, text }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    return { ok: Boolean(resp?.ok) };
  } catch {
    return { ok: false };
  }
}

function orderMailRows(order, extra = []) {
  const settleLabel = {
    settled: "已自動結算推薦",
    failed: "推薦結算失敗（系統會再試，或到後台按「補結算」）",
    pending: "推薦結算處理中",
    skipped_no_ref: "沒有推薦碼，不需結算",
    skipped_stage: "測試金鑰模式，不結算",
    skipped_review: "待人工處理，未結算",
    cancelled_refunded: "已退款，不結算推薦",
  }[order.settle_status] || order.settle_status;
  const plan = getPlan(order.plan_id);
  const planRows = [];
  if (plan) planRows.push(["方案", plan.label]);
  if (order.period_months) {
    const unit = plan && plan.renewMonthly && order.unit_amount_twd ? `（每月 NT$${formatTwd(order.unit_amount_twd)}）` : "";
    planRows.push(["期數", `${order.period_months} 個月${unit}`]);
  }
  if (plan?.relay) {
    planRows.push(["發文幫手", `請人工開通或延長 ${order.period_months || plan.months} 個月（系統還不會自動延長）`]);
  }
  return [
    ...extra,
    ["訂單編號", order.id],
    ["品項", order.item_name],
    ...planRows,
    ["金額", `NT$${formatTwd(order.paid_amount_twd ?? order.amount_twd)}`],
    ["客戶", order.customer_name],
    ["Email", order.buyer_email || "（未填）"],
    ["LINE／電話", order.contact || "（未填）"],
    ["網站", order.site_url || "（未填）"],
    ["付款方式", order.payment_type || ""],
    ["綠界交易編號", order.ecpay_trade_no || ""],
    ["付款時間", formatTaipei(order.paid_at)],
    ["推薦碼", order.ref_code || "（無）"],
    ["推薦結算", `${settleLabel}${order.settle_note ? `｜${order.settle_note}` : ""}`],
    ["後台", "https://anangeo.com/admin/"],
  ];
}

const stagePrefix = (order) => (order.is_stage ? "【測試】" : "");

// ───────────────────────── 入帳後處理（結算＋通知，可重入） ─────────────────────────

// ref-bind-1b：還可能再送帳本結算的狀態；退款後要改成 cancelled_refunded（不可再結算）
const SETTLE_OPEN_STATUSES = ["pending", "failed"];
const SETTLE_CANCELLED_REFUNDED = "cancelled_refunded";
const SETTLE_CANCELLED_NOTE = "訂單已退款，不結算推薦";

/** 已退款的訂單：把還沒結算完的狀態改成不可再結算。只動 pending／failed，重複呼叫安全。 */
function cancelSettleForRefund(db, orderId, nowSec) {
  return db
    .prepare(
      `UPDATE geo_pay_orders SET settle_status = ?, settle_note = ?, updated_at = ?
       WHERE id = ? AND refunded_at IS NOT NULL AND settle_status IN ('pending', 'failed')`
    )
    .bind(SETTLE_CANCELLED_REFUNDED, SETTLE_CANCELLED_NOTE, nowSec, orderId)
    .run();
}

/** 通報帳本「這筆訂單已退款」：有獎勵就扣回；沒有也會記下來，之後再送結算不發。 */
async function hubClawbackOrder(deps, order) {
  const hubSource = hubOrderSource(order, deps.env);
  try {
    const hub =
      deps.context?.pointsHub !== undefined
        ? deps.context.pointsHub
        : createPointsHubClientFromEnv(deps.env, { fetcher: deps.fetchFn });
    if (!hub) return { ok: false, status: 503, error: "POINTS_HUB_NOT_CONFIGURED" };
    return await hub.clawbackOrder({
      orderSource: hubSource,
      orderRef: order.id,
      reason: "order_refunded",
      idempotencyKey: `geo-pay-refund:${hubSource}:${order.id}`,
    });
  } catch {
    return { ok: false, status: 502, error: "POINTS_HUB_UNREACHABLE" };
  }
}

/**
 * 已退款但結算還沒收尾的訂單：再通報帳本一次（舊版標記退款時沒通報；重複通報安全），成功才改成不可再結算。
 * 回傳 true＝已收尾；false＝帳本暫時連不上，狀態不動、之後再試。不論成功與否都不會送結算。
 */
async function closeRefundedSettle(deps, order) {
  const cb = await hubClawbackOrder(deps, order);
  if (!cb?.ok) return false;
  await cancelSettleForRefund(deps.db, order.id, deps.nowSec);
  return true;
}

async function settleReferral(deps, order) {
  const { db, env, nowSec, fetchFn, context } = deps;
  if (order.status !== "paid" || !SETTLE_OPEN_STATUSES.includes(order.settle_status)) return { done: true };
  // ref-bind-1b：已退款的訂單一律不結算（補結算、綠界重送通知都走這裡）；順手把狀態改成不可再結算
  if (order.refunded_at) return { done: await closeRefundedSettle(deps, order) };
  const save = (status, note) =>
    db
      .prepare("UPDATE geo_pay_orders SET settle_status = ?, settle_note = ?, updated_at = ? WHERE id = ?")
      .bind(status, note ? String(note).slice(0, 200) : null, nowSec, order.id)
      .run();

  const bindV2 = isRefBindV2(env);
  if (!order.ref_code && !(bindV2 && order.buyer_email)) {
    await save("skipped_no_ref", null);
    return { done: true };
  }
  const hubSource = hubOrderSource(order, env);
  if (!order.buyer_email) {
    await save("failed", "有推薦碼但沒有客戶 Email，請到「線下成交登錄」人工補登");
    return { done: true };
  }
  let res;
  try {
    const hub =
      context?.pointsHub !== undefined ? context.pointsHub : createPointsHubClientFromEnv(env, { fetcher: fetchFn });
    if (!hub) {
      res = { ok: false, status: 503, error: "POINTS_HUB_NOT_CONFIGURED" };
    } else {
      res = await hub.settleOfflineDeal({
        buyerEmail: order.buyer_email,
        orderSource: hubSource,
        orderRef: order.id,
        grossCashTwd: Number(order.paid_amount_twd),
        directCostTwd: 0,
        refCodeOrShop: order.ref_code || "",
        idempotencyKey: `geo-pay:${hubSource}:${order.id}`,
        ...(bindV2 && order.payer_fp ? { payerCard4Hash: order.payer_fp } : {}),
      });
    }
  } catch {
    res = { ok: false, status: 502, error: "POINTS_HUB_UNREACHABLE" };
  }
  // ref-bind-1b：送帳本的這段時間站長剛好按了「已退款」→ 不記成已結算，並請帳本把剛結的沖掉
  const latest = await db.prepare("SELECT refunded_at FROM geo_pay_orders WHERE id = ?").bind(order.id).first();
  if (latest?.refunded_at) {
    if (await closeRefundedSettle(deps, order)) return { done: true };
    await save("failed", "訂單已退款，但通知帳本沖銷沒有成功，系統會再試");
    return { done: false };
  }
  if (res?.ok) {
    // 帳本認得這筆已退款（例如別的管道先通報了）：不算結算
    if (res.reason === "ORDER_REFUNDED") {
      await save(SETTLE_CANCELLED_REFUNDED, SETTLE_CANCELLED_NOTE);
      return { done: true };
    }
    const commission = Number(res.commission?.commission_twd ?? res.commission_twd ?? 0);
    const note =
      res.reward_type === "partner_commission"
        ? `夥伴分潤 NT$${formatTwd(commission)}`
        : res.points_awarded
          ? `推薦人 +${res.points_awarded} 點`
          : "已記錄（無符合條件的推薦人或已達上限）";
    await save("settled", note);
    await addEvent(db, order.id, "settled", { reward_type: res.reward_type || null, commission_twd: commission }, nowSec);
    return { done: true };
  }
  const status = Number(res?.status) || 502;
  const code = String(res?.error || res?.code || "HUB_ERROR").slice(0, 60);
  await save("failed", `points-hub ${status} ${code}`);
  // 4xx 是資料問題，重送也不會好：交給後台人工補；5xx／連不上才請綠界重送
  return { done: status >= 400 && status < 500 };
}

async function notifyPaid(deps, orderId) {
  const { db, nowSec } = deps;
  const claim = await db
    .prepare(
      `UPDATE geo_pay_orders SET notify_status = 'sending', notify_claimed_at = ?
       WHERE id = ? AND (notify_status IN ('pending', 'failed') OR (notify_status = 'sending' AND notify_claimed_at < ?))`
    )
    .bind(nowSec, orderId, nowSec - NOTIFY_RECLAIM_SECONDS)
    .run();
  if (!claim.meta?.changes) return { done: true };
  const order = await db.prepare("SELECT * FROM geo_pay_orders WHERE id = ?").bind(orderId).first();
  const review = order.status === "paid_review";
  const subject = review
    ? `${stagePrefix(order)}【GEO 待處理】已作廢的付款單收到款 NT$${formatTwd(order.paid_amount_twd)}｜${order.customer_name}`
    : `${stagePrefix(order)}【GEO 已收款】NT$${formatTwd(order.paid_amount_twd)}｜${order.item_name}｜${order.customer_name}`;
  const extra = review
    ? [["請處理", "這張付款單作廢後才收到款項（例如客戶先取了 ATM 帳號）。請聯絡客戶確認要履約或到綠界後台退款。系統沒有自動結算推薦。"]]
    : [];
  const res = await sendOwnerMail(deps, subject, orderMailRows(order, extra));
  const status = res.ok ? "sent" : res.skipped ? "skipped" : "failed";
  await db.prepare("UPDATE geo_pay_orders SET notify_status = ? WHERE id = ?").bind(status, orderId).run();
  return { done: status !== "failed" };
}

/** 已入帳的訂單：補做還沒完成的結算與通知。重複呼叫安全。 */
export async function finalizePaidOrder(deps, orderId) {
  const order = await deps.db.prepare("SELECT * FROM geo_pay_orders WHERE id = ?").bind(orderId).first();
  if (!order) return { done: false };
  const settle = await settleReferral(deps, order);
  const notify = await notifyPaid(deps, orderId);
  return { done: settle.done && notify.done };
}

// ───────────────────────── 綠界通知共用：讀表單、驗簽、驗特店、找訂單 ─────────────────────────

/** 成功回 { ok:true, deps, mode, params, tradeNo, attempt, order }；失敗回 { ok:false, response }，且不碰訂單。 */
async function loadVerifiedCallback(context) {
  const deps = makeDeps(context);
  const { db } = deps;
  const request = context.request;
  const stop = (body, status) => ({ ok: false, response: textResponse(body, status) });
  if (request.method !== "POST") return stop("0|Method Not Allowed", 405);
  const mode = resolvePayMode(deps.env, request);
  if (!mode.ok || !db) return stop("0|Not Configured", 503);
  // geo-pay-1b（H-1）：受限測試模式＝掛的是綠界公開測試金鑰，任何人都簽得出「已付款」。
  // 所以這時付款通知、取號通知一律拒絕（不讀內容、不碰資料庫）；要測完整入帳流程請在本機測。
  if (mode.restricted) return stop("0|Order Not Allowed", 403);
  const { config } = mode;

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return stop("0|Invalid Payload", 400);
  }
  if (!raw || encoder.encode(raw).byteLength > MAX_CALLBACK_BYTES) return stop("0|Invalid Payload", 400);
  const params = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    if (Object.prototype.hasOwnProperty.call(params, k)) return stop("0|Invalid Payload", 400);
    params[k] = v;
  }

  // 1. 驗簽（失敗就停，不碰訂單）
  if (!(await verifyCheckMacValue(params, config.hashKey, config.hashIv))) {
    return stop("0|CheckMacValue Error", 400);
  }
  // 2. 特店編號
  if (params.MerchantID !== config.merchantId) return stop("0|MerchantID Error", 400);

  // 3. 找交易
  const tradeNo = params.MerchantTradeNo || "";
  if (!TRADE_NO_RE.test(tradeNo)) return stop("0|Order Not Found", 404);
  await ensureSchema(db);
  const attempt = await db.prepare("SELECT * FROM geo_pay_attempts WHERE merchant_trade_no = ?").bind(tradeNo).first();
  if (!attempt || attempt.merchant_id !== config.merchantId) return stop("0|Order Not Found", 404);
  const order = await db.prepare("SELECT * FROM geo_pay_orders WHERE id = ?").bind(attempt.order_id).first();
  if (!order) return stop("0|Order Not Found", 404);
  if (params.CustomField1 && params.CustomField1 !== order.id) return stop("0|Order Not Found", 404);
  return { ok: true, deps, mode, params, tradeNo, attempt, order };
}

// ───────────────────────── 綠界取號通知（PaymentInfoURL）：客人還沒付錢，只記錄 ─────────────────────────

export async function handleEcpayPaymentInfo(context) {
  const cb = await loadVerifiedCallback(context);
  if (!cb.ok) return cb.response;
  const { deps, params, tradeNo, order } = cb;
  // 只記「客人取了 ATM 帳號／超商代碼、繳費期限」；絕不改訂單狀態、不通知、不結算
  await addEvent(
    deps.db,
    order.id,
    "payment_info",
    {
      trade: tradeNo,
      rtn: String(params.RtnCode ?? "").slice(0, 12),
      type: cleanText(params.PaymentType, 40),
      expire: cleanText(params.ExpireDate, 30),
    },
    deps.nowSec
  );
  return textResponse("1|OK", 200);
}

// ───────────────────────── 綠界付款結果通知（ReturnURL） ─────────────────────────

export async function handleEcpayReturn(context) {
  const cb = await loadVerifiedCallback(context);
  if (!cb.ok) return cb.response;
  const { deps, mode, params, tradeNo, attempt, order } = cb;
  const { db, nowSec } = deps;
  const { config } = mode;

  // 4. 金額比對
  const amtText = params.TradeAmt ?? "";
  const amt = /^\d{1,9}$/.test(amtText) ? Number(amtText) : NaN;
  if (amt !== Number(order.amount_twd) || amt !== Number(attempt.amount_twd)) {
    await addEvent(db, order.id, "amount_mismatch", { got: String(amtText).slice(0, 20), expected: order.amount_twd, trade: tradeNo }, nowSec);
    return textResponse("0|TradeAmt Error", 400);
  }

  // 5. 不是付款成功（失敗、取號等）：只記錄
  if (params.RtnCode !== "1") {
    await addEvent(db, order.id, "not_paid", { rtn: String(params.RtnCode ?? "").slice(0, 12), trade: tradeNo }, nowSec);
    return textResponse("1|OK", 200);
  }
  // 6. 正式環境忽略綠界後台的「模擬付款」
  if (params.SimulatePaid === "1" && !config.isStage) {
    await addEvent(db, order.id, "simulate_ignored", { trade: tradeNo }, nowSec);
    return textResponse("1|OK", 200);
  }

  const ecpayTradeNo = cleanText(params.TradeNo, 40);
  const paymentType = cleanText(params.PaymentType, 40);
  // ref-bind-1：帳號綁定模式下，有買家信箱就送帳本（不需要訂單帶推薦碼）
  const needsSettle = Boolean(order.ref_code) || (isRefBindV2(deps.env) && Boolean(order.buyer_email));
  const initialSettle = !needsSettle ? "skipped_no_ref" : mode.restricted ? "skipped_stage" : "pending";
  const payerFp = await cardFingerprint(deps.env, params);

  // 7. 原子入帳：只有 pending → paid 會成功一次
  const paid = await db
    .prepare(
      `UPDATE geo_pay_orders
       SET status = 'paid', paid_at = ?, paid_amount_twd = ?, paid_trade_no = ?, ecpay_trade_no = ?, payment_type = ?,
           notify_status = 'pending', settle_status = ?, is_stage = ?, updated_at = ?, payer_fp = ?
       WHERE id = ? AND status = 'pending'`
    )
    .bind(nowSec, amt, tradeNo, ecpayTradeNo, paymentType, initialSettle, config.isStage ? 1 : 0, nowSec, payerFp, order.id)
    .run();

  if (paid.meta?.changes) {
    await db
      .prepare("UPDATE geo_pay_attempts SET status = 'paid', ecpay_trade_no = ?, updated_at = ? WHERE merchant_trade_no = ?")
      .bind(ecpayTradeNo, nowSec, tradeNo)
      .run();
    await addEvent(db, order.id, "paid", { trade: tradeNo, ecpay: ecpayTradeNo, amount: amt, type: paymentType }, nowSec);
    // geo-plans-1：有期數的方案記一筆。發文幫手（anan-social-relay）目前沒有「訂閱到期」欄位，
    // 所以自助版只記錄 relay_extend=manual_pending，由阿男人工開通／延長。只在原子入帳成功這一次寫。
    if (order.period_months) {
      const paidPlan = getPlan(order.plan_id);
      await addEvent(
        db,
        order.id,
        "period_recorded",
        { plan: order.plan_id || null, months: order.period_months, relay_extend: paidPlan?.relay ? "manual_pending" : "not_applicable" },
        nowSec
      );
    }
    const fin = await finalizePaidOrder(deps, order.id);
    return fin.done ? textResponse("1|OK", 200) : textResponse("0|Retry Later", 500);
  }

  const current = await db.prepare("SELECT * FROM geo_pay_orders WHERE id = ?").bind(order.id).first();

  // 8a. 作廢後才收到款：改成「待人工處理」，通知阿男，不結算
  if (current.status === "void") {
    const review = await db
      .prepare(
        `UPDATE geo_pay_orders
         SET status = 'paid_review', paid_at = ?, paid_amount_twd = ?, paid_trade_no = ?, ecpay_trade_no = ?, payment_type = ?,
             notify_status = 'pending', settle_status = 'skipped_review', updated_at = ?
         WHERE id = ? AND status = 'void'`
      )
      .bind(nowSec, amt, tradeNo, ecpayTradeNo, paymentType, nowSec, order.id)
      .run();
    if (review.meta?.changes) {
      await db
        .prepare("UPDATE geo_pay_attempts SET status = 'paid', ecpay_trade_no = ?, updated_at = ? WHERE merchant_trade_no = ?")
        .bind(ecpayTradeNo, nowSec, tradeNo)
        .run();
      await addEvent(db, order.id, "paid_after_void", { trade: tradeNo, ecpay: ecpayTradeNo, amount: amt }, nowSec);
    }
    const fin = await notifyPaid(deps, order.id);
    return fin.done ? textResponse("1|OK", 200) : textResponse("0|Retry Later", 500);
  }

  // 8b. 同一筆交易的通知重送：只補沒做完的結算／通知
  if (current.paid_trade_no === tradeNo) {
    const fin = current.status === "paid" ? await finalizePaidOrder(deps, order.id) : await notifyPaid(deps, order.id);
    return fin.done ? textResponse("1|OK", 200) : textResponse("0|Retry Later", 500);
  }

  // 8c. 同一張單的另一筆交易也成功＝重複付款：不再記帳，通知阿男退款（每筆交易只通知一次）
  const dup = await db
    .prepare("UPDATE geo_pay_attempts SET status = 'duplicate', ecpay_trade_no = ?, updated_at = ? WHERE merchant_trade_no = ? AND status = 'created'")
    .bind(ecpayTradeNo, nowSec, tradeNo)
    .run();
  if (dup.meta?.changes) {
    await addEvent(db, order.id, "duplicate_payment", { trade: tradeNo, ecpay: ecpayTradeNo, amount: amt }, nowSec);
    await sendOwnerMail(
      deps,
      `${stagePrefix(current)}【GEO 重複付款】NT$${formatTwd(amt)} 請退款｜${current.customer_name}`,
      [
        ["請處理", "同一張訂單收到第二筆成功付款，系統只記帳一次。請到綠界後台把下面這筆退款。"],
        ["訂單編號", current.id],
        ["品項", current.item_name],
        ["客戶", current.customer_name],
        ["重複的綠界交易編號", ecpayTradeNo],
        ["重複的特店交易編號", tradeNo],
        ["金額", `NT$${formatTwd(amt)}`],
        ["原本入帳的綠界交易編號", current.ecpay_trade_no || ""],
      ]
    );
  }
  return textResponse("1|OK", 200);
}

// ───────────────────────── 後台（呼叫端已驗證站長身分） ─────────────────────────

const ADMIN_ORDER_COLUMNS = `o.id, o.kind, o.plan_id, o.order_source, o.item_name, o.customer_name, o.buyer_email, o.contact,
  o.site_url, o.note, o.ref_code, o.amount_twd, o.status, o.expires_at, o.is_stage, o.paid_at, o.paid_amount_twd,
  o.ecpay_trade_no, o.payment_type, o.notify_status, o.settle_status, o.settle_note, o.created_by, o.created_at,
  o.period_months, o.unit_amount_twd, o.refunded_at, o.refund_note`;

function adminOrderView(row, nowSec) {
  return {
    ...row,
    raw_status: row.status,
    status: displayStatus(row, nowSec),
    is_stage: Boolean(row.is_stage),
    plan_label: getPlan(row.plan_id)?.label || "",
  };
}

async function adminPlanList(db) {
  const closed = await closedPlanIds(db);
  return Object.values(GEO_PAY_PLANS).map((plan) => ({
    id: plan.id,
    label: plan.label,
    amount_twd: plan.amountTwd,
    unit_amount_twd: plan.unitAmountTwd,
    months: plan.months,
    renew_monthly: plan.renewMonthly,
    billing_text: plan.billingText,
    online_closed: closed.has(plan.id),
    paused: isPaused(plan.id),
    paused_reason: isPaused(plan.id) ? GEO_PAY_PAUSED_PLANS[plan.id] : "",
  }));
}

/**
 * /api/admin/pay/* 的處理。呼叫前必須已確認是站長（admin.js 會擋未登入與合夥人）。
 * subPath 例：/invoices、/orders、/invoices/void、/invoices/relink、/orders/settle-retry
 */
export async function handleAdminPay(context, subPath) {
  const deps = makeDeps(context);
  const { db, nowSec } = deps;
  const request = context.request;
  if (!db) return fail(503, "DB_NOT_CONFIGURED", "尚未連接 D1 資料庫，無法使用線上付款。");
  await ensureSchema(db);
  const origin = new URL(request.url).origin;
  const mode = resolvePayMode(deps.env, request);
  const modeInfo = {
    configured: mode.ok,
    is_test: mode.ok ? Boolean(mode.config.isStage) : false,
    restricted: mode.ok ? Boolean(mode.restricted) : false,
  };

  if (subPath === "/orders") {
    if (request.method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "此端點僅支援 GET。");
    const res = await db
      .prepare(
        `SELECT ${ADMIN_ORDER_COLUMNS},
           (SELECT COUNT(*) FROM geo_pay_events e WHERE e.order_id = o.id AND e.kind = 'duplicate_payment') AS duplicate_count
         FROM geo_pay_orders o ORDER BY o.created_at DESC, o.rowid DESC LIMIT 200`
      )
      .all();
    return jsonResponse({ ok: true, mode: modeInfo, orders: (res.results || []).map((r) => adminOrderView(r, nowSec)) });
  }

  if (subPath === "/plans") {
    if (request.method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "此端點僅支援 GET。");
    return jsonResponse({ ok: true, mode: modeInfo, plans: await adminPlanList(db) });
  }

  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "此端點僅支援 POST。");
  const body = await readJson(request);
  if (!body) return fail(400, "INVALID_JSON", "請求格式不正確。");

  // geo-plans-1：名額滿了就關掉某個方案的「線上付款」按鈕（只影響新客自己按；續費付款單照開）
  if (subPath === "/plans/toggle") {
    const plan = getPlan(body.plan_id);
    if (!plan) return fail(400, "PLAN_NOT_FOUND", "找不到這個方案。");
    if (typeof body.closed !== "boolean") return fail(400, "INVALID_CLOSED", "請指定要關閉（true）或開放（false）。");
    await db
      .prepare(
        "INSERT INTO geo_pay_plan_switch (plan_id, online_closed, updated_at) VALUES (?, ?, ?) ON CONFLICT(plan_id) DO UPDATE SET online_closed = excluded.online_closed, updated_at = excluded.updated_at"
      )
      .bind(plan.id, body.closed ? 1 : 0, nowSec)
      .run();
    return jsonResponse({ ok: true, plans: await adminPlanList(db) });
  }

  if (subPath === "/invoices") {
    const customerName = cleanText(body.customer_name, 60);
    if (!customerName) return fail(400, "MISSING_NAME", "請填寫客戶名稱。");
    // geo-plans-1：選了方案＝續費付款單，金額由伺服器方案表算（月費 × 月數），不看站長填的金額與品項
    const hasPlan = body.plan_id !== undefined && body.plan_id !== null && body.plan_id !== "";
    const invPlan = hasPlan ? getPlan(body.plan_id) : null;
    if (hasPlan && !invPlan) return fail(400, "PLAN_NOT_FOUND", "找不到這個方案。");
    let itemName = "";
    let amount = 0;
    let periodMonths = null;
    let unitAmount = null;
    if (invPlan) {
      unitAmount = invPlan.unitAmountTwd;
      if (invPlan.renewMonthly) {
        const months = body.months === undefined || body.months === null || body.months === "" ? 1 : body.months;
        if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > RENEW_MAX_MONTHS) {
          return fail(400, "INVALID_MONTHS", `續費月數請填 1～${RENEW_MAX_MONTHS} 的整數。`);
        }
        periodMonths = months;
        amount = invPlan.unitAmountTwd * months;
        itemName = cleanItemName(`${invPlan.label}（續費 ${months} 個月）`);
      } else {
        periodMonths = invPlan.months;
        amount = invPlan.amountTwd;
        itemName = cleanItemName(invPlan.name);
      }
    } else {
      itemName = cleanItemName(body.item_name);
      amount = body.amount_twd;
    }
    if (!itemName) return fail(400, "MISSING_ITEM", "請填寫品項。");
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > INVOICE_MAX_AMOUNT_TWD) {
      return fail(400, "INVALID_AMOUNT", `金額請填 1～${formatTwd(INVOICE_MAX_AMOUNT_TWD)} 的整數（新台幣）。`);
    }
    const days = body.expires_days === undefined || body.expires_days === null || body.expires_days === ""
      ? INVOICE_DEFAULT_EXPIRES_DAYS
      : Number(body.expires_days);
    if (!Number.isInteger(days) || days < 1 || days > INVOICE_MAX_EXPIRES_DAYS) {
      return fail(400, "INVALID_EXPIRES", `有效天數請填 1～${INVOICE_MAX_EXPIRES_DAYS}。`);
    }
    const rawEmail = cleanText(body.buyer_email, 254);
    const buyerEmail = cleanEmail(rawEmail);
    if (rawEmail && !buyerEmail) return fail(400, "INVALID_EMAIL", "客戶 Email 格式不正確。");
    const rawRef = cleanText(body.ref_code, 64);
    const refCode = cleanRefCode(rawRef);
    if (rawRef && !refCode) return fail(400, "INVALID_REF_CODE", "推薦碼格式不正確。");
    if (refCode && !buyerEmail) return fail(400, "REF_NEEDS_EMAIL", "有推薦碼時請一併填客戶 Email（結算推薦要用）。");
    const orderSource = invPlan
      ? invPlan.orderSource
      : typeof body.order_source === "string" && INVOICE_ORDER_SOURCES.has(body.order_source)
        ? body.order_source
        : "geo_project";

    const token = newToken();
    const id = newOrderId(nowSec);
    const expiresAt = nowSec + days * 86400;
    await db
      .prepare(
        `INSERT INTO geo_pay_orders
          (id, kind, plan_id, order_source, item_name, customer_name, buyer_email, note, ref_code, amount_twd,
           period_months, unit_amount_twd, status, token_hash, expires_at, is_stage, created_by, created_at, updated_at)
         VALUES (?, 'invoice', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, 'admin', ?, ?)`
      )
      .bind(
        id, invPlan ? invPlan.id : null, orderSource, itemName, customerName, buyerEmail || null,
        cleanText(body.note, 200) || null, refCode, amount, periodMonths, unitAmount,
        await sha256Hex(token), expiresAt, mode.ok && mode.config.isStage ? 1 : 0, nowSec, nowSec
      )
      .run();
    await addEvent(db, id, "created", { kind: "invoice", plan_id: invPlan ? invPlan.id : null, months: periodMonths }, nowSec);
    const row = await db.prepare(`SELECT ${ADMIN_ORDER_COLUMNS} FROM geo_pay_orders o WHERE o.id = ?`).bind(id).first();
    return jsonResponse({ ok: true, mode: modeInfo, invoice: adminOrderView(row, nowSec), pay_url: `${origin}/pay/?t=${token}` });
  }

  const orderId = typeof body.order_id === "string" ? body.order_id : "";
  if (!ORDER_ID_RE.test(orderId)) return fail(404, "ORDER_NOT_FOUND", "找不到這筆訂單。");
  const order = await db.prepare("SELECT * FROM geo_pay_orders WHERE id = ?").bind(orderId).first();
  if (!order) return fail(404, "ORDER_NOT_FOUND", "找不到這筆訂單。");

  if (subPath === "/invoices/void") {
    if (order.kind !== "invoice") return fail(409, "NOT_INVOICE", "只有付款單可以作廢。");
    const res = await db
      .prepare("UPDATE geo_pay_orders SET status = 'void', updated_at = ? WHERE id = ? AND kind = 'invoice' AND status = 'pending'")
      .bind(nowSec, orderId)
      .run();
    if (!res.meta?.changes) {
      return fail(409, "NOT_VOIDABLE", order.status === "void" ? "這張付款單已經作廢。" : "已付款的付款單不能作廢；要退款請到綠界後台處理。");
    }
    await addEvent(db, orderId, "voided", null, nowSec);
    return jsonResponse({ ok: true });
  }

  if (subPath === "/invoices/relink") {
    if (order.kind !== "invoice") return fail(409, "NOT_INVOICE", "只有付款單可以重新產生連結。");
    let expiresAt = order.expires_at;
    if (body.expires_days !== undefined && body.expires_days !== null && body.expires_days !== "") {
      const days = Number(body.expires_days);
      if (!Number.isInteger(days) || days < 1 || days > INVOICE_MAX_EXPIRES_DAYS) {
        return fail(400, "INVALID_EXPIRES", `有效天數請填 1～${INVOICE_MAX_EXPIRES_DAYS}。`);
      }
      expiresAt = nowSec + days * 86400;
    } else if (!expiresAt || expiresAt <= nowSec) {
      expiresAt = nowSec + INVOICE_DEFAULT_EXPIRES_DAYS * 86400;
    }
    const token = newToken();
    const res = await db
      .prepare("UPDATE geo_pay_orders SET token_hash = ?, expires_at = ?, updated_at = ? WHERE id = ? AND kind = 'invoice' AND status = 'pending'")
      .bind(await sha256Hex(token), expiresAt, nowSec, orderId)
      .run();
    if (!res.meta?.changes) return fail(409, "NOT_RELINKABLE", "已付款或已作廢的付款單不能重新產生連結，請另開一張。");
    await addEvent(db, orderId, "relinked", null, nowSec);
    return jsonResponse({ ok: true, pay_url: `${origin}/pay/?t=${token}`, expires_at: expiresAt });
  }

  // ref-bind-1：站長在綠界後台退款後，回來按「已退款」→ 自動扣回這筆訂單的推薦獎勵（重按不重複）
  if (subPath === "/orders/refund-mark") {
    if (order.status !== "paid") return fail(409, "NOT_PAID", "只有已付款的訂單可以標記退款。");
    const already = Boolean(order.refunded_at);
    let clawback = { clawback_type: "none" };
    // ref-bind-1b：只要這筆有可能送過帳本（已結算、結算中、結算失敗——失敗也可能是帳本其實結了但回應掉了），
    // 就通報帳本退款；帳本會扣回已發的，並記下這筆已退款、之後不再結算。
    if (order.settle_status === "settled" || SETTLE_OPEN_STATUSES.includes(order.settle_status)) {
      const res = await hubClawbackOrder(deps, order);
      if (!res?.ok) {
        return fail(502, "CLAWBACK_FAILED", "推薦獎勵扣回沒有成功，訂單還沒標記退款，請稍後再按一次。");
      }
      clawback = {
        clawback_type: String(res.clawback_type || "none"),
        clawed_back_points: Number(res.clawed_back_points || 0),
        commission_twd: Number(res.commission?.commission_twd || 0),
        cross_month_deduction_needed: Boolean(res.cross_month_deduction_needed),
      };
    }
    if (!already) {
      const note =
        clawback.clawback_type === "partner_commission"
          ? `已沖銷夥伴分潤 NT$${formatTwd(clawback.commission_twd)}${clawback.cross_month_deduction_needed ? "（已匯出，下月扣回）" : ""}`
          : clawback.clawed_back_points
            ? `已收回推薦人 ${clawback.clawed_back_points} 點`
            : "沒有需要扣回的推薦獎勵";
      await db
        .prepare("UPDATE geo_pay_orders SET refunded_at = ?, refund_note = ?, updated_at = ? WHERE id = ? AND refunded_at IS NULL")
        .bind(nowSec, note, nowSec, orderId)
        .run();
      await addEvent(db, orderId, "refund_marked", clawback, nowSec);
    }
    // ref-bind-1b：還沒結算完的（pending／failed）改成不可再結算；舊版留下的「已退款但狀態還是失敗」重按也會改正
    await cancelSettleForRefund(db, orderId, nowSec);
    const row = await db.prepare(`SELECT ${ADMIN_ORDER_COLUMNS} FROM geo_pay_orders o WHERE o.id = ?`).bind(orderId).first();
    return jsonResponse({ ok: true, idempotent: already, clawback, order: adminOrderView(row, nowSec) });
  }

  if (subPath === "/orders/settle-retry") {
    if (order.status !== "paid") return fail(409, "NOT_PAID", "只有已付款的訂單可以補結算。");
    // ref-bind-1b：已退款的訂單不可以補結算
    if (order.refunded_at) {
      if (SETTLE_OPEN_STATUSES.includes(order.settle_status) && !(await closeRefundedSettle(deps, order))) {
        return fail(502, "CLAWBACK_FAILED", "這筆訂單已標記退款，不會補結算；但通知帳本沒有成功，請稍後再按一次。");
      }
      return fail(409, "ORDER_REFUNDED", "這筆訂單已標記退款，不能補結算推薦。");
    }
    if (order.settle_status !== "failed") return fail(409, "NOTHING_TO_RETRY", "這筆訂單沒有待補的推薦結算。");
    await finalizePaidOrder(deps, orderId);
    const row = await db.prepare(`SELECT ${ADMIN_ORDER_COLUMNS} FROM geo_pay_orders o WHERE o.id = ?`).bind(orderId).first();
    return jsonResponse({ ok: row.settle_status === "settled", order: adminOrderView(row, nowSec), error: row.settle_status === "settled" ? undefined : `補結算沒有成功：${row.settle_note || ""}` });
  }

  return fail(404, "NOT_FOUND", "沒有這個端點。");
}
