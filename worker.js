import { isRefBindV2 } from "./functions/lib/geo-pay.js";
import { runRefBindDailyJobs } from "./functions/lib/ref-bind-cron.js";
import { publicName } from "./functions/lib/public-name.js";
import { onRequest as handleApiCheck } from "./functions/api/check.js";
import { onRequest as handleApiLead } from "./functions/api/lead.js";
import { onRequest as handleApiPointsPublic } from "./functions/api/points-public.js";
import { onRequest as handleApiPay } from "./functions/api/pay.js";
import { onRequest as handleApiWallet } from "./functions/api/wallet.js";
import {
  onRequest as handleApiAdmin,
  isAdminAuthorized,
  verifySessionRequest,
} from "./functions/api/admin.js";
import { handleWriterRequest } from "./functions/lib/geo-writer.js";
import { handleRadarRequest, runRadarCron, mapRelayCode } from "./functions/lib/geo-radar.js";
// geo-daily-1：每日內容流水線讀問題雷達新問題（內部端點，要權杖）
import { handleDailyTopicsRequest } from "./functions/lib/geo-daily-topics.js";
// fs-08：四層漏斗諮詢與成交去重彙整（唯讀；HMAC 簽章）
import { FUNNEL_PATH } from "./functions/lib/funnel-auth.js";
import { handleFunnelStatsRequest } from "./functions/lib/funnel-stats.js";
// geo-articles-1：官網貼文每篇獨立成頁（/articles/…）、首頁只留最新 3 篇、sitemap／llms 收錄
import {
  loadArticles,
  handleArticlesRequest,
  renderHomeLatestSection,
  injectArticlesIntoSitemap,
  injectArticlesIntoLlms,
  injectArticlesIntoLlmsFull,
  injectArticlesIntoRss,
} from "./functions/lib/geo-articles.js";

const DEFAULT_RELAY_TENANT_SLUG = "geo-26d78867";
const RELAY_ADMIN_PRIMARY_BASE = "https://relay.anangeo.com";
const RELAY_ADMIN_FALLBACK_BASE = "https://anan-social-relay.as720518.workers.dev";
const RELAY_ADMIN_READ_TIMEOUT_MS = 8000;
// geo-relay-fix-1：勾 Threads 發布要建容器＋等待＋發布（＋首則回覆），15 秒不夠，放寬到 60 秒
const RELAY_ADMIN_WRITE_TIMEOUT_MS = 60000;
const RELAY_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const MAX_PROMOTION_BODY_BYTES = 64 * 1024;
const RELAY_PROMOTIONS_SLOT = "<!-- RELAY_PROMOTIONS_SLOT -->";


function stripXmlControlChars(value) {
  let out = "";
  const str = String(value ?? "");
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20) {
      out += str[i];
    }
  }
  return out;
}



function sanitizeHttpUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    return parsed.toString();
  } catch {
    return "";
  }
}



// geo-articles-1：舊的首頁整串注入（normalizePromotion／fetchRelayPromotions／injectPromotionsInto*）
// 已移到 functions/lib/geo-articles.js（備份：worker.js.bak-1128-articles）

function buildInjectedResponse(originalResp, newBody, fallbackContentType) {
  const headers = new Headers(originalResp.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "public, max-age=60");
  const ct = headers.get("content-type") || "";
  if (!ct) {
    headers.set("content-type", fallbackContentType);
  } else if (!ct.toLowerCase().includes("charset=")) {
    headers.set("content-type", `${ct}; charset=utf-8`);
  }
  return new Response(newBody, {
    status: originalResp.status,
    statusText: originalResp.statusText,
    headers,
  });
}

