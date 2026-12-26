/**
 * Cloudflare Workers / Pages Function: POST /api/lead
 * 阿男 GEO 實戰工坊 — Email 解鎖「免費看網站分數」完整報告（含對手 PK）、Resend 自動追單三部曲與推廣名單收集（純標準 Web API、零外部依賴）
 *
 * 行為規格：
 * - 支援 POST /api/lead 與 OPTIONS CORS preflight（其他方法回 405）
 * - 嚴格驗證：Email 格式、consent === true、target_url（與選填 competitor_url）公開網址規則、分數摘要與負載大小上限（<= 32 KB）
 * - 若設定 env.RESEND_API_KEY：
 *   1. 第 1 封（當下立即寄出）：「你申請的〈店名〉免費看網站分數報告」（交易信，文字為主；含三項明細、修復建議、退訂說明與 LINE @954pwtpz）
 *   2. 第 2 封（scheduled_at = +72 小時／第 3 天）：《真實破案實錄：為什麼網站有做傳統 SEO，ChatGPT 與 Gemini 還是推薦對手或報錯價格？》
 *   3. 第 3 封（scheduled_at = +168 小時／第 7 天）：《GEO 健檢折抵提醒：NT$3,800 的 20 題實測，30 天內可 100% 折抵改造費》
 *   4. 若設定 env.RESEND_AUDIENCE_ID：新增聯絡人至 Resend Audience
 *   5. 若設定 env.ADMIN_NOTIFY_EMAIL：同步寄出新名單通知給管理員
 * - 排程信失敗獨立容錯，絕不影響第 0 天即時信與前端解鎖；若未設定 env.RESEND_API_KEY 或 Resend 暫時異常，仍回傳 HTTP 200 unlocked: true，絕不洩漏金鑰
 */

import { validatePublicUrl } from "./check.js";
import {
  sanitizeConversionDiagnosis,
  sanitizeWeeklyPrescription,
} from "../lib/conversion-wuxing.js";
import { normalizeSelfReportedSource } from "../lib/funnel-stats.js";

const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

const MAX_BODY_BYTES = 32 * 1024;
const RESEND_TIMEOUT_MS = 8000;
const DEFAULT_FROM_ADDRESS = "report@cccnan.art";
const DEFAULT_FROM = `阿男｜免費看網站分數 <${DEFAULT_FROM_ADDRESS}>`;
const SITE_URL = "https://anangeo.com";
const LINE_ID = "@954pwtpz";
const LINE_URL = "https://line.me/R/ti/p/@954pwtpz";

export const FOLLOWUP_DELAY_HOURS = {
  day3: 72,
  day7: 168,
};

const LIGHT_LABELS = {
  green: "綠燈",
  yellow: "黃燈",
  red: "紅燈",
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...CORS_HEADERS,
    },
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripHeaderBreaks(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim();
}

export function validateEmail(rawInput) {
  if (typeof rawInput !== "string") {
    return { ok: false, code: "INVALID_EMAIL", error: "請輸入有效的 Email 信箱。" };
  }
  if (/[\r\n]/.test(rawInput)) {
    return { ok: false, code: "INVALID_EMAIL", error: "Email 格式包含無效字元，請重新確認。" };
  }
  const normalized = rawInput.trim().toLowerCase();
  if (!normalized || normalized.length > 254) {
    return { ok: false, code: "INVALID_EMAIL", error: "請輸入有效的 Email 信箱（長度不超過 254 字元）。" };
  }
  const atIdx = normalized.indexOf("@");
  if (atIdx <= 0 || atIdx !== normalized.lastIndexOf("@")) {
    return { ok: false, code: "INVALID_EMAIL", error: "Email 格式不正確，請確認是否包含 @ 與完整網域。" };
  }
  const localPart = normalized.slice(0, atIdx);
  const domainPart = normalized.slice(atIdx + 1);
  if (
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    domainPart.length > 253 ||
    domainPart.includes("..") ||
    !domainPart.includes(".")
  ) {
    return { ok: false, code: "INVALID_EMAIL", error: "Email 格式不正確，請輸入常用且可收信的信箱。" };
  }
  const emailRe = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
  if (!emailRe.test(normalized)) {
    return { ok: false, code: "INVALID_EMAIL", error: "Email 格式不正確，請重新確認。" };
  }
  const tld = domainPart.split(".").pop() || "";
  if (tld.length < 2 || !/^[a-z]{2,63}$/.test(tld)) {
    return { ok: false, code: "INVALID_EMAIL", error: "Email 網域格式不正確，請重新確認。" };
  }
  return { ok: true, email: normalized };
}

async function readJsonBodyLimited(request, maxBytes) {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        error: "送出資料量超過上限，請重新看一次網站分數再試。",
      };
    }
  }

  let rawText = "";
  try {
    if (request.body && typeof request.body.getReader === "function") {
      const reader = request.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            try {
              await reader.cancel();
            } catch {}
            return {
              ok: false,
              status: 413,
              code: "PAYLOAD_TOO_LARGE",
              error: "送出資料量超過上限，請重新看一次網站分數再試。",
            };
          }
          chunks.push(value);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {}
      }
      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }
      rawText = new TextDecoder("utf-8", { fatal: false }).decode(combined);
    } else {
      rawText = await request.text();
      if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
        return {
          ok: false,
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          error: "送出資料量超過上限，請重新看一次網站分數再試。",
        };
      }
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_BODY",
      error: "無法讀取請求內容，請稍後再試。",
    };
  }

  if (!rawText.trim()) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      error: "請求內容不可為空。",
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      error: "請求格式錯誤，請傳送有效的 JSON 資料。",
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      error: "請求資料必須為 JSON 物件。",
    };
  }

  return { ok: true, data: parsed };
}

function parseOptionalScore(rawVal, fieldName) {
  if (rawVal === undefined || rawVal === null || rawVal === "") {
    return { ok: true, value: null };
  }
  const n = Number(rawVal);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return {
      ok: false,
      code: "INVALID_SUMMARY",
      error: `${fieldName} 分數格式無效（需介於 0 到 100 之間）。`,
    };
  }
  return { ok: true, value: Math.round(n) };
}

