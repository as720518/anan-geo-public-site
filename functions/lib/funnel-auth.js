/**
 * GEO 官網四層漏斗唯讀統計服務間驗章 (`functions/lib/funnel-auth.js`，單號 fs-08)
 *
 * 完全沿用 act-06 與 `anan-points-hub/src/auth.js` 的 HMAC-SHA256 標準：
 *   hex(HMAC-SHA256(secret, "${caller}.${timestamp}.${METHOD}.${FUNNEL_PATH}.${sha256Hex(rawBody)}"))
 * - 專用密鑰環境變數 `FUNNEL_SECRET_GEO`（>=16 字、非佔位字、不可與其他任何環境變數同值）
 * - 專用去識別化鹽值 `FUNNEL_HASH_SALT`（>=16 字、非佔位字、不可與驗章密鑰或其他共用金鑰同值）
 * - 只收單一白名單呼叫者 `geo_weekly_monitor`；時間戳誤差上限 ±300 秒；body 串流上限 1024 bytes
 */

export const FUNNEL_CALLER = "geo_weekly_monitor";
export const FUNNEL_SECRET_ENV = "FUNNEL_SECRET_GEO";
export const FUNNEL_SALT_ENV = "FUNNEL_HASH_SALT";
export const FUNNEL_PATH = "/api/funnel/stats";

const MAX_SKEW_SECONDS = 300;
const MAX_BODY_BYTES = 1024;
const MIN_SECRET_LENGTH = 16;
const PLACEHOLDER_RE = /^(?:replace|your_|placeholder|changeme|example)/i;
const HEX_64_RE = /^[0-9a-f]{64}$/i;
const STRICT_INT_RE = /^\d{1,12}$/;
const textEncoder = new TextEncoder();

const trimmed = (v) => (typeof v === "string" ? v.trim() : "");
const deny = (reason) => ({ ok: false, reason });

export function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function sha256Hex(input) {
  const bytes = typeof input === "string" ? textEncoder.encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256Bytes(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(message));
  return new Uint8Array(sig);
}

function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function hexToBytes(hex) {
  if (!HEX_64_RE.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function pickDedicatedValue(env, envName) {
  const raw = env?.[envName];
  const own = trimmed(raw);
  if (own.length < MIN_SECRET_LENGTH || PLACEHOLDER_RE.test(own)) return "";
  const reused = Object.entries(env || {}).some(
    ([name, value]) => name !== envName && trimmed(value) === own
  );
  return reused ? "" : raw;
}

async function readLimitedBody(request) {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return buffer.slice(0, size);
    if (size + value.byteLength > MAX_BODY_BYTES) {
      reader.cancel().catch(() => {});
      return null;
    }
    buffer.set(value, size);
    size += value.byteLength;
  }
}

export async function verifyFunnelRequest(request, env, nowSec) {
  const secret = pickDedicatedValue(env, FUNNEL_SECRET_ENV);
  if (!secret) return deny("not_configured");

  const salt = pickDedicatedValue(env, FUNNEL_SALT_ENV);
  if (!salt) return deny("salt_not_configured");

  const caller = request.headers.get("x-points-caller") ?? "";
  const timestamp = request.headers.get("x-points-timestamp") ?? "";
  const signature = request.headers.get("x-points-signature") ?? "";
  if (!caller || !timestamp || !signature) return deny("missing_headers");
  if (caller !== FUNNEL_CALLER) return deny("bad_caller");
  if (!STRICT_INT_RE.test(timestamp)) return deny("bad_timestamp");
  if (Math.abs(nowSec - Number(timestamp)) > MAX_SKEW_SECONDS) return deny("expired");

  const sigBytes = hexToBytes(signature);
  if (!sigBytes) return deny("bad_signature");

  const rawBody = await readLimitedBody(request);
  if (!rawBody) return deny("body_too_large");

  const bodyHash = await sha256Hex(rawBody);
  const message = `${caller}.${timestamp}.${request.method.toUpperCase()}.${FUNNEL_PATH}.${bodyHash}`;
  const expected = await hmacSha256Bytes(message, secret);
  if (!timingSafeEqualBytes(expected, sigBytes)) return deny("bad_signature");

  return { ok: true, rawBody, salt };
}
