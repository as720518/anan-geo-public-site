// geo-pay-1：綠界科技（ECPay）全方位金流 AioCheckOut V5 工具。
// 照官網 personal-website 的 src/lib/ecpay.ts 移植，改用 Web Crypto（Cloudflare Workers 與 Node 皆可跑）。
// 本檔不讀寫資料庫、不印任何東西；金鑰只從 env 讀，不會出現在回傳給瀏覽器的資料裡。

const encoder = new TextEncoder();

export const ECPAY_STAGE_ACTION_URL = "https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5";
export const ECPAY_LIVE_ACTION_URL = "https://payment.ecpay.com.tw/Cashier/AioCheckOut/V5";

/** 綠界官方公開的測試商店（任何人都查得到，不是機密）。 */
export const ECPAY_STAGE_TEST_CONFIG = Object.freeze({
  merchantId: "3002607",
  hashKey: "pwFHCqoQZGmho4w6",
  hashIv: "EkRm7iFT261dpevs",
  actionUrl: ECPAY_STAGE_ACTION_URL,
});

/** 綠界官方公開的測試特店代號：這些店號的金鑰是公開的，任何人都算得出簽章。 */
export const ECPAY_PUBLIC_TEST_MERCHANT_IDS = new Set([
  "3002607", "3002599", "3003008", "2000132", "2000214", "2000933",
]);

/** ATM 繳費期限（天）與超商代碼繳費期限（分鐘），都是 3 天。 */
export const ECPAY_ATM_EXPIRE_DAYS = 3;
export const ECPAY_CVS_EXPIRE_MINUTES = 4320;

export function isEcpayTestMerchant(merchantId) {
  return ECPAY_PUBLIC_TEST_MERCHANT_IDS.has(String(merchantId ?? "").trim());
}

function envText(env, name) {
  const v = env?.[name];
  return typeof v === "string" ? v.trim() : "";
}

/**
 * 讀綠界設定。
 * - 三個變數都沒設：用官方測試商店（isStage=true）。
 * - 三個都設：用它們；付款網址只跟店號走（測試店號一律打測試站，其他一律打正式站）。
 * - 只設一部分：拒絕（不把正式店號和測試金鑰混用）。
 */
export function getEcpayConfig(env = {}) {
  const merchantId = envText(env, "ECPAY_MERCHANT_ID");
  const hashKey = envText(env, "ECPAY_HASH_KEY");
  const hashIv = envText(env, "ECPAY_HASH_IV");
  const setCount = [merchantId, hashKey, hashIv].filter(Boolean).length;
  if (setCount === 0) {
    return { ok: true, config: { ...ECPAY_STAGE_TEST_CONFIG, isStage: true } };
  }
  if (setCount !== 3) {
    return { ok: false, code: "ECPAY_PARTIAL_CONFIG" };
  }
  if (!/^\d{4,10}$/.test(merchantId)) {
    return { ok: false, code: "ECPAY_BAD_MERCHANT_ID" };
  }
  const isStage = isEcpayTestMerchant(merchantId);
  return {
    ok: true,
    config: {
      merchantId,
      hashKey,
      hashIv,
      isStage,
      actionUrl: isStage ? ECPAY_STAGE_ACTION_URL : ECPAY_LIVE_ACTION_URL,
    },
  };
}

/** 依綠界 .NET URL Encode 規範編碼並轉小寫。 */
export function ecpayUrlEncode(raw) {
  return encodeURIComponent(raw)
    .replace(/%20/g, "+")
    .replace(/~/g, "%7e")
    .replace(/'/g, "%27")
    .toLowerCase();
}

/** 依綠界 SHA-256（EncryptType=1）計算 CheckMacValue（大寫 16 進位 64 碼）。 */
export async function computeCheckMacValue(params, hashKey, hashIv) {
  const keys = Object.keys(params)
    .filter((k) => k !== "CheckMacValue" && params[k] !== undefined && params[k] !== null)
    .sort((a, b) => {
      const la = a.toLowerCase();
      const lb = b.toLowerCase();
      return la < lb ? -1 : la > lb ? 1 : 0;
    });
  const pairs = keys.map((k) => `${k}=${String(params[k])}`).join("&");
  const encoded = ecpayUrlEncode(`HashKey=${hashKey}&${pairs}&HashIV=${hashIv}`);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(encoded));
  let hex = "";
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
  return hex.toUpperCase();
}

function constantTimeEqual(a, b) {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** 常數時間比對綠界傳回的 CheckMacValue；沒帶或格式不對一律不過。 */
export async function verifyCheckMacValue(params, hashKey, hashIv) {
  const rawMac = params?.CheckMacValue;
  if (typeof rawMac !== "string") return false;
  const actual = rawMac.trim().toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(actual)) return false;
  if (!hashKey || !hashIv) return false;
  const expected = await computeCheckMacValue(params, hashKey, hashIv);
  return constantTimeEqual(actual, expected);
}

/** Unix 秒 → 台灣時間 `yyyy/MM/dd HH:mm:ss`。 */
export function formatEcpayTradeDate(unixSeconds) {
  const d = new Date((Math.floor(unixSeconds) + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

export function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/** 產生符合綠界限制（英數、最多 20 字元）的唯一特店交易編號。 */
export function generateMerchantTradeNo(unixSeconds) {
  const ts = Math.max(0, Math.floor(unixSeconds)).toString(36).toUpperCase();
  return `G${ts}${randomHex(7).toUpperCase()}`.slice(0, 20);
}

/**
 * 組裝綠界 AioCheckOut/V5 表單參數（含 CheckMacValue）。
 * 金額原樣送出：不加手續費、不拆單（一次呼叫＝一筆交易）。
 */
export async function buildEcpayCheckoutParams({
  config,
  merchantTradeNo,
  tradeDateSeconds,
  totalAmountTwd,
  itemName,
  tradeDesc,
  returnUrl,
  clientBackUrl,
  paymentInfoUrl,
  orderId,
}) {
  if (!Number.isInteger(totalAmountTwd) || totalAmountTwd <= 0) {
    throw new Error("ecpay_invalid_amount");
  }
  const params = {
    MerchantID: config.merchantId,
    MerchantTradeNo: merchantTradeNo,
    MerchantTradeDate: formatEcpayTradeDate(tradeDateSeconds),
    PaymentType: "aio",
    TotalAmount: String(totalAmountTwd),
    TradeDesc: tradeDesc,
    ItemName: itemName,
    ReturnURL: returnUrl,
    ClientBackURL: clientBackUrl,
    ChoosePayment: "ALL",
    EncryptType: "1",
    CustomField1: orderId,
    // ATM 3 天、超商代碼 3 天；超商條碼（2～5 天才銷帳）與 WebATM（手機不能用）不開
    ExpireDate: String(ECPAY_ATM_EXPIRE_DAYS),
    StoreExpireDate: String(ECPAY_CVS_EXPIRE_MINUTES),
    IgnorePayment: "BARCODE#WebATM",
  };
  // ATM／超商取號結果通知（這時客人還沒付錢）
  if (paymentInfoUrl) params.PaymentInfoURL = paymentInfoUrl;
  params.CheckMacValue = await computeCheckMacValue(params, config.hashKey, config.hashIv);
  return params;
}