function clampText(val, maxLen) {
  if (typeof val !== "string") return "";
  const cleaned = val.replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function sanitizeCheckItem(item, defaultMax) {
  if (!item || typeof item !== "object") return null;
  const rawScore = Number(item.score);
  const rawMax = Number(item.max_score ?? defaultMax);
  const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(defaultMax, Math.round(rawScore))) : 0;
  const maxScore = Number.isFinite(rawMax) && rawMax > 0 && rawMax <= 100 ? Math.round(rawMax) : defaultMax;
  const light = item.light === "green" || item.light === "yellow" || item.light === "red" ? item.light : "red";
  return {
    score,
    max_score: maxScore,
    light,
    summary: clampText(item.summary, 360),
  };
}

function sanitizeReportSummary(rawReport, fallbackScore, targetUrlHref) {
  if (rawReport !== undefined && rawReport !== null && (typeof rawReport !== "object" || Array.isArray(rawReport))) {
    return { ok: false, code: "INVALID_SUMMARY", error: "報告摘要格式不正確。" };
  }

  const src = rawReport || {};
  const scoreCheck = parseOptionalScore(src.score ?? fallbackScore, "總分");
  if (!scoreCheck.ok) return scoreCheck;

  const light =
    src.grade_light === "green" || src.grade_light === "yellow" || src.grade_light === "red"
      ? src.grade_light
      : scoreCheck.value !== null && scoreCheck.value >= 80
        ? "green"
        : scoreCheck.value !== null && scoreCheck.value >= 50
          ? "yellow"
          : "red";

  const checksSrc = src.checks && typeof src.checks === "object" ? src.checks : {};
  const checks = {
    robots: sanitizeCheckItem(checksSrc.robots, 35),
    llms: sanitizeCheckItem(checksSrc.llms, 30),
    homepage: sanitizeCheckItem(checksSrc.homepage, 35),
  };

  let recommendations = [];
  if (Array.isArray(src.recommendations)) {
    recommendations = src.recommendations
      .slice(0, 8)
      .map((r) => clampText(r, 320))
      .filter(Boolean);
  }

  const conversionDiagnosis = sanitizeConversionDiagnosis(src.conversion_diagnosis);
  const weeklyPrescription = sanitizeWeeklyPrescription(src.weekly_wuxing_prescription);

  return {
    ok: true,
    summary: {
      target_url: targetUrlHref,
      score: scoreCheck.value,
      grade_light: light,
      grade_label: clampText(src.grade_label, 140),
      checks,
      recommendations,
      conversion_diagnosis: conversionDiagnosis,
      weekly_wuxing_prescription: weeklyPrescription,
    },
  };
}

function getDisplayHost(urlHref) {
  try {
    return new URL(urlHref).hostname;
  } catch {
    return String(urlHref || "");
  }
}

function formatDiffVerdict(myScore, compScore) {
  if (myScore === null || compScore === null) return null;
  const diff = myScore - compScore;
  if (diff > 0) {
    return { diff, text: `領先對手 +${diff} 分`, tone: "#34b399" };
  }
  if (diff < 0) {
    return { diff, text: `落後對手 ${Math.abs(diff)} 分`, tone: "#e26d5a" };
  }
  return { diff: 0, text: "與對手平手（0 分差）", tone: "#d9a74a" };
}

// geo-mail-1：店名只用在信件主旨與內文。收件人未經驗證，所以店名不可夾帶網址、電話或行銷字；不合格就改用網址代替。
function sanitizeShopName(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(/\p{C}+/gu, "")
    .replace(/[<>〈〉《》【】[\]]/g, "")
    .replace(/ +/g, " ")
    .trim();
  const probe = cleaned.normalize("NFKC").toLowerCase();
  if (!/[\p{L}\p{N}]/u.test(probe)) return "";
  if (/:\/\/|www\.|@|[a-z0-9-]\s*[.。]\s*[a-z]{2,}|\d[\d\s-]{6,}/.test(probe)) return "";
  if (/優惠|折扣|折抵|限時|免費|中獎|領獎/.test(probe)) return "";
  return [...cleaned].slice(0, 30).join("").trim();
}

function getSenderAddress(fromValue) {
  const raw = String(fromValue || "");
  const m = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(raw) || /^\s*([^<>\s]+@[^<>\s]+)\s*$/.exec(raw);
  return m ? m[1] : DEFAULT_FROM_ADDRESS;
}

function buildMailHint(fromAddress) {
  return `沒收到的話，請看一下『促銷內容』或『垃圾郵件』，並把 ${getSenderAddress(fromAddress)} 加入聯絡人。`;
}

function formatTaipeiTime(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso || "");
  return `${new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ")}（台灣時間）`;
}

function buildReportUrl(targetSummary, competitorSummary) {
  const params = [`report=${encodeURIComponent(targetSummary.target_url)}`];
  if (competitorSummary) params.push(`vs=${encodeURIComponent(competitorSummary.target_url)}`);
  return `${SITE_URL}/?${params.join("&")}#live-check`;
}

// geo-mail-1-fx1：檢查程式帶進來的說明文字，放進報告信前換成白話用語（網址原樣保留；只影響信件，不改網頁報告）
function plainMailText(value) {
  return value
    .split(/(https?:\/\/[\x21-\x7e]+)/i)
    .map((part, idx) =>
      idx % 2 === 1
        ? part
        : part
            .replace(/人工智慧/g, "AI")
            .replace(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])\s*(?=搜尋|問答|爬蟲|訓練|導覽|實測|排名|引擎)/g, "")
            .replace(/(?<![A-Za-z0-9])AI(?![A-Za-z0-9])/g, "問答引擎")
            .replace(/(?<=[\p{Script=Han}，。、；：）」])[ \t]+(?=問答|搜尋|爬蟲|訓練|導覽|實測|排名|引擎)/gu, "")
            .replace(/(?<=問答引擎)[ \t]+(?=\p{Script=Han})/gu, "")
            .replace(/免費領取/g, "索取")
            .replace(/限時/g, "")
            .replace(/優惠|折扣/g, "方案")
    )
    .join("");
}

const MAIL_WORDING_RE = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|免費領取/;

