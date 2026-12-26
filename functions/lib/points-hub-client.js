/**
 * 阿男 GEO 公開站對共通帳本中心 (`anan-points-hub`) 用戶端
 *
 * 雙通道傳輸：
 * 1. 優先使用 Cloudflare Service Binding (`env.POINTS_HUB.fetch(...)`)
 * 2. 未設 Service Binding 時回退至 HTTPS `env.POINTS_HUB_BASE_URL`
 * 全程皆以標準 Web Crypto HMAC-SHA256 附加 X-Points-Caller / X-Points-Timestamp / X-Points-Signature 驗章標頭。
 * 零明文金鑰、零外部依賴。
 */

export const GEO_POINTS_CALLER = "geo_web";
export const DEFAULT_PARTNER_RATE_BPS = 1000; // 10%，僅適用阿男自有業務（音樂／GEO）
export const DEFAULT_TIMEOUT_MS = 8000;

export const VIP_VOUCHER_TYPES = Object.freeze([
  {
    type: "song_590_free",
    label: "免費兌換 1 首 590 客製完整歌",
    needsPoints: false,
  },
  {
    type: "lyrics_3x",
    label: "免費多寫／重寫 3 次歌詞",
    needsPoints: false,
  },
  {
    type: "geo_trial_14d",
    label: "免費開通 GEO 14 天體驗",
    needsPoints: false,
  },
  {
    type: "grant_free_points",
    label: "贈送指定回饋／任務點",
    needsPoints: true,
  },
  {
    type: "grant_paid_points",
    label: "贈送指定創作點",
    needsPoints: true,
  },
  {
    // voucher-hub-1：名片專業版 30 天（客人到錢包頁兌換；名片端套用由 nc-coupon-1 做）
    type: "namecard_pro_30d",
    label: "名片專業版 30 天",
    needsPoints: false,
  },
]);

/** voucher-hub-1：共用「兌換體驗券」入口（各產品都連到這裡） */
export const VOUCHER_ENTRY_URL = "https://anangeo.com/wallet/";

export function buildVoucherEntryUrl(rawCode) {
  const code = String(rawCode || "").trim().toUpperCase();
  return code ? `${VOUCHER_ENTRY_URL}?voucher=${encodeURIComponent(code)}` : `${VOUCHER_ENTRY_URL}#voucher`;
}