function withUtf8Charset(response) {
  const ct = response.headers.get("content-type");
  if (!ct) return response;
  const lower = ct.toLowerCase();
  const isTargetText =
    lower.startsWith("text/html") ||
    lower.startsWith("text/plain") ||
    lower.startsWith("text/markdown") ||
    lower.startsWith("application/rss+xml") ||
    lower.startsWith("application/xml") ||
    lower.startsWith("text/xml");
  if (!isTargetText || lower.includes("charset=")) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("content-type", `${ct}; charset=utf-8`);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function withAdminNoIndexHeaders(response, pathname) {
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  const ct = (headers.get("content-type") || "").toLowerCase();
  if (ct.startsWith("text/html") || pathname === "/admin/" || pathname.endsWith("/index.html")) {
    headers.set("cache-control", "no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function adminProxyJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function resolveRelayAdminBaseUrls(env) {
  const custom =
    typeof env?.RELAY_ADMIN_BASE_URL === "string"
      ? env.RELAY_ADMIN_BASE_URL.trim().replace(/\/+$/, "")
      : "";
  if (custom) {
    if (!sanitizeHttpUrl(custom)) return null;
    return [custom];
  }
  return [RELAY_ADMIN_PRIMARY_BASE, RELAY_ADMIN_FALLBACK_BASE];
}

function resolveRelayTimeoutMs(envValue, fallbackMs) {
  const n = Number(typeof envValue === "string" ? envValue.trim() : envValue);
  if (Number.isInteger(n) && n > 0 && n <= 120000) return n;
  return fallbackMs;
}

function resolveRelayIdempotencyKey(request) {
  const fromClient = (request.headers.get("Idempotency-Key") || "").trim();
  if (RELAY_IDEMPOTENCY_KEY_RE.test(fromClient)) return fromClient;
  return `geo-${crypto.randomUUID()}`;
}

/**
 * 轉送到貼文中繼（relay）。
 * - 讀取（GET）：逾時、連線失敗或 5xx 時可改試備援網址。
 * - 寫入（POST／DELETE）：請求一旦送出（逾時中斷或已收到任何回應）就不再重送，避免重複建立；
 *   只有連線前就失敗（丟出非逾時錯誤）才改試備援，並帶同一個 Idempotency-Key 讓 relay 去重。
 */
async function forwardRelayAdminRequest({ baseUrls, pathAndQuery, method, token, bodyJson, timeoutMs, idempotencyKey }) {
  const isWrite = method !== "GET";
  let writeMaybeDelivered = false;
  for (let i = 0; i < baseUrls.length; i += 1) {
    const targetUrl = `${baseUrls[i]}${pathAndQuery}`;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const headers = {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      };
      if (bodyJson !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (idempotencyKey) {
        headers["Idempotency-Key"] = idempotencyKey;
      }
      const resp = await fetch(targetUrl, {
        method,
        headers,
        body: bodyJson,
        signal: controller.signal,
      });
      if (!isWrite && resp.status >= 500 && i < baseUrls.length - 1) {
        try {
          await resp.body?.cancel();
        } catch {}
        continue;
      }
      const rawText = await resp.text();
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (isWrite && resp.status >= 500 && !parsed.error) {
          parsed.error = `貼文中繼回應異常（HTTP ${resp.status}），這篇可能已經建立，請重新整理清單確認，不要直接重按。`;
        }
        return adminProxyJsonResponse(parsed, resp.status);
      }
      let errorText = "";
      if (resp.ok) {
        errorText = "貼文中繼回傳非預期格式。";
      } else if (isWrite && resp.status >= 500) {
        errorText = `貼文中繼回應異常（HTTP ${resp.status}），這篇可能已經建立，請重新整理清單確認，不要直接重按。`;
      } else {
        errorText = `貼文中繼暫時無法回應（HTTP ${resp.status}）。`;
      }
      return adminProxyJsonResponse({ ok: resp.ok, error: errorText }, resp.status);
    } catch (err) {
      const aborted = timedOut || err?.name === "AbortError";
      if (isWrite && aborted) {
        // 已送出但等不到回應：不重送，避免重複建立
        writeMaybeDelivered = true;
        break;
      }
      if (i < baseUrls.length - 1) continue;
    } finally {
      clearTimeout(timer);
    }
  }
  if (writeMaybeDelivered) {
    return adminProxyJsonResponse(
      {
        ok: false,
        code: "RELAY_WRITE_UNCONFIRMED",
        error:
          method === "DELETE"
            ? "已送出下架，但等太久沒收到回覆；可能已經下架，請重新整理清單確認。"
            : "已送出，但等太久沒收到回覆；這篇可能已發布（含 Threads），請重新整理清單確認，不要直接重按「立即發布」。",
      },
      504
    );
  }
  return adminProxyJsonResponse(
    {
      ok: false,
      code: "RELAY_UPSTREAM_UNAVAILABLE",
      error: isWrite
        ? "連不上貼文中繼服務，這次沒有送出，請稍後再試。"
        : "無法連線至貼文中繼服務，請稍後再試。",
    },
    502
  );
}

async function handleAdminPromotionsProxy(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  // 嚴格驗證站長登入 Session（未登入一律 401，合夥人一律 403）
  const authorized = await isAdminAuthorized(request, env);
  if (!authorized) {
    const sessionCheck = await verifySessionRequest(request, env);
    if (sessionCheck.ok && sessionCheck.role === "partner") {
      return adminProxyJsonResponse(
        { ok: false, code: "FORBIDDEN", error: "合夥人權限無法管理官網貼文。" },
        403
      );
    }
    return adminProxyJsonResponse(
      { ok: false, code: "UNAUTHORIZED", error: "請先輸入站長管理密碼登入後台。" },
      401
    );
  }

  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "POST" && method !== "DELETE") {
    return adminProxyJsonResponse(
      { ok: false, code: "METHOD_NOT_ALLOWED", error: "此端點僅支援 GET、POST 與 DELETE。" },
      405
    );
  }

  const relayAdminToken = typeof env?.RELAY_ADMIN_TOKEN === "string" ? env.RELAY_ADMIN_TOKEN.trim() : "";
  if (!relayAdminToken) {
    return adminProxyJsonResponse(
      {
        ok: false,
        code: "RELAY_ADMIN_TOKEN_NOT_CONFIGURED",
        error: "尚未設定官網貼文管理權杖（RELAY_ADMIN_TOKEN），請於 Cloudflare Workers 後台新增此 Secret 後即可使用。",
      },
      503
    );
  }

  const tenant = (env?.RELAY_TENANT_SLUG || DEFAULT_RELAY_TENANT_SLUG).trim() || DEFAULT_RELAY_TENANT_SLUG;
  const baseUrls = resolveRelayAdminBaseUrls(env);
  if (!baseUrls) {
    return adminProxyJsonResponse(
      { ok: false, code: "INVALID_RELAY_BASE_URL", error: "RELAY_ADMIN_BASE_URL 格式無效。" },
      500
    );
  }

  const reqUrl = new URL(request.url);
  const readTimeoutMs = resolveRelayTimeoutMs(env?.RELAY_ADMIN_READ_TIMEOUT_MS, RELAY_ADMIN_READ_TIMEOUT_MS);
  const writeTimeoutMs = resolveRelayTimeoutMs(env?.RELAY_ADMIN_WRITE_TIMEOUT_MS, RELAY_ADMIN_WRITE_TIMEOUT_MS);

  if (method === "GET") {
    const params = new URLSearchParams({ tenant });
    const rawLimit = reqUrl.searchParams.get("limit");
    if (rawLimit !== null && rawLimit.trim() !== "") {
      const limitNum = Number(rawLimit);
      if (Number.isInteger(limitNum) && limitNum >= 1 && limitNum <= 50) {
        params.set("limit", String(limitNum));
      }
    }
    return forwardRelayAdminRequest({
      baseUrls,
      pathAndQuery: `/api/admin/promotions?${params.toString()}`,
      method: "GET",
      token: relayAdminToken,
      timeoutMs: readTimeoutMs,
    });
  }

  if (method === "POST") {
    let rawBody = "";
    try {
      rawBody = await request.text();
    } catch {
      return adminProxyJsonResponse({ ok: false, code: "INVALID_BODY", error: "無法讀取貼文內容。" }, 400);
    }
    if (new TextEncoder().encode(rawBody).byteLength > MAX_PROMOTION_BODY_BYTES) {
      return adminProxyJsonResponse({ ok: false, code: "PAYLOAD_TOO_LARGE", error: "貼文資料量超過上限。" }, 413);
    }
    let body = null;
    try {
      body = rawBody.trim() ? JSON.parse(rawBody) : null;
    } catch {
      body = null;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return adminProxyJsonResponse({ ok: false, code: "INVALID_JSON", error: "請傳入正確的 JSON 物件。" }, 400);
    }

    const title = stripXmlControlChars(body.title ?? "").trim().slice(0, 180);
    const summary = stripXmlControlChars(body.summary ?? "").trim().slice(0, 1200);
    const priceSummary = stripXmlControlChars(body.price_summary ?? "").trim().slice(0, 120);
    const rawImageUrl = typeof body.image_url === "string" ? body.image_url.trim() : "";
    const publishToThreads = Boolean(body.publish_to_threads);

    if (!title) {
      return adminProxyJsonResponse({ ok: false, code: "MISSING_TITLE", error: "請填寫貼文標題。" }, 400);
    }
    if (!summary) {
      return adminProxyJsonResponse({ ok: false, code: "MISSING_SUMMARY", error: "請填寫貼文內容摘要。" }, 400);
    }

    let safeImageUrl = "";
    if (rawImageUrl) {
      safeImageUrl = sanitizeHttpUrl(rawImageUrl);
      if (!safeImageUrl) {
        return adminProxyJsonResponse(
          { ok: false, code: "INVALID_IMAGE_URL", error: "圖片網址必須為有效的 https:// 或 http:// 公開連結。" },
          400
        );
      }
    }

    // 強制注入伺服器端 tenant_slug，絕不信任前端傳入的租戶
    const upstreamPayload = {
      tenant_slug: tenant,
      title,
      summary,
      price_summary: priceSummary,
      image_url: safeImageUrl,
      publish_to_threads: publishToThreads,
    };

    return forwardRelayAdminRequest({
      baseUrls,
      pathAndQuery: "/api/admin/promotions",
      method: "POST",
      token: relayAdminToken,
      bodyJson: JSON.stringify(upstreamPayload),
      timeoutMs: writeTimeoutMs,
      idempotencyKey: resolveRelayIdempotencyKey(request),
    });
  }

  // DELETE /api/admin/promotions?id=...
  const promoId = (reqUrl.searchParams.get("id") || "").trim();
  if (!promoId || promoId.length > 128 || /[\s\u0000-\u001f\u007f]/.test(promoId)) {
    return adminProxyJsonResponse({ ok: false, code: "INVALID_ID", error: "請提供有效的貼文編號。" }, 400);
  }
  const delParams = new URLSearchParams({ tenant, id: promoId });
  return forwardRelayAdminRequest({
    baseUrls,
    pathAndQuery: `/api/admin/promotions?${delParams.toString()}`,
    method: "DELETE",
    token: relayAdminToken,
    timeoutMs: readTimeoutMs,
  });
}

function createSmartFetch(url, env) {
  const selfHosts = new Set([url.hostname, "anangeo.com", "www.anangeo.com"]);
  return (input, init) => {
    const target = typeof input === "string" ? input : input?.url || "";
    try {
      const parsed = new URL(target);
      if (env?.ASSETS && selfHosts.has(parsed.hostname)) {
        return env.ASSETS.fetch(new Request(parsed.toString(), init)).then(withUtf8Charset);
      }
    } catch {}
    return fetch(input, init);
  };
}

// geo-radar-1：問題雷達 → relay 的 Threads 關鍵字搜尋（沒權杖／沒權限都回 available:false，不丟錯）
async function relayKeywordSearch(env, q, since) {
  const token = typeof env?.RELAY_ADMIN_TOKEN === "string" ? env.RELAY_ADMIN_TOKEN.trim() : "";
  if (!token) return { available: false, reason: "not_configured" };
  const baseUrls = resolveRelayAdminBaseUrls(env);
  if (!baseUrls) return { available: false, reason: "not_configured" };
  const tenant = (env?.RELAY_TENANT_SLUG || DEFAULT_RELAY_TENANT_SLUG).trim() || DEFAULT_RELAY_TENANT_SLUG;
  const params = new URLSearchParams({ tenant, q });
  if (since) params.set("since", since);
  const resp = await forwardRelayAdminRequest({
    baseUrls,
    pathAndQuery: `/api/admin/threads/keyword-search?${params.toString()}`,
    method: "GET",
    token,
    timeoutMs: resolveRelayTimeoutMs(env?.RELAY_ADMIN_READ_TIMEOUT_MS, RELAY_ADMIN_READ_TIMEOUT_MS),
  });
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (resp.ok && data && data.available === true) return { available: true, items: Array.isArray(data.items) ? data.items : [] };
  return { available: false, reason: data?.code ? mapRelayCode(data.code) : "relay_error" };
}

// help-entry-geo-1：官網小幫手站內代理。
// 對外只開 product=geo，前端不用跨網域；付款頁的 CSP（connect-src 'self'）也能用。
// 大腦位址用 HELP_BRAIN_URL 覆寫，沒設用預設；帶上真正的 cf-connecting-ip 讓匿名計次照人算。
const HELP_BRAIN_DEFAULT = "https://anan-help-brain.as720518.workers.dev";
const HELP_PROXY_ALLOWED_PATHS = new Set(["/api/help/ask", "/api/help/feedback"]);

function helpProxyJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function handleHelpProxy({ request, env, pathname }) {
  if (request.method !== "POST") {
    return helpProxyJson({ ok: false, error: "method_not_allowed" }, 405);
  }
  if (!HELP_PROXY_ALLOWED_PATHS.has(pathname)) {
    return helpProxyJson({ ok: false, error: "not_found" }, 404);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return helpProxyJson({ ok: false, error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object" || typeof body.message !== "string" || !body.message.trim()) {
    return helpProxyJson({ ok: false, error: "message_required" }, 400);
  }
  const payload = {
    product: "geo",
    message: body.message.trim().slice(0, 600),
    helpful: body.helpful === true,
  };
  if (typeof body.kb_id === "string" && body.kb_id.trim()) payload.kb_id = body.kb_id.trim().slice(0, 80);

  const headers = { "content-type": "application/json" };
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp) headers["cf-connecting-ip"] = clientIp;
  if (env?.HELP_RELAY_KEY) headers["x-help-relay-key"] = String(env.HELP_RELAY_KEY);

  const base = String(env?.HELP_BRAIN_URL || HELP_BRAIN_DEFAULT).trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}${pathname}`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(8000) : undefined,
    });
    const text = await res.text();
    return new Response(publicName(text), {
      status: res.status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return helpProxyJson({ ok: false, error: "brain_unavailable", handoff: true }, 503);
  }
}

export default {
  // geo-radar-1：每日排程跑一次問題雷達搜尋（受每日次數上限控管；沒權限就只記狀態）
  async scheduled(event, env, ctx) {
    const job = runRadarCron({
      env,
      relaySearch: (q, since) => relayKeywordSearch(env, q, since),
      now: Number(event?.scheduledTime) || Date.now(),
    }).catch((err) => {
      console.error(JSON.stringify({ event: "geo_radar_cron_failed", error: String(err?.message || err).slice(0, 200) }));
    });
    // ref-bind-1：同一個每日排程順便叫帳本放行過退款期的獎勵、清到期點數、寄到期提醒
    const refBindJob = isRefBindV2(env)
      ? runRefBindDailyJobs({ env })
          .then((res) => {
            if (!res.ok) console.error(JSON.stringify({ event: "ref_bind_daily_incomplete", steps: res.steps }));
          })
          .catch((err) => {
            console.error(JSON.stringify({ event: "ref_bind_daily_failed", error: String(err?.message || err).slice(0, 200) }));
          })
      : Promise.resolve();
    const all = Promise.all([job, refBindJob]);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(all);
    else await all;
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const hostname = url.hostname.toLowerCase();

    // geo15-an-01：http 一律 301 到 https://anangeo.com（www 同步收斂到 apex，一層到位）
    // 只針對正式網域；localhost／預覽網域維持原樣，避免本機開發與測試被踢到 https。
    if (url.protocol !== "https:" && (hostname === "anangeo.com" || hostname === "www.anangeo.com")) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `https://anangeo.com${url.pathname}${url.search}`,
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // 1. 正規化 www.anangeo.com → 301 永久轉向 https://anangeo.com
    if (hostname === "www.anangeo.com") {
      const target = `https://anangeo.com${url.pathname}${url.search}`;
      return new Response(null, {
        status: 301,
        headers: {
          Location: target,
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // 2. API 端點：免費看網站分數、名單解鎖與雲端手機後台（含 /api/admin/search-competitors）
    // help-entry-geo-1：小幫手站內代理（只轉 product=geo，前端同源、付款頁 CSP 也放行）
    if (url.pathname === "/api/help/ask" || url.pathname === "/api/help/feedback") {
      return handleHelpProxy({ request, env, pathname: url.pathname });
    }
    if (url.pathname === "/api/check") {
      return handleApiCheck({ request, env, fetch: createSmartFetch(url, env) });
    }
    if (url.pathname === "/api/lead") {
      return handleApiLead({ request, env });
    }
    if (url.pathname === "/api/points" || url.pathname.startsWith("/api/points/")) {
      return handleApiPointsPublic({ request, env, fetch: createSmartFetch(url, env) });
    }
    // geo-pay-1：綠界線上付款（固定方案、付款單、付款結果通知）
    if (url.pathname.startsWith("/api/pay/")) {
      return handleApiPay({ request, env });
    }
    // wallet-v1：靈感點錢包（Email 驗證碼登入、看餘額與明細、換體驗券）
    if (url.pathname === "/api/wallet" || url.pathname.startsWith("/api/wallet/")) {
      return handleApiWallet({ request, env });
    }
    const normalizedPath = url.pathname.replace(/\/+$/, "");
    if (normalizedPath === FUNNEL_PATH) {
      return handleFunnelStatsRequest(request, env, Date.now());
    }
    if (normalizedPath === "/api/internal/daily-topics") {
      return handleDailyTopicsRequest(request, env);
    }
    if (normalizedPath === "/api/admin/promotions") {
      return handleAdminPromotionsProxy(request, env);
    }
    // geo-writer-1：官網貼文 ✨ 文章助手（出題／一句話寫成草稿；只限站長、不自動發布）
    if (normalizedPath === "/api/admin/writer/topics" || normalizedPath === "/api/admin/writer/draft") {
      return handleWriterRequest(request, env, { isAdminAuthorized, verifySessionRequest });
    }
    // geo-radar-1：🔎 問題雷達（只限站長；不自動發布、不自動留言）
    if (normalizedPath === "/api/admin/radar" || normalizedPath.startsWith("/api/admin/radar/")) {
      return handleRadarRequest(request, env, {
        isAdminAuthorized,
        verifySessionRequest,
        relaySearch: (q, since) => relayKeywordSearch(env, q, since),
      });
    }
    if (
      url.pathname === "/api/admin/search-competitors" ||
      url.pathname === "/api/admin" ||
      url.pathname.startsWith("/api/admin/")
    ) {
      return handleApiAdmin({ request, env, fetch: createSmartFetch(url, env) });
    }

    // 2.4 geo-articles-1：文章列表、分頁、分類與單篇（即時讀 relay＋D1 存檔）
    if (url.pathname === "/articles" || url.pathname.startsWith("/articles/")) {
      const articlesResp = await handleArticlesRequest(request, env, ctx);
      if (articlesResp) return articlesResp;
    }

    // 2.5 正規化 /admin → 301 轉向 /admin/，以及 /all、/from-video、/from-card 補齊尾斜線
    if (url.pathname === "/admin") {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${url.origin}/admin/${url.search}`,
          "X-Robots-Tag": "noindex, nofollow",
          "Cache-Control": "no-store",
        },
      });
    }
    if (url.pathname === "/all" || url.pathname === "/from-video" || url.pathname === "/from-card") {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${url.origin}${url.pathname}/${url.search}`,
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // 3. Markdown 內容協商（僅當 AI 代理明確請求 text/markdown 且不要求 text/html 時）
    const accept = (request.headers.get("accept") || "").toLowerCase();
    if (
      (url.pathname === "/" || url.pathname === "/index.html") &&
      accept.includes("text/markdown") &&
      !accept.includes("text/html")
    ) {
      const mdReq = new Request(new URL("/llms.txt", url.origin).toString(), {
        method: request.method,
        headers: request.headers,
      });
      const mdResp = await env.ASSETS.fetch(mdReq);
      if (mdResp.ok) {
        const headers = new Headers(mdResp.headers);
        headers.set("content-type", "text/markdown; charset=utf-8");
        headers.set("vary", "Accept");
        return new Response(mdResp.body, {
          status: mdResp.status,
          statusText: mdResp.statusText,
          headers,
        });
      }
    }

    // 4. 靜態資產派發並為 text/html、text/plain 補齊 charset=utf-8；/admin/* 與 VIP 專屬頁強制補 noindex
    const assetResp = withUtf8Charset(await env.ASSETS.fetch(request));
    if (
      url.pathname.startsWith("/admin/") ||
      url.pathname === "/guides/store-owner-vip" ||
      url.pathname.startsWith("/guides/store-owner-vip/")
    ) {
      return withAdminNoIndexHeaders(assetResp, url.pathname);
    }

    // 5. 文章即時注入（僅 GET 且回應 200；relay 逾時改用 D1 存檔，兩者都沒有就原樣降級）
    //    geo-articles-1：首頁只放最新 3 篇；sitemap／llms.txt／llms-full.txt／rss.xml 收錄每篇文章網址
    if (request.method === "GET" && assetResp.ok) {
      const p = url.pathname;
      const injectors = {
        "/": [(body, list) => (list.length && body.includes(RELAY_PROMOTIONS_SLOT) ? body.replace(RELAY_PROMOTIONS_SLOT, () => renderHomeLatestSection(list)) : null), "text/html; charset=utf-8"],
        "/sitemap.xml": [injectArticlesIntoSitemap, "application/xml; charset=utf-8"],
        "/llms.txt": [injectArticlesIntoLlms, "text/plain; charset=utf-8"],
        "/llms-full.txt": [injectArticlesIntoLlmsFull, "text/plain; charset=utf-8"],
        "/rss.xml": [injectArticlesIntoRss, "application/rss+xml; charset=utf-8"],
      };
      injectors["/index.html"] = injectors["/"];
      injectors["/all/"] = injectors["/"];
      injectors["/all/index.html"] = injectors["/"];
      const injector = injectors[p];
      if (injector) {
        const originalBody = await assetResp.text();
        let articles = [];
        try {
          articles = await loadArticles(env, ctx);
        } catch {
          articles = [];
        }
        const injected = injector[0](originalBody, articles);
        if (injected !== null && injected !== undefined) {
          return buildInjectedResponse(assetResp, injected, injector[1]);
        }
        return new Response(originalBody, {
          status: assetResp.status,
          statusText: assetResp.statusText,
          headers: assetResp.headers,
        });
      }
    }

    return assetResp;
  },
};