function plainMailSummary(summary, shopName = "") {
  // 發文題目會帶客人網站上的品牌名／服務名；名字裡有要換掉的字時整個改用店名或泛稱，不把客人的名字拆字改掉
  const rx = summary?.weekly_wuxing_prescription;
  const ownNames = [
    [rx?.brand_label, MAIL_WORDING_RE.test(shopName) ? "本店" : shopName || "本店"],
    [rx?.core_service, "我們的服務"],
  ].filter(([name]) => name && MAIL_WORDING_RE.test(name));
  const swapNames = (text) => ownNames.reduce((t, [name, alt]) => t.split(name).join(alt), text);
  const walk = (v, fix) => {
    if (typeof v === "string") return plainMailText(fix(v));
    if (Array.isArray(v)) return v.map((x) => walk(x, fix));
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [
        k,
        k === "target_url" ? x : walk(x, k === "weekly_wuxing_prescription" ? swapNames : fix),
      ])
    );
  };
  return summary ? walk(summary, (t) => t) : summary;
}

// 客人自己申請的報告信（交易信）：以文字為主、1 個主要連結，不放色塊、按鈕、圖片與行銷字
function buildVisitorEmail({ targetSummary: rawTarget, competitorSummary: rawCompetitor, submittedAt, shopName, fromAddress }) {
  const targetSummary = plainMailSummary(rawTarget, shopName);
  const competitorSummary = plainMailSummary(rawCompetitor);
  const myHost = getDisplayHost(targetSummary.target_url);
  const shop = shopName || myHost;
  const myScoreText = targetSummary.score !== null ? `${targetSummary.score}` : "—";
  const isPk = Boolean(competitorSummary);
  const compHost = isPk ? getDisplayHost(competitorSummary.target_url) : "";
  const compScoreText = isPk && competitorSummary.score !== null ? `${competitorSummary.score}` : "—";
  const verdict = isPk ? formatDiffVerdict(targetSummary.score, competitorSummary.score) : null;
  const lightText = LIGHT_LABELS[targetSummary.grade_light] || "";
  const reportUrl = buildReportUrl(targetSummary, competitorSummary);
  const mailHint = buildMailHint(fromAddress);
  const checkedAt = formatTaipeiTime(submittedAt);

  const subject = stripHeaderBreaks(`你申請的〈${shop}〉免費看網站分數報告`);

  const opening = "你好，這是你剛剛在 anangeo.com 申請的免費看網站分數報告。";
  const scoreLine = `總分：${myScoreText} / 100 分（${lightText}）`;
  const compScoreLine = isPk ? `對手 ${compHost}：${compScoreText} / 100 分${verdict ? `，${verdict.text}` : ""}` : "";
  const linkNote = "打開後網址已經填好，按一下檢查按鈕就會重新跑一次並顯示完整內容。";
  const contactLine = `有看不懂的地方，加官方 LINE ${LINE_ID} 問我就可以`;
  const disclaimer =
    "這份報告只看公開頁面（robots.txt、llms.txt 與首頁內容），不含 20 題實測，也不保證排名或一定被推薦。GEO 服務與 cccnan.art 的客製紀念歌曲業務分開營運。";
  const unsubscribe = `你在 anangeo.com 勾選同意接收報告與後續實戰資訊，所以收到這封信。不想再收到後續信件，請在官方 LINE ${LINE_ID} 說「取消訂閱」，我們會停止寄送。`;

  const checkDefs = [
    { key: "robots", label: "1. 爬蟲放行（robots.txt）" },
    { key: "llms", label: "2. 導覽索引（llms.txt）" },
    { key: "homepage", label: "3. 官網結構與標籤（首頁）" },
  ];
  const checkScore = (c) => (c ? `${c.score} / ${c.max_score}（${LIGHT_LABELS[c.light] || c.light}）` : "—");
  const checkNote = (c) => (c ? c.summary || "已完成基礎檢查" : "");

  const recs =
    targetSummary.recommendations.length > 0
      ? targetSummary.recommendations
      : ["公開首頁基礎設定都已到位，下一步可以實測 20 題，看 ChatGPT、Gemini 實際怎麼回答。"];

  const convDiag = targetSummary.conversion_diagnosis;
  const indicators = convDiag && Array.isArray(convDiag.indicators) ? convDiag.indicators : [];
  const convTitle = "網站成交力 4 大指標";
  const rx = targetSummary.weekly_wuxing_prescription;
  const posts = rx && Array.isArray(rx.posts) ? rx.posts : [];
  const rxTitle = "下週 5 篇五行發文題目";
  const postHead = (p) => `${p.day}｜${p.element_label}${p.priority_note ? `・${p.priority_note}` : ""}`;
  const postTips = (p) => (Array.isArray(p.writing_tips) ? p.writing_tips : []);

  const p = (inner) => `<p style="margin:0 0 14px;">${inner}</p>`;
  const small = (inner) => `<p style="margin:0 0 10px;font-size:13px;color:#555555;">${inner}</p>`;
  const heading = (t) => `<p style="margin:22px 0 8px;"><strong>${escapeHtml(t)}</strong></p>`;
  const cell = (inner) => `<td style="padding:6px 8px;border:1px solid #cccccc;vertical-align:top;text-align:left;">${inner}</td>`;
  const checkCell = (c) => cell(c ? `${escapeHtml(checkScore(c))}<br>${escapeHtml(checkNote(c))}` : "—");

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:16px;font-size:16px;line-height:1.7;color:#222222;">
${p(escapeHtml(opening))}
${p(
  `店名：${escapeHtml(shop)}<br>檢查網址：${escapeHtml(targetSummary.target_url)}<br>檢查時間：${escapeHtml(checkedAt)}<br><strong>${escapeHtml(scoreLine)}</strong>${isPk ? `<br>${escapeHtml(compScoreLine)}` : ""}`
)}
${p(`<a href="${escapeHtml(reportUrl)}">看完整報告</a><br>${escapeHtml(linkNote)}`)}
${heading("三項基礎檢查")}
<table style="border-collapse:collapse;font-size:15px;">
<tr>${cell("檢查項目")}${cell(`你的網站（${escapeHtml(myHost)}）`)}${isPk ? cell(`對手（${escapeHtml(compHost)}）`) : ""}</tr>
${checkDefs
  .map(
    (d) =>
      `<tr>${cell(escapeHtml(d.label))}${checkCell(targetSummary.checks[d.key])}${isPk ? checkCell(competitorSummary.checks[d.key]) : ""}</tr>`
  )
  .join("\n")}
</table>
${heading("建議先做的事")}
<ol style="margin:0 0 14px;padding-left:22px;">
${recs.map((r) => `<li>${escapeHtml(r)}</li>`).join("\n")}
</ol>
${
  indicators.length > 0
    ? `${heading(convTitle)}
${convDiag.summary ? p(escapeHtml(convDiag.summary)) : ""}
<ul style="margin:0 0 14px;padding-left:22px;">
${indicators
  .map(
    (ind) =>
      `<li>${escapeHtml(ind.name)}（${escapeHtml(ind.light_label || LIGHT_LABELS[ind.light] || ind.light)}）：${escapeHtml(ind.summary)}${ind.recommendation ? `<br>建議：${escapeHtml(ind.recommendation)}` : ""}</li>`
  )
  .join("\n")}
</ul>`
    : ""
}
${
  posts.length > 0
    ? `${heading(rxTitle)}
${rx.intro ? p(escapeHtml(rx.intro)) : ""}
<ul style="margin:0 0 14px;padding-left:22px;">
${posts
  .map(
    (post) =>
      `<li>${escapeHtml(postHead(post))}<br>${escapeHtml(post.title)}${postTips(post)
        .map((tip) => `<br>・${escapeHtml(tip)}`)
        .join("")}</li>`
  )
  .join("\n")}
</ul>`
    : ""
}
${p(`${escapeHtml(contactLine)}：<a href="${LINE_URL}">${LINE_URL}</a>`)}
${p("阿男")}
${small(escapeHtml(disclaimer))}
${small(escapeHtml(unsubscribe))}
${small(escapeHtml(mailHint))}
</body>
</html>`;

  const textLines = [
    opening,
    "",
    `店名：${shop}`,
    `檢查網址：${targetSummary.target_url}`,
    `檢查時間：${checkedAt}`,
    scoreLine,
  ];
  if (isPk) textLines.push(compScoreLine);
  textLines.push("", `看完整報告：${reportUrl}`, linkNote, "", "三項基礎檢查");
  for (const d of checkDefs) {
    const mine = targetSummary.checks[d.key];
    textLines.push(d.label, `  你的網站（${myHost}）：${checkScore(mine)}${mine ? ` ${checkNote(mine)}` : ""}`);
    if (isPk) {
      const comp = competitorSummary.checks[d.key];
      textLines.push(`  對手（${compHost}）：${checkScore(comp)}${comp ? ` ${checkNote(comp)}` : ""}`);
    }
  }
  textLines.push("", "建議先做的事");
  recs.forEach((r, idx) => textLines.push(`${idx + 1}. ${r}`));
  if (indicators.length > 0) {
    textLines.push("", convTitle);
    if (convDiag.summary) textLines.push(convDiag.summary);
    for (const ind of indicators) {
      textLines.push(`- ${ind.name}（${ind.light_label || LIGHT_LABELS[ind.light] || ind.light}）：${ind.summary}`);
      if (ind.recommendation) textLines.push(`  建議：${ind.recommendation}`);
    }
  }
  if (posts.length > 0) {
    textLines.push("", rxTitle);
    if (rx.intro) textLines.push(rx.intro);
    for (const post of posts) {
      textLines.push(`- ${postHead(post)}`, `  ${post.title}`);
      postTips(post).forEach((tip) => textLines.push(`  ・${tip}`));
    }
  }
  textLines.push("", `${contactLine}：${LINE_URL}`, "", "阿男", "", disclaimer, unsubscribe, "", mailHint);

  return { subject, html, text: textLines.join("\n") };
}

function buildDay3CaseStudyEmail({ targetSummary, competitorSummary, shopName }) {
  const myHost = getDisplayHost(targetSummary.target_url);
  const myScoreText = targetSummary.score !== null ? `${targetSummary.score}` : "—";
  const isPk = Boolean(competitorSummary);
  const compHost = isPk ? getDisplayHost(competitorSummary.target_url) : "";

  const subject = stripHeaderBreaks(
    `〈${shopName || myHost}〉免費看網站分數後續：為什麼 ChatGPT 與 Gemini 還是推薦對手或報錯價格`
  );

  const contextNote = isPk
    ? `3 天前您在 anangeo.com 用「免費看網站分數」看過 <strong>${escapeHtml(myHost)}</strong>（${escapeHtml(myScoreText)} / 100 分），也比對了 <strong>${escapeHtml(compHost)}</strong>。`
    : `3 天前您在 anangeo.com 用「免費看網站分數」看過 <strong>${escapeHtml(myHost)}</strong>（基礎分數 ${escapeHtml(myScoreText)} / 100 分）。`;

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif;color:#0f172a;">
  <div style="max-width:660px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #cbd5e1;overflow:hidden;">
    <div style="padding:22px 26px;background:#0b1117;color:#ecf1f6;border-bottom:3px solid #d9a74a;">
      <div style="font-size:12px;letter-spacing:0.08em;color:#d9a74a;">阿男 GEO 實戰工坊・第 3 天實戰破案筆記</div>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.45;">真實破案實錄：為什麼網站有做傳統 SEO，ChatGPT 與 Gemini 還是推薦對手或報錯價格？</h1>
    </div>

    <div style="padding:24px 26px;font-size:15px;line-height:1.72;color:#1e293b;">
      <p style="margin:0 0 14px;">您好！${contextNote}</p>
      <p style="margin:0 0 16px;">
        許多品牌主最困惑的是：「明明我們官網都有做傳統 SEO、Google 排名也不差，為什麼客戶去問 ChatGPT、Gemini 或 Perplexity 時，AI 卻直接推薦對手，甚至把兩年前的舊價格背出來？」
      </p>

      <div style="margin:18px 0;padding:18px;border-radius:10px;background:#0f172a;color:#f8fafc;">
        <div style="font-size:12px;letter-spacing:0.06em;color:#d9a74a;margin-bottom:8px;">1,298 筆跨引擎無痕實測・抓出的 3 個結構盲點</div>
        <ol style="margin:0;padding-left:20px;font-size:14px;line-height:1.75;color:#e2e8f0;">
          <li style="margin-bottom:8px;"><strong>不同 AI 吃的信源完全不同（同條件巨大分化）</strong>：在我們針對單一品牌累積 1,298 筆無痕實測中，同一時間 Perplexity 露出率達 51.9%、ChatGPT 達 33.3%，但 Gemini 卻曾是 0%——只看單一搜尋排名會完全忽略跨引擎落差。</li>
          <li style="margin-bottom:8px;"><strong>爬蟲門沒開齊、導覽索引變軟 404</strong>：不少網站只顧 Googlebot，卻在 robots.txt 或 CDN 防火牆誤擋 <code>OAI-SearchBot</code>／<code>PerplexityBot</code>，或是 <code>/llms.txt</code> 其實回傳了首頁 HTML，讓 AI 根本抓不到你的服務規格。</li>
          <li><strong>舊網頁快照與跨平台口徑沒對齊，害 AI 報錯舊價</strong>：官網改版後沒有把舊測試網域做 308 轉址，或外部媒體／粉專殘留舊價格，AI 就會把過期規則寫進推薦答案，讓潛在客戶直接流失給對手。</li>
        </ol>
      </div>

      <p style="margin:0 0 16px;">
        我們把這套從「AI 報錯舊價」一路追查到「跨引擎穩定引用官網與正確聯絡入口」的完整過程，整理成 4 篇白話教學與可核對的 1,298 筆實測儀表板，直接公開在網站上供您參考：
      </p>

      <div style="margin:18px 0;padding:16px 18px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;">
        <a href="${SITE_URL}/#guides" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0b1117;color:#f8fafc;text-decoration:none;font-weight:700;font-size:14px;margin-right:8px;margin-bottom:8px;">閱讀 4 篇白話破案實錄</a>
        <a href="${LINE_URL}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#d9a74a;color:#0b1117;text-decoration:none;font-weight:700;font-size:14px;margin-bottom:8px;">加官方 LINE ${LINE_ID} 詢問網站盲點</a>
      </div>

      <p style="margin:18px 0 8px;font-size:12px;color:#64748b;line-height:1.6;">
        免責聲明：AI 引擎回答具隨機性，本工坊不保證 AI 排名或必被推薦，僅提供可核對之無痕實測證據與網站結構化改造。本工坊與 cccnan.art 客製紀念歌曲業務分開營運。
      </p>
      <p style="margin:0;font-size:12px;color:#64748b;line-height:1.6;">
        聯絡與退訂說明：官方網站 <a href="${SITE_URL}" style="color:#475569;">anangeo.com</a>｜官方 LINE <strong>${LINE_ID}</strong>（${LINE_URL}）。您因於 anangeo.com 勾選同意接收報告與 GEO 實戰資訊而收到此信；如不願再收到後續信件，請於官方 LINE ${LINE_ID} 告知「取消訂閱」，我們將立即自名單移除。
      </p>
    </div>
  </div>
</body>
</html>`;

  const text = [
    "【阿男 GEO 實戰工坊｜第 3 天實戰破案筆記】",
    "真實破案實錄：為什麼網站有做傳統 SEO，ChatGPT 與 Gemini 還是推薦對手或報錯價格？",
    "",
    `您好！3 天前您在 anangeo.com 剛檢測過 ${targetSummary.target_url}（基礎分數 ${myScoreText} / 100 分）。`,
    "我們整理了 1,298 筆跨引擎無痕實測中，最常害品牌被 AI 忽略或報錯價的 3 個結構盲點：",
    "1. 不同 AI 吃的信源不同：同條件未登入曾出現 Perplexity 51.9%、ChatGPT 33.3% vs Gemini 0% 的巨大分化。",
    "2. 爬蟲門沒開齊或 llms.txt 變軟 404：robots.txt／CDN 誤擋 AI 搜尋爬蟲，或首頁缺少對齊的 JSON-LD Schema。",
    "3. 舊網頁快照與跨平台口徑沒統一：殘留舊測試域或過期方案文字，導致 AI 把舊價格原封不動講給客戶聽。",
    "",
    `看完整 4 篇白話破案實錄：${SITE_URL}/#guides`,
    `直接詢問您的網站結構盲點：加入官方 LINE ${LINE_ID}（${LINE_URL}）`,
    "",
    `聯絡與退訂說明：官方網站 ${SITE_URL}｜官方 LINE ${LINE_ID}。如不願再收到後續實戰信件，請於 LINE ${LINE_ID} 告知「取消訂閱」，我們將立即移除。`,
  ].join("\n");

  return { subject, html, text };
}

