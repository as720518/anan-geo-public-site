// geo-desk-5（gd-05）：店家工作台的簽章連結與小秘書「工作台」回覆。
//
// 設計：
//   1. 連結只帶租戶代號與到期時間，簽章用 HMAC-SHA256，密鑰放環境變數
//      DESK_LINK_SECRET（至少 16 字，佔位字不算）。
//   2. 預設效期 30 天；過期、竄改、拿別家店的簽章打這家店，一律拒絕。
//   3. 小秘書只認綁定的 tenant，使用者打什麼都不能指定別家店。
//   4. 本模組不寫檔、不連網、不碰資料庫，可在 Workers 執行。

export const DESK_LINK_SECRET_ENV = "DESK_LINK_SECRET";
export const DESK_LINK_TTL_DAYS = 30;
export const SITE_ORIGIN = "https://anangeo.com";

const MIN_SECRET_LENGTH = 16;
const PLACEHOLDER_RE = /^(?:replace|your[_-]?|placeholder|changeme|example|test)/i;
const TENANT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_TOKEN_LENGTH = 2048;
const DAY_SECONDS = 86400;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function nowOr(value) {
  return Number.isInteger(value) && value > 0 ? value : Math.floor(Date.now() / 1000);
}

function isTenant(value) {
  return typeof value === "string" && TENANT_RE.test(value);
}

function readSecret(value) {
  const secret = typeof value === "string" ? value : "";
  if (secret.length < MIN_SECRET_LENGTH || PLACEHOLDER_RE.test(secret)) {
    throw new Error("desk_secret_not_configured");
  }
  return secret;
}

function secretOrEmpty(value) {
  try {
    return readSecret(value);
  } catch {
    return "";
  }
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(text) {
  if (typeof text !== "string" || !text || text.length > MAX_TOKEN_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSha256(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(signature);
}

function timingSafeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function createDeskToken({ tenant, secret, nowSec, ttlDays = DESK_LINK_TTL_DAYS } = {}) {
  if (!isTenant(tenant)) throw new Error("desk_tenant_invalid");
  const key = readSecret(secret);
  const days = Number.isInteger(ttlDays) && ttlDays > 0 ? ttlDays : DESK_LINK_TTL_DAYS;
  const issuedAt = nowOr(nowSec);
  const expiresAt = issuedAt + days * DAY_SECONDS;
  const payload = bytesToBase64Url(
    encoder.encode(JSON.stringify({ v: 1, t: tenant, e: expiresAt }))
  );
  const signature = await hmacSha256(payload, key);
  return `${payload}.${bytesToBase64Url(signature)}`;
}

export async function verifyDeskToken(token, { secret, nowSec, tenant } = {}) {
  const key = secretOrEmpty(secret);
  if (!key) return { ok: false, reason: "not_configured" };
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: "malformed" };
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };

  const payloadBytes = base64UrlToBytes(parts[0]);
  const signatureBytes = base64UrlToBytes(parts[1]);
  if (!payloadBytes || !signatureBytes || signatureBytes.length !== 32) {
    return { ok: false, reason: "malformed" };
  }
  // 只收自己產生的標準編碼，擋掉尾端補位不同、解出來卻一樣的變形。
  if (bytesToBase64Url(payloadBytes) !== parts[0] || bytesToBase64Url(signatureBytes) !== parts[1]) {
    return { ok: false, reason: "malformed" };
  }

  let payload;
  try {
    payload = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (
    !payload ||
    payload.v !== 1 ||
    !isTenant(payload.t) ||
    !Number.isInteger(payload.e)
  ) {
    return { ok: false, reason: "malformed" };
  }

  const expected = await hmacSha256(parts[0], key);
  if (!timingSafeEqual(expected, signatureBytes)) return { ok: false, reason: "bad_signature" };

  const now = nowOr(nowSec);
  if (now >= payload.e) return { ok: false, reason: "expired" };
  if (tenant !== undefined && tenant !== payload.t) {
    return { ok: false, reason: "tenant_mismatch" };
  }

  return { ok: true, tenant: payload.t, exp: payload.e };
}

export function buildDeskUrl({ baseUrl = SITE_ORIGIN, tenant, token } = {}) {
  if (!isTenant(tenant)) throw new Error("desk_tenant_invalid");
  if (typeof token !== "string" || !token) throw new Error("desk_token_invalid");
  const url = new URL(`/desk/${encodeURIComponent(tenant)}`, baseUrl);
  url.searchParams.set("t", token);
  return url.toString();
}

export async function createDeskLink({
  tenant,
  secret,
  baseUrl = SITE_ORIGIN,
  nowSec,
  ttlDays = DESK_LINK_TTL_DAYS,
} = {}) {
  const token = await createDeskToken({ tenant, secret, nowSec, ttlDays });
  const url = buildDeskUrl({ baseUrl, tenant, token });
  return { tenant, token, url, exp: nowOr(nowSec) + ttlDays * DAY_SECONDS };
}

// 小秘書收到「工作台」時的回覆。tenant 是這支帳號綁定的店家，不是使用者輸入。
export async function buildSecretaryDeskReply({
  text,
  tenant,
  secret,
  baseUrl = SITE_ORIGIN,
  nowSec,
  ttlDays = DESK_LINK_TTL_DAYS,
} = {}) {
  const command = typeof text === "string" ? text.trim() : "";
  if (command !== "工作台") return { matched: false, reply: null, url: null, tenant: null };

  if (!isTenant(tenant)) {
    return {
      matched: true,
      reply: "這個帳號還沒有綁定店家，請先完成店家綁定。",
      url: null,
      tenant: null,
    };
  }

  let link;
  try {
    link = await createDeskLink({ tenant, secret, baseUrl, nowSec, ttlDays });
  } catch {
    return {
      matched: true,
      reply: "工作台連結暫時無法產生，請稍後再試。",
      url: null,
      tenant,
    };
  }

  return {
    matched: true,
    reply: `本週工作台：${link.url}\n連結 ${ttlDays} 天內有效，只會開這家店的資料。`,
    url: link.url,
    tenant,
    exp: link.exp,
  };
}