const textEncoder = new TextEncoder();

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(String(input ?? "")));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(message, secret) {
  if (!secret) throw new Error("POINTS_HUB_SHARED_SECRET 不可為空");
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export async function buildSignedPointsHeaders({
  caller = GEO_POINTS_CALLER,
  timestamp = Math.floor(Date.now() / 1000),
  method = "GET",
  pathname = "/",
  rawBody = "",
  secret = "",
}) {
  const ts = String(timestamp);
  const upperMethod = String(method).toUpperCase();
  const bodyHash = await sha256Hex(rawBody);
  const canonical = `${caller}.${ts}.${upperMethod}.${pathname}.${bodyHash}`;
  const signature = await hmacSha256Hex(canonical, secret);
  return {
    "X-Points-Caller": caller,
    "X-Points-Timestamp": ts,
    "X-Points-Signature": signature,
  };
}

/**
 * 產生站長可直接複製貼給客人的白話問候語（嚴守官網零禁字規範）
 */
export function buildVipGreetingMessage({ voucherType, rawCode, pointsAmount = 0, recipientNote = "" }) {
  const cleanNote = String(recipientNote || "").trim();
  const greetingHead = cleanNote ? `哈囉（${cleanNote}），我是阿男！` : "哈囉，我是阿男！";
  const code = String(rawCode || "").trim().toUpperCase();

  if (voucherType === "song_590_free") {
    return [
      greetingHead,
      `這組是我幫你準備的單次測試鑰匙：${code}`,
      "點開下方網址填寫你們的故事，試聽完成後在結帳區貼上這組鑰匙，就能直接免刷卡領取完整版歌曲與禮物頁：",
      `https://www.cccnan.art/work/song/?vip=${encodeURIComponent(code)}`,
      "（這組鑰匙限用一次，有任何問題直接回 LINE 找我就好）",
    ].join("\n");
  }
  if (voucherType === "lyrics_3x") {
    return [
      greetingHead,
      `這組是歌詞加改 3 次的單次測試鑰匙：${code}`,
      "在「確認歌詞」頁面貼上這組鑰匙，就能再多 3 次改字或重寫歌詞的額度。",
      "（限用一次，有需要調整的地方隨時跟我說）",
    ].join("\n");
  }
  if (voucherType === "geo_trial_14d") {
    return [
      greetingHead,
      `這組是阿男 GEO 發文小幫手 14 天體驗鑰匙：${code}`,
      "加官方 LINE @954pwtpz 並直接把這組鑰匙貼進對話框，系統就會自動幫你開通 14 天體驗：",
      "https://line.me/R/ti/p/@954pwtpz",
      "（這組鑰匙限用一次，開通後有操作問題直接問我）",
    ].join("\n");
  }
  if (voucherType === "namecard_pro_30d") {
    return [
      greetingHead,
      `這組是我送你的「名片專業版 30 天」體驗券：${code}`,
      "點開下方網址，用信箱收驗證碼登入後按「兌換」，就會記在你的帳號：",
      buildVoucherEntryUrl(code),
      "（這張券限用一次。名片那邊開放套用後會自動生效，有問題直接回 LINE 找我就好）",
    ].join("\n");
  }
  if (voucherType === "grant_paid_points") {
    return [
      greetingHead,
      `這組是我送你的 ${pointsAmount} 點靈感點（創作點）鑰匙：${code}`,
      "把這組鑰匙直接貼進阿男音樂 LINE（@250ruauk）或阿男 GEO LINE（@954pwtpz）對話框，點數就會直接入帳到你的共通帳戶。",
      "（限用一次，音樂與 GEO 兩邊都能使用）",
    ].join("\n");
  }
  return [
    greetingHead,
    `這組是我送你的 ${pointsAmount} 點靈感點（任務回饋點）鑰匙：${code}`,
    "把這組鑰匙直接貼進阿男音樂 LINE（@250ruauk）或阿男 GEO LINE（@954pwtpz）對話框，點數入帳後可兌換改歌詞、延長保存、每單折抵或對手網站比對。",
    "（限用一次，音樂與 GEO 兩邊都能使用）",
  ].join("\n");
}

export class GeoPointsHubClient {
  constructor({
    serviceBinding = null,
    baseUrl = "",
    sharedSecret = "",
    caller = GEO_POINTS_CALLER,
    fetcher = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    clock = () => Math.floor(Date.now() / 1000),
  } = {}) {
    this.serviceBinding = serviceBinding && typeof serviceBinding.fetch === "function" ? serviceBinding : null;
    this.baseUrl = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
    this.sharedSecret = typeof sharedSecret === "string" ? sharedSecret.trim() : "";
    this.caller = caller || GEO_POINTS_CALLER;
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
    this.clock = clock;
  }

  isConfigured() {
    return Boolean(this.sharedSecret && (this.serviceBinding || this.baseUrl));
  }

  async _sendRaw(method, pathWithQuery, bodyObj = undefined) {
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: 503,
        error: "POINTS_HUB_NOT_CONFIGURED",
        message: "尚未設定共通點數帳本連線（POINTS_HUB 或 POINTS_HUB_BASE_URL／POINTS_HUB_SHARED_SECRET）。",
      };
    }

    const upperMethod = String(method).toUpperCase();
    const hasBody = upperMethod !== "GET" && upperMethod !== "HEAD" && bodyObj !== undefined;
    const rawBody = hasBody ? JSON.stringify(bodyObj) : "";
    const targetOrigin = this.serviceBinding ? "https://points-hub.internal" : this.baseUrl;
    const url = new URL(pathWithQuery, `${targetOrigin}/`);

    const signedHeaders = await buildSignedPointsHeaders({
      caller: this.caller,
      timestamp: Math.floor(this.clock()),
      method: upperMethod,
      pathname: url.pathname,
      rawBody,
      secret: this.sharedSecret,
    });

    const headers = {
      ...signedHeaders,
      ...(hasBody ? { "content-type": "application/json; charset=utf-8" } : {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const req = new Request(url.toString(), {
        method: upperMethod,
        headers,
        body: hasBody ? rawBody : undefined,
        signal: controller.signal,
      });
      const resp = this.serviceBinding ? await this.serviceBinding.fetch(req) : await this.fetcher(req);
      return { ok: true, response: resp };
    } catch {
      return {
        ok: false,
        status: 502,
        error: "POINTS_HUB_UNREACHABLE",
        message: "共通點數帳本服務暫時無法連線，請稍後再試。",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async requestJson(method, pathWithQuery, bodyObj = undefined) {
    const sent = await this._sendRaw(method, pathWithQuery, bodyObj);
    if (!sent.ok) return sent;
    const resp = sent.response;
    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }
    if (!resp.ok || !data || data.ok !== true) {
      return {
        ...(data && typeof data === "object" ? data : {}),
        ok: false,
        status: resp.status || 502,
        error: typeof data?.error === "string" ? data.error : "POINTS_HUB_ERROR",
        message: typeof data?.message === "string" ? data.message : "共通點數帳本處理失敗。",
      };
    }
    return {
      ...data,
      ok: true,
      status: resp.status,
    };
  }

  async requestCsv(pathWithQuery) {
    const sent = await this._sendRaw("GET", pathWithQuery);
    if (!sent.ok) return sent;
    const resp = sent.response;
    const rawBuf = await resp.arrayBuffer();
    const rawText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(rawBuf);
    if (!resp.ok) {
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {}
      return {
        ok: false,
        status: resp.status || 502,
        error: parsed?.error || "POINTS_HUB_ERROR",
        message: parsed?.message || "無法匯出月度分潤 CSV。",
      };
    }
    const csv = rawText.startsWith("\uFEFF") ? rawText : `\uFEFF${rawText}`;
    return {
      ok: true,
      status: resp.status,
      csv,
      contentDisposition: resp.headers.get("content-disposition") || "",
    };
  }

  // ---- Public / Account / Redeem ----

  getAccountSummary({ accountId = "", email = "" } = {}) {
    const sp = new URLSearchParams();
    if (accountId) sp.set("account_id", accountId);
    if (email) sp.set("email", email);
    return this.requestJson("GET", `/v1/accounts/summary?${sp.toString()}`);
  }

  requestEmailOtp({ email, targetChannel = "geo_web", refCode = "", ipHash = "" }) {
    return this.requestJson("POST", "/v1/accounts/request-otp", {
      email,
      target_channel: targetChannel,
      ...(refCode ? { ref_code: refCode } : {}),
      ...(ipHash ? { ip_hash: ipHash } : {}),
    });
  }

  verifyEmailOtp({ email, otpCode, targetChannel = "geo_web" }) {
    return this.requestJson("POST", "/v1/accounts/verify-otp", {
      email,
      otp_code: otpCode,
      target_channel: targetChannel,
    });
  }

  bindTrustedEmail({ email, sourceOrderCode = "geo_web", refCode = "", ipHash = "" }) {
    return this.requestJson("POST", "/v1/accounts/bind-trusted-email", {
      email,
      source_order_code: sourceOrderCode,
      ...(refCode ? { ref_code: refCode } : {}),
      ...(ipHash ? { ip_hash: ipHash } : {}),
    });
  }

  bindReferral({ refereeAccountId, refCode, attributionChannel = "geo_web", signupIpHash = "" }) {
    return this.requestJson("POST", "/v1/referrals/bind", {
      referee_account_id: refereeAccountId,
      ref_code: refCode,
      attribution_channel: attributionChannel,
      ...(signupIpHash ? { signup_ip_hash: signupIpHash } : {}),
    });
  }

  redeemPoints({
    accountId,
    skuCode,
    pointsToUse,
    orderAmountTwd,
    externalRefType = "geo_web",
    externalRefId = "",
    idempotencyKey,
    note = "",
    meta,
  }) {
    return this.requestJson("POST", "/v1/points/redeem", {
      account_id: accountId,
      sku_code: skuCode,
      ...(pointsToUse !== undefined ? { points_to_use: pointsToUse } : {}),
      ...(orderAmountTwd !== undefined ? { order_amount_twd: orderAmountTwd } : {}),
      external_ref_type: externalRefType,
      external_ref_id: externalRefId,
      idempotency_key: idempotencyKey,
      ...(note ? { note } : {}),
      ...(meta ? { meta } : {}),
    });
  }

  refundRedeem({ originalLedgerId, reason, idempotencyKey }) {
    return this.requestJson("POST", "/v1/points/refund-redeem", {
      original_ledger_id: originalLedgerId,
      reason,
      idempotency_key: idempotencyKey,
    });
  }

  // ---- Wallet（wallet-v1：看餘額／明細、換體驗券；accountId 一律由伺服器端會話帶入） ----

  getWalletView({ accountId }) {
    const sp = new URLSearchParams();
    sp.set("account_id", String(accountId || ""));
    return this.requestJson("GET", `/v1/wallet/view?${sp.toString()}`);
  }

  // ps-06：明細與我換到的（可往前翻；accountId 一律由伺服器端會話帶入）
  getWalletLedger({ accountId, kind = "", before = "" }) {
    const sp = new URLSearchParams({ account_id: String(accountId || "") });
    if (kind) sp.set("kind", kind);
    if (before) sp.set("before", before);
    return this.requestJson("GET", `/v1/wallet/ledger?${sp.toString()}`);
  }

  getWalletMine({ accountId, before = "" }) {
    const sp = new URLSearchParams({ account_id: String(accountId || "") });
    if (before) sp.set("before", before);
    return this.requestJson("GET", `/v1/wallet/mine?${sp.toString()}`);
  }

  // geo-share-1：我介紹的朋友與回饋小計（點數中心現在只開給 cccnan_web，geo_web 會收到 403；
  // 收到 403 就當查不到，錢包不顯示那個數字）
  getMyReferrals({ accountId }) {
    const sp = new URLSearchParams({ account_id: String(accountId || "") });
    return this.requestJson("GET", `/v1/accounts/me/referrals?${sp.toString()}`);
  }

  redeemWalletVoucher({ accountId, skuCode, idempotencyKey }) {
    return this.requestJson("POST", "/v1/wallet/redeem-voucher", {
      account_id: accountId,
      sku_code: skuCode,
      idempotency_key: idempotencyKey,
    });
  }

  // voucher-hub-1：共用兌換體驗券入口（輸入站長發的券號；accountId 一律由伺服器端會話帶入）
  redeemVoucherEntry({ accountId, code }) {
    return this.requestJson("POST", "/v1/wallet/voucher-entry", {
      account_id: accountId,
      code,
    });
  }

  // ---- Admin ----

  getAdminOverview({ month = "" } = {}) {
    const sp = new URLSearchParams();
    if (month) sp.set("month", month);
    const q = sp.toString();
    return this.requestJson("GET", `/v1/admin/overview${q ? `?${q}` : ""}`);
  }

  listVouchers({ status = "", limit = 50 } = {}) {
    const sp = new URLSearchParams();
    if (status) sp.set("status", status);
    if (limit) sp.set("limit", String(limit));
    return this.requestJson("GET", `/v1/admin/vouchers?${sp.toString()}`);
  }

  issueVoucher({
    voucherType,
    pointsAmount = 0,
    recipientNote = "",
    issuedFromAdmin = "anangeo_admin",
    expiresDays = 30,
  }) {
    return this.requestJson("POST", "/v1/vouchers/issue", {
      voucher_type: voucherType,
      points_amount: pointsAmount,
      recipient_note: recipientNote,
      issued_from_admin: issuedFromAdmin,
      expires_days: expiresDays,
    });
  }

  revokeVoucher({ voucherId }) {
    return this.requestJson("POST", "/v1/admin/vouchers/revoke", {
      voucher_id: voucherId,
    });
  }

  listPassphrases({ limit = 30 } = {}) {
    return this.requestJson("GET", `/v1/admin/passphrases?limit=${encodeURIComponent(String(limit))}`);
  }

  createPassphrase({ keyword, pointsReward = 15, maxClaims = 200, validHours = 4, createdBy = "anangeo_admin" }) {
    return this.requestJson("POST", "/v1/admin/passphrases", {
      keyword,
      points_reward: pointsReward,
      max_claims: maxClaims,
      valid_hours: validHours,
      created_by: createdBy,
    });
  }

  closePassphrase({ passphraseId }) {
    return this.requestJson("POST", "/v1/admin/passphrases/close", {
      passphrase_id: passphraseId,
    });
  }

  listPartners({ limit = 100 } = {}) {
    return this.requestJson("GET", `/v1/admin/partners?limit=${encodeURIComponent(String(limit))}`);
  }

  upsertPartner({
    accountId = "",
    email = "",
    partnerStatus = "active",
    partnerDisplayName = "",
    partnerRateBps = DEFAULT_PARTNER_RATE_BPS,
    partnerContactNote = "",
    partnerLegacyShopCode = null,
  }) {
    const rate =
      partnerRateBps === undefined || partnerRateBps === null || partnerRateBps === ""
        ? DEFAULT_PARTNER_RATE_BPS
        : Number(partnerRateBps);
    return this.requestJson("POST", "/v1/admin/partners", {
      ...(accountId ? { account_id: accountId } : {}),
      ...(email ? { email } : {}),
      partner_status: partnerStatus,
      partner_display_name: partnerDisplayName,
      partner_rate_bps: rate,
      partner_contact_note: partnerContactNote,
      partner_legacy_shop_code: partnerLegacyShopCode || null,
    });
  }

  settleOfflineDeal({
    buyerEmail,
    orderSource,
    orderRef,
    grossCashTwd,
    directCostTwd = 0,
    refCodeOrShop = "",
    skipPartnerCommission = false,
    idempotencyKey,
    payerCard4Hash = "",
    payerEmailHash = "",
  }) {
    return this.requestJson("POST", "/v1/referrals/settle-order", {
      buyer_email: buyerEmail,
      order_source: orderSource,
      order_ref: orderRef,
      gross_cash_twd: grossCashTwd,
      direct_cost_twd: directCostTwd,
      ...(refCodeOrShop ? { ref_code_or_shop: refCodeOrShop } : {}),
      ...(skipPartnerCommission ? { skip_partner_commission: true } : {}),
      ...(payerCard4Hash ? { payer_card4_hash: payerCard4Hash } : {}),
      ...(payerEmailHash ? { payer_email_hash: payerEmailHash } : {}),
      idempotency_key: idempotencyKey,
    });
  }

  // ---- ref-bind-1：推薦帳號綁定 ----

  /** 退款扣回（後台標記已退款時呼叫；冪等） */
  clawbackOrder({ orderSource, orderRef, reason = "order_refunded", idempotencyKey }) {
    return this.requestJson("POST", "/v1/referrals/clawback-order", {
      order_source: orderSource,
      order_ref: orderRef,
      reason,
      idempotency_key: idempotencyKey,
    });
  }

  /** 記下「點了誰的推薦連結」；只是邀請，要本人確認才綁 */
  recordReferralInvite({ accountId, refCode, ipHash = "", deviceHash = "" }) {
    return this.requestJson("POST", "/v1/referrals/invite", {
      referee_account_id: accountId,
      ref_code: refCode,
      source_channel: "geo_web",
      ...(ipHash ? { ip_hash: ipHash } : {}),
      ...(deviceHash ? { device_hash: deviceHash } : {}),
    });
  }

  /** 現在該給這位使用者看哪個畫面（確認綁定／續綁／已綁定／先用 LINE 登入） */
  getReferralPrompt({ accountId }) {
    const sp = new URLSearchParams();
    sp.set("account_id", String(accountId || ""));
    return this.requestJson("GET", `/v1/referrals/prompt?${sp.toString()}`);
  }

  /** 使用者按了「確認綁定／確認續綁／先不要」。網頁端：已用信箱驗證碼登入，且帳戶要有 LINE 身分才會過。 */
  submitReferralConsent({ accountId, action, screenVersion, ipHash = "", deviceHash = "" }) {
    return this.requestJson("POST", "/v1/referrals/consent", {
      referee_account_id: accountId,
      action,
      screen_version: screenVersion,
      account_session_verified: true,
      ...(ipHash ? { ip_hash: ipHash } : {}),
      ...(deviceHash ? { device_hash: deviceHash } : {}),
    });
  }

  listReferralBindings({ partnerAccountId = "", flagged = true } = {}) {
    const sp = new URLSearchParams();
    if (partnerAccountId) sp.set("partner_account_id", partnerAccountId);
    if (flagged) sp.set("flagged", "1");
    const q = sp.toString();
    return this.requestJson("GET", `/v1/admin/referral-bindings${q ? `?${q}` : ""}`);
  }

  reviewReferralBinding({ refereeAccountId, decision }) {
    return this.requestJson("POST", "/v1/admin/referral-bindings/review", {
      referee_account_id: refereeAccountId,
      decision,
    });
  }

  listPayoutProfiles() {
    return this.requestJson("GET", "/v1/admin/payout-profiles");
  }

  upsertPayoutProfile({ partnerAccountId, legalName, bankHolderName, bankCode, bankAccount, phone, phoneVerified }) {
    return this.requestJson("POST", "/v1/admin/payout-profiles", {
      partner_account_id: partnerAccountId,
      legal_name: legalName,
      bank_holder_name: bankHolderName,
      bank_code: bankCode,
      bank_account: bankAccount,
      phone,
      phone_verified: Boolean(phoneVerified),
    });
  }

  listCommissions({ month = "", partnerAccountId = "", status = "" } = {}) {
    const sp = new URLSearchParams();
    if (month) sp.set("month", month);
    if (partnerAccountId) sp.set("partner_account_id", partnerAccountId);
    if (status) sp.set("status", status);
    const q = sp.toString();
    return this.requestJson("GET", `/v1/admin/commissions${q ? `?${q}` : ""}`);
  }

  markCommissionPaid({ commissionId, payoutNote = "" }) {
    return this.requestJson("POST", "/v1/admin/commissions/mark-paid", {
      commission_id: commissionId,
      payout_note: payoutNote,
    });
  }

  exportCommissionsCsv({ month = "", partnerAccountId = "" } = {}) {
    const sp = new URLSearchParams();
    if (month) sp.set("month", month);
    if (partnerAccountId) sp.set("partner_account_id", partnerAccountId);
    const q = sp.toString();
    return this.requestCsv(`/v1/admin/commissions-csv${q ? `?${q}` : ""}`);
  }

  listReviews({ status = "", limit = 50 } = {}) {
    const sp = new URLSearchParams();
    if (status) sp.set("status", status);
    if (limit) sp.set("limit", String(limit));
    const q = sp.toString();
    return this.requestJson("GET", `/v1/admin/reviews${q ? `?${q}` : ""}`);
  }

  approveReview({ reviewId, reviewerNote = "" }) {
    return this.requestJson("POST", "/v1/admin/reviews/approve", {
      review_id: reviewId,
      reviewer_note: reviewerNote,
    });
  }
}

export function createPointsHubClientFromEnv(env = {}, opts = {}) {
  const secret = typeof env?.POINTS_HUB_SHARED_SECRET === "string" ? env.POINTS_HUB_SHARED_SECRET.trim() : "";
  const serviceBinding = env?.POINTS_HUB && typeof env.POINTS_HUB.fetch === "function" ? env.POINTS_HUB : null;
  const baseUrl = typeof env?.POINTS_HUB_BASE_URL === "string" ? env.POINTS_HUB_BASE_URL.trim() : "";
  if (!secret || (!serviceBinding && !baseUrl)) {
    return null;
  }
  return new GeoPointsHubClient({
    serviceBinding,
    baseUrl,
    sharedSecret: secret,
    caller: (typeof env?.POINTS_HUB_CALLER === "string" && env.POINTS_HUB_CALLER.trim()) || GEO_POINTS_CALLER,
    fetcher: opts.fetcher || globalThis.fetch,
    timeoutMs: opts.timeoutMs || DEFAULT_TIMEOUT_MS,
    clock: opts.clock || (() => Math.floor(Date.now() / 1000)),
  });
}