function buildDay7CreditReminderEmail({ targetSummary, competitorSummary, shopName }) {
  const myHost = getDisplayHost(targetSummary.target_url);
  const myScoreText = targetSummary.score !== null ? `${targetSummary.score}` : "—";
  const isPk = Boolean(competitorSummary);
  const compHost = isPk ? getDisplayHost(competitorSummary.target_url) : "";

  const subject = stripHeaderBreaks(
    `你上週申請的〈${shopName || myHost}〉免費看網站分數：20 題 GEO 健檢說明`
  );

  const pkReminder = isPk
    ? `（當時您也同步比對了對手 <strong>${escapeHtml(compHost)}</strong>）`
    : "";

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif;color:#0f172a;">
  <div style="max-width:660px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #cbd5e1;overflow:hidden;">
    <div style="padding:22px 26px;background:#0b1117;color:#ecf1f6;border-bottom:3px solid #d9a74a;">
      <div style="font-size:12px;letter-spacing:0.08em;color:#d9a74a;">阿男 GEO 實戰工坊・第 7 天提醒</div>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.45;">GEO 健檢折抵提醒：NT$3,800 的 20 題實測，30 天內可 100% 折抵改造費</h1>
    </div>

    <div style="padding:24px 26px;font-size:15px;line-height:1.72;color:#1e293b;">
      <p style="margin:0 0 14px;">
        您好！距離您在 anangeo.com 檢測 <strong>${escapeHtml(myHost)}</strong>（基礎準備度 ${escapeHtml(myScoreText)} / 100 分）${pkReminder}已經過了一週。
      </p>
      <p style="margin:0 0 16px;">
        「免費看網站分數」能幫您確認 <code>robots.txt</code>、<code>llms.txt</code> 與首頁標籤等基礎設定，但真正會影響客戶詢價的，是 <strong>ChatGPT、Gemini、Perplexity 在無痕新對話裡實際怎麼介紹您與對手</strong>。
      </p>

      <div style="margin:18px 0;padding:18px;border-radius:10px;background:#fffbeb;border:1px solid #f59e0b;">
        <div style="font-weight:700;font-size:16px;color:#92400e;margin-bottom:8px;">GEO 健檢與 20 題診斷報告— NT$3,800</div>
        <ul style="margin:0 0 12px;padding-left:20px;font-size:14px;line-height:1.7;color:#78350f;">
          <li><strong>20 題跨平台無痕實測原答證據</strong>：每題開新對話、不餵答案，真實抓出 AI 有沒有點名您、有沒有推薦對手或報錯舊價格。</li>
          <li><strong>9 維度網站檢查＋修復清單</strong>：從爬蟲、Schema 到跨平台信源一次盤點優先順序。</li>
          <li><strong>30 天內 100% 折抵改造費</strong>：若 GEO 健檢後 30 天內決定升級小型官網 GEO 地基一次改造（NT$18,000），這筆 NT$3,800 GEO 健檢費可直接 <strong>100% 全額折抵</strong>。</li>
        </ul>
        <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#78350f;">
          還不確定您這個產業應該問 AI 哪 20 題嗎？歡迎先直接加官方 LINE <strong>${LINE_ID}</strong> 傳送您的網址，我們可以先<strong>免費幫您挑選 5 題最貼近您產業的真實測試題</strong>一起確認方向，確認有幫助再決定！
        </p>
        <a href="${LINE_URL}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:#0b1117;color:#f8fafc;text-decoration:none;font-weight:700;font-size:14px;">加入官方 LINE ${LINE_ID}・免費先挑 5 題產業測試題</a>
      </div>

      <p style="margin:18px 0 8px;font-size:12px;color:#64748b;line-height:1.6;">
        免責聲明：本工坊不保證 AI 排名、必被推薦或保證成交；所有方案透明公開於 <a href="${SITE_URL}/#pricing" style="color:#475569;">anangeo.com/#pricing</a>。本工坊專注品牌 GEO 服務，與 cccnan.art 客製紀念歌曲業務分開營運。
      </p>
      <p style="margin:0;font-size:12px;color:#64748b;line-height:1.6;">
        聯絡與退訂說明：官方網站 <a href="${SITE_URL}" style="color:#475569;">anangeo.com</a>｜官方 LINE <strong>${LINE_ID}</strong>（${LINE_URL}）。此信為您於 anangeo.com 勾選同意後自動排程之第 3 封（也是最後一封）追蹤提醒；如需自名單移除，請於 LINE ${LINE_ID} 告知「取消訂閱」。
      </p>
    </div>
  </div>
</body>
</html>`;

  const text = [
    "【阿男 GEO 實戰工坊｜第 7 天提醒】",
    "GEO 健檢折抵提醒：NT$3,800 的 20 題實測，30 天內可 100% 折抵改造費",
    "",
    `您好！距離您在 anangeo.com 檢測 ${targetSummary.target_url}（基礎分數 ${myScoreText} / 100 分）已經一週。`,
    "",
    "GEO 健檢與 20 題診斷報告（NT$3,800）包含：",
    "- 20 題跨平台無痕實測原答證據（不餵答案，查明 AI 是否推薦對手或報錯舊價格）",
    "- 9 維度網站檢查與優先修復清單",
    "- 30 天內升級小型官網 GEO 地基一次改造（NT$18,000），NT$3,800 可 100% 折抵改造費",
    "",
    `歡迎直接加入官方 LINE ${LINE_ID}（${LINE_URL}），傳送您的網址即可免費先挑 5 題產業測試題一起討論。`,
    "",
    `方案詳情：${SITE_URL}/#pricing`,
    `聯絡與退訂說明：官方網站 ${SITE_URL}｜官方 LINE ${LINE_ID}。此為自動排程之最後一封提醒；如需停止聯繫並自名單移除，請於 LINE ${LINE_ID} 告知「取消訂閱」。`,
  ].join("\n");

  return { subject, html, text };
}

function buildAdminNotifyEmail({ email, targetSummary, competitorSummary, submittedAt, day3At, day7At }) {
  const isPk = Boolean(competitorSummary);
  const verdict = isPk ? formatDiffVerdict(targetSummary.score, competitorSummary.score) : null;
  const myScoreText = targetSummary.score !== null ? `${targetSummary.score} / 100` : "—";
  const compScoreText = isPk && competitorSummary.score !== null ? `${competitorSummary.score} / 100` : "未填寫";

  const subject = stripHeaderBreaks(
    `anangeo.com 新名單通知：${email}（${getDisplayHost(targetSummary.target_url)}：${myScoreText}）`
  );

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head><meta charset="utf-8"></head>
<body style="font-family:'PingFang TC','Noto Sans TC',sans-serif;color:#0f172a;padding:16px;">
  <h2 style="margin:0 0 12px;">anangeo.com 收到新的免費看網站分數解鎖名單</h2>
  <table style="border-collapse:collapse;font-size:14px;">
    <tr><td style="padding:6px 12px;font-weight:700;">訪客 Email</td><td style="padding:6px 12px;">${escapeHtml(email)}</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">測驗網址</td><td style="padding:6px 12px;">${escapeHtml(targetSummary.target_url)}</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">我方分數</td><td style="padding:6px 12px;">${escapeHtml(myScoreText)}</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">對手網址</td><td style="padding:6px 12px;">${isPk ? escapeHtml(competitorSummary.target_url) : "未填寫"}</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">對手分數</td><td style="padding:6px 12px;">${escapeHtml(compScoreText)}${verdict ? `（我方${escapeHtml(verdict.text)}）` : ""}</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">個資同意</td><td style="padding:6px 12px;">已明確勾選同意（consent: true）</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">追單三部曲</td><td style="padding:6px 12px;">即時信＋第 3 天（${escapeHtml(day3At || "")}）＋第 7 天（${escapeHtml(day7At || "")}）</td></tr>
    <tr><td style="padding:6px 12px;font-weight:700;">送出時間</td><td style="padding:6px 12px;">${escapeHtml(submittedAt)}</td></tr>
  </table>
</body>
</html>`;

  const text = [
    "anangeo.com 新名單通知",
    `訪客 Email：${email}`,
    `測驗網址：${targetSummary.target_url}`,
    `我方分數：${myScoreText}`,
    `對手網址：${isPk ? competitorSummary.target_url : "未填寫"}`,
    `對手分數：${compScoreText}${verdict ? `（我方${verdict.text}）` : ""}`,
    `追單排程：第 3 天 ${day3At || ""}｜第 7 天 ${day7At || ""}`,
    `送出時間：${submittedAt}`,
  ].join("\n");

  return { subject, html, text };
}

async function callResend(fetchFn, apiKey, url, body) {
  try {
    const resp = await fetchFn(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    return { ok: resp.ok, status: resp.status };
  } catch {
    return { ok: false, status: null };
  }
}

const CREATE_LEADS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  target_url TEXT NOT NULL,
  competitor_url TEXT,
  score INTEGER,
  competitor_score INTEGER,
  grade_light TEXT,
  summary_json TEXT,
  created_at TEXT NOT NULL
)
`.trim();

async function persistLeadToD1(env, record) {
  if (!env?.DB || typeof env.DB.prepare !== "function") {
    return { saved: false, id: null };
  }
  try {
    await env.DB.prepare(CREATE_LEADS_TABLE_SQL).run();
    const insertRes = await env.DB.prepare(
      `INSERT INTO leads (email, target_url, competitor_url, score, competitor_score, grade_light, summary_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        record.email,
        record.target_url,
        record.competitor_url,
        record.score,
        record.competitor_score,
        record.grade_light,
        record.summary_json,
        record.created_at
      )
      .run();
    return {
      saved: true,
      id: insertRes?.meta?.last_row_id ?? null,
    };
  } catch {
    return { saved: false, id: null };
  }
}

export async function onRequest(context) {
  const { request, env = {} } = context || {};

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse(
      {
        ok: false,
        code: "METHOD_NOT_ALLOWED",
        error: "此端點僅支援 POST 與 OPTIONS 請求。",
      },
      405
    );
  }

  const parsedBody = await readJsonBodyLimited(request, MAX_BODY_BYTES);
  if (!parsedBody.ok) {
    return jsonResponse(
      {
        ok: false,
        code: parsedBody.code,
        error: parsedBody.error,
      },
      parsedBody.status
    );
  }

  const body = parsedBody.data;

  // 1. 驗證個資同意（必須嚴格為布林 true）
  if (body.consent !== true) {
    return jsonResponse(
      {
        ok: false,
        code: "CONSENT_REQUIRED",
        error: "請先勾選同意條款，才能解鎖並寄送檢測報告。",
      },
      400
    );
  }

  // 2. 驗證 Email 格式
  const emailCheck = validateEmail(body.email);
  if (!emailCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        code: emailCheck.code,
        error: emailCheck.error,
      },
      400
    );
  }

  // 3. 驗證主測公開網址
  const targetCheck = validatePublicUrl(body.target_url);
  if (!targetCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        code: targetCheck.code,
        error: targetCheck.error,
      },
      400
    );
  }

  // 4. 驗證選填對手公開網址
  let compUrlHref = null;
  if (body.competitor_url !== undefined && body.competitor_url !== null && String(body.competitor_url).trim() !== "") {
    const compCheck = validatePublicUrl(String(body.competitor_url));
    if (!compCheck.ok) {
      return jsonResponse(
        {
          ok: false,
          code: compCheck.code,
          error: `對手網址驗證失敗：${compCheck.error}`,
        },
        400
      );
    }
    compUrlHref = compCheck.url.href;
  }

  // 5. 驗證與清理分數摘要資料
  const topScoreCheck = parseOptionalScore(body.score, "主測總分");
  if (!topScoreCheck.ok) {
    return jsonResponse({ ok: false, code: topScoreCheck.code, error: topScoreCheck.error }, 400);
  }
  const topCompScoreCheck = parseOptionalScore(body.competitor_score, "對手總分");
  if (!topCompScoreCheck.ok) {
    return jsonResponse({ ok: false, code: topCompScoreCheck.code, error: topCompScoreCheck.error }, 400);
  }

  const targetReportCheck = sanitizeReportSummary(body.report, topScoreCheck.value, targetCheck.url.href);
  if (!targetReportCheck.ok) {
    return jsonResponse({ ok: false, code: targetReportCheck.code, error: targetReportCheck.error }, 400);
  }

  let competitorSummary = null;
  if (compUrlHref) {
    const compReportCheck = sanitizeReportSummary(
      body.competitor_report,
      topCompScoreCheck.value,
      compUrlHref
    );
    if (!compReportCheck.ok) {
      return jsonResponse({ ok: false, code: compReportCheck.code, error: compReportCheck.error }, 400);
    }
    competitorSummary = compReportCheck.summary;
  }

  const nowMs =
    typeof context?.now === "number" && Number.isFinite(context.now) ? context.now : Date.now();
  const submittedAt = new Date(nowMs).toISOString();

  // 5.2 驗證選填單層推薦碼（?ref=）
  const rawRefCode = typeof body.ref_code === "string" ? body.ref_code.trim().toUpperCase() : "";
  const refCode = rawRefCode && REF_CODE_RE.test(rawRefCode) ? rawRefCode : null;

  // 5.3 選填店名（只用在信件，不寫進名單資料庫）
  const shopName = sanitizeShopName(body.shop_name);

  // 5.4 fs-08：選填「從哪裡知道我們」（僅存正規化白名單代號，不存自由輸入個資）
  const selfReportedSource = normalizeSelfReportedSource(
    body.self_reported_source ?? body.heard_from ?? body.how_found ?? null
  );

  // 5.5 若已綁定 Cloudflare D1（env.DB），同步寫入雲端 leads 表（容錯不影響前端解鎖）
  const d1Result = await persistLeadToD1(env, {
    email: emailCheck.email,
    target_url: targetReportCheck.summary.target_url,
    competitor_url: competitorSummary ? competitorSummary.target_url : null,
    score: targetReportCheck.summary.score,
    competitor_score: competitorSummary ? competitorSummary.score : null,
    grade_light: targetReportCheck.summary.grade_light,
    summary_json: JSON.stringify({
      target: targetReportCheck.summary,
      competitor: competitorSummary,
      ...(refCode ? { ref_code: refCode } : {}),
      ...(selfReportedSource ? { self_reported_source: selfReportedSource } : {}),
    }),
    created_at: submittedAt,
  });

  // 5.6 安全防搶綁：/api/lead 收到的 Email 尚未經 OTP 驗證，嚴禁呼叫 bindTrustedEmail；
  // 僅將 ref_code 暫存於 leads.summary_json，待完成信箱 OTP 驗證或真實成交時才正式綁定推薦關係。
  const referralRecorded = false;
  const referralPending = Boolean(refCode);

  // 6. 尚未設定 RESEND_API_KEY -> 優雅降級回傳 200 preview_unlock（絕不回 500）
  const apiKey = typeof env?.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  if (!apiKey) {
    return jsonResponse(
      {
        ok: true,
        unlocked: true,
        mail_sent: false,
        lead_stored: d1Result.saved,
        ...(refCode ? { ref_code: refCode, referral_recorded: referralRecorded, referral_pending: referralPending } : {}),
        followup_scheduled: {
          day3: false,
          day7: false,
          day3_at: null,
          day7_at: null,
        },
        mode: "preview_unlock",
        message: "完整報告已為您免費解鎖！歡迎加官方 LINE @954pwtpz 預約 GEO 健檢（20 題實測）。",
      },
      200
    );
  }

  // 7. 已設定 RESEND_API_KEY -> 平行寄送：第 0 天即時信 + 第 3 天(+72h)排程信 + 第 7 天(+168h)排程信 + Audience + 管理員通知
  const fetchFn = typeof context?.fetch === "function" ? context.fetch : globalThis.fetch;
  const fromAddress =
    typeof env?.RESEND_FROM === "string" && env.RESEND_FROM.trim()
      ? stripHeaderBreaks(env.RESEND_FROM)
      : DEFAULT_FROM;
  const audienceId = typeof env?.RESEND_AUDIENCE_ID === "string" ? env.RESEND_AUDIENCE_ID.trim() : "";
  const adminEmailRaw = typeof env?.ADMIN_NOTIFY_EMAIL === "string" ? env.ADMIN_NOTIFY_EMAIL.trim() : "";
  const adminEmailCheck = adminEmailRaw ? validateEmail(adminEmailRaw) : { ok: false };

  const day3At = new Date(nowMs + FOLLOWUP_DELAY_HOURS.day3 * 60 * 60 * 1000).toISOString();
  const day7At = new Date(nowMs + FOLLOWUP_DELAY_HOURS.day7 * 60 * 60 * 1000).toISOString();

  const visitorEmailContent = buildVisitorEmail({
    targetSummary: targetReportCheck.summary,
    competitorSummary,
    submittedAt,
    shopName,
    fromAddress,
  });

  const day3EmailContent = buildDay3CaseStudyEmail({
    targetSummary: targetReportCheck.summary,
    competitorSummary,
    shopName,
  });

  const day7EmailContent = buildDay7CreditReminderEmail({
    targetSummary: targetReportCheck.summary,
    competitorSummary,
    shopName,
  });

  // 第 1 封（當下立即寄出）
  const visitorPromise = callResend(fetchFn, apiKey, "https://api.resend.com/emails", {
    from: fromAddress,
    to: [emailCheck.email],
    subject: visitorEmailContent.subject,
    html: visitorEmailContent.html,
    text: visitorEmailContent.text,
  });

  // 第 2 封（+72 小時／第 3 天排程信，獨立容錯不影響即時信）
  const day3Promise = callResend(fetchFn, apiKey, "https://api.resend.com/emails", {
    from: fromAddress,
    to: [emailCheck.email],
    subject: day3EmailContent.subject,
    html: day3EmailContent.html,
    text: day3EmailContent.text,
    scheduled_at: day3At,
  });

  // 第 3 封（+168 小時／第 7 天排程信，獨立容錯不影響即時信）
  const day7Promise = callResend(fetchFn, apiKey, "https://api.resend.com/emails", {
    from: fromAddress,
    to: [emailCheck.email],
    subject: day7EmailContent.subject,
    html: day7EmailContent.html,
    text: day7EmailContent.text,
    scheduled_at: day7At,
  });

  const audiencePromise = audienceId
    ? callResend(
        fetchFn,
        apiKey,
        `https://api.resend.com/audiences/${encodeURIComponent(audienceId)}/contacts`,
        {
          email: emailCheck.email,
          unsubscribed: false,
        }
      )
    : Promise.resolve({ ok: false, skipped: true });

  const adminPromise = adminEmailCheck.ok
    ? (() => {
        const adminEmailContent = buildAdminNotifyEmail({
          email: emailCheck.email,
          targetSummary: targetReportCheck.summary,
          competitorSummary,
          submittedAt,
          day3At,
          day7At,
        });
        return callResend(fetchFn, apiKey, "https://api.resend.com/emails", {
          from: fromAddress,
          to: [adminEmailCheck.email],
          subject: adminEmailContent.subject,
          html: adminEmailContent.html,
          text: adminEmailContent.text,
        });
      })()
    : Promise.resolve({ ok: false, skipped: true });

  const [visitorRes, day3Res, day7Res, audienceRes, adminRes] = await Promise.all([
    visitorPromise,
    day3Promise,
    day7Promise,
    audiencePromise,
    adminPromise,
  ]);

  const mailSent = Boolean(visitorRes?.ok);
  const day3Scheduled = Boolean(day3Res?.ok);
  const day7Scheduled = Boolean(day7Res?.ok);

  return jsonResponse(
    {
      ok: true,
      unlocked: true,
      mail_sent: mailSent,
      lead_stored: d1Result.saved,
      ...(refCode ? { ref_code: refCode, referral_recorded: referralRecorded, referral_pending: referralPending } : {}),
      followup_scheduled: {
        day3: day3Scheduled,
        day7: day7Scheduled,
        day3_at: day3Scheduled ? day3At : null,
        day7_at: day7Scheduled ? day7At : null,
      },
      contact_saved: Boolean(audienceRes?.ok),
      admin_notified: Boolean(adminRes?.ok),
      ...(mailSent ? { mail_hint: buildMailHint(fromAddress) } : {}),
      mode: mailSent ? "resend_live" : "resend_fallback",
      message: mailSent
        ? "完整報告已解鎖並同步寄送至您的信箱！歡迎加官方 LINE @954pwtpz 預約 GEO 健檢。"
        : "完整報告已為您免費解鎖！（信件寄送暫時忙碌，您可直接檢視或複製完整明細並加 LINE @954pwtpz）。",
    },
    200
  );
}
