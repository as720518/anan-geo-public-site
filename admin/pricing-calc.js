/**
 * 阿男 GEO 雲端後台 — 方案折抵與單層合夥人試算引擎 ＋ App 內報告安全預覽控制器
 * 與事實母稿（anan-fact-source/entities/anan-geo.json）及線上付款伺服器（geo-pay.js）100% 對齊。
 * 零外部依賴、純前端與 Node 測試共用模組（絕不外洩內部成本與分潤至客戶報價文字）
 */

const LINE_ID = "@954pwtpz";

export const PLANS = Object.freeze([
  Object.freeze({
    id: "self_1p_month",
    payPlanId: "self-1p-month",
    name: "發文幫手自助版（官網＋Threads）",
    shortLabel: "NT$590／月 發文幫手自助版",
    price: 590,
    unitLabel: "／月",
    defaultDirectCost: 0,
    directCostHint: "自助月繳方案無額外實支（預設 NT$0）",
    summary: "在 LINE 講一句話自動寫好貼文，確認才發；發到官網與 Threads，每天最多 1 篇、不自動扣款，免費贈送老闆小秘書基本版。",
    isRecurring: true,
    supportsCredit3800: false,
  }),
  Object.freeze({
    id: "entry_audit",
    payPlanId: "entry-audit",
    name: "GEO 單次健檢（20 題診斷報告）",
    shortLabel: "NT$3,800 GEO 單次健檢",
    price: 3800,
    unitLabel: "／單次",
    defaultDirectCost: 0,
    directCostHint: "純健檢交付無額外網域實支（預設 NT$0）",
    summary: "20 題跨平台無痕實測＋優先修復清單，約 5 個工作天交付；30 天內升級小型官網改造可全額折抵 NT$3,800。",
    isRecurring: false,
    supportsCredit3800: false,
  }),
  Object.freeze({
    id: "semi_8x2",
    payPlanId: "semi-8x2",
    name: "半代操 4,800 方案（首次 3 個月）",
    shortLabel: "NT$4,800／月 半代操 4,800 方案（首付 NT$14,400）",
    price: 14400,
    monthlyPrice: 4800,
    months: 3,
    unitLabel: "／首次 3 個月",
    defaultDirectCost: 0,
    directCostHint: "半代操方案無額外網域實支（預設 NT$0；月費 NT$4,800 × 3 個月）",
    summary: "每月交服務頁、常見問答、Google 商家整理、站外真實提及、影片腳本、社群發文（只做 Threads 一個平台）與同題重測報告；首次一次付 3 個月 NT$14,400，第 4 個月起每月續費不自動扣款；免費贈送老闆小秘書基本版。",
    isRecurring: false,
    supportsCredit3800: false,
  }),
  Object.freeze({
    id: "semi_12x3",
    payPlanId: "semi-12x3",
    name: "半代操 6,800 方案（首次 3 個月）",
    shortLabel: "NT$6,800／月 半代操 6,800 方案（首付 NT$20,400）",
    price: 20400,
    monthlyPrice: 6800,
    months: 3,
    unitLabel: "／首次 3 個月",
    defaultDirectCost: 0,
    directCostHint: "半代操方案無額外網域實支（預設 NT$0；月費 NT$6,800 × 3 個月）",
    summary: "每月交服務頁、常見問答、Google 商家整理、站外真實提及、影片腳本、社群發文（只做 Threads 一個平台）與同題重測報告；首次一次付 3 個月 NT$20,400，第 4 個月起每月續費不自動扣款；免費贈送老闆小秘書基本版。",
    isRecurring: false,
    supportsCredit3800: false,
  }),
  Object.freeze({
    id: "full_geo",
    payPlanId: "full-geo",
    name: "全代操＋GEO（首次 3 個月）",
    shortLabel: "NT$16,800／月 全代操＋GEO（首付 NT$50,400）",
    price: 50400,
    monthlyPrice: 16800,
    months: 3,
    unitLabel: "／首次 3 個月",
    defaultDirectCost: 0,
    directCostHint: "全代操方案無額外網域實支（預設 NT$0；月費 NT$16,800 × 3 個月，開始前須先做 NT$3,800 健檢）",
    summary: "含 12 篇 × 3 平台、Google 商家貼文人工代發、每月 2 篇官網問答文與每月提及報告；首次一次付 3 個月 NT$50,400，免費贈送老闆小秘書基本版。",
    isRecurring: false,
    supportsCredit3800: false,
  }),
  Object.freeze({
    id: "entry_rebuild",
    payPlanId: null,
    name: "小型官網 GEO 地基一次改造",
    shortLabel: "NT$18,000 小型官網 GEO 改造",
    price: 18000,
    unitLabel: "／單次專案",
    defaultDirectCost: 0,
    directCostHint: "沿用現有官網網域與空間（預設實支 NT$0）",
    summary: "小型官網全套 GEO 地基改造：爬蟲分流規則、llms.txt 導覽索引、單一 @graph 結構化資料、純文字價目表與常見問答（不含代寫大量文章）。",
    isRecurring: false,
    supportsCredit3800: true,
  }),
  Object.freeze({
    id: "enterprise_audit",
    payPlanId: null,
    name: "企業深度健檢與資安保密專案",
    shortLabel: "NT$28,000 企業深度健檢",
    price: 28000,
    unitLabel: "／單次專案",
    defaultDirectCost: 0,
    directCostHint: "企業專案交付無額外網域實支（預設 NT$0）",
    summary: "50 題 × 多平台無痕實測、3 家對手 9 維度對照、企業 NDA 保密承諾書與視訊報告講解。",
    isRecurring: false,
    supportsCredit3800: false,
  }),
  Object.freeze({
    id: "enterprise_monthly",
    payPlanId: null,
    name: "企業月費陪跑監測",
    shortLabel: "NT$25,000／月起 企業陪跑監測",
    price: 25000,
    unitLabel: "／月起",
    defaultDirectCost: 0,
    directCostHint: "依題庫規模與平台數報價（預設實支 NT$0）",
    summary: "每月跨引擎無痕複測、結構與內容持續優化及 GA4 參照流量追蹤，依題庫與平台數報價。",
    isRecurring: true,
    supportsCredit3800: false,
  }),
]);

export const ADJUSTMENTS = Object.freeze([
  Object.freeze({
    id: "none",
    label: "無折抵（標準公開定價）",
    shortDesc: "依官網公開透明定價收費，不打折、不加收刷卡手續費",
  }),
  Object.freeze({
    id: "credit_3800",
    label: "30 天內健檢 NT$3,800 全額折抵",
    shortDesc: "先做 NT$3,800 單次健檢、30 天內升級 NT$18,000 小型官網改造可全額折抵（只需補 NT$14,200）",
  }),
]);

export const PARTNER_TIERS = Object.freeze([
  Object.freeze({
    id: "single_cash_10",
    label: "單層合夥人現金回饋（10%）",
    shortDesc: "只做單層，累積 3 位付費推薦並經阿男核准後適用，成交回饋 10% 現金",
    rate: 0.1,
    ratePct: 10,
    payoutType: "cash",
  }),
  Object.freeze({
    id: "single_points_15",
    label: "單層合夥人靈感點回饋（15%）",
    shortDesc: "只做單層，累積 3 位付費推薦並經阿男核准後適用，成交回饋 15% 靈感點",
    rate: 0.15,
    ratePct: 15,
    payoutType: "points",
  }),
]);

export function sanitizeText(val, maxLen = 60) {
  return String(val ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function formatNtd(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  return `NT$${n.toLocaleString("en-US")}`;
}

export function findPlan(planId) {
  return PLANS.find((p) => p.id === planId) || PLANS.find((p) => p.id === "entry_rebuild") || PLANS[0];
}

export function findAdjustment(adjustmentId) {
  return ADJUSTMENTS.find((a) => a.id === adjustmentId) || ADJUSTMENTS[0];
}

export function findPartnerTier(tierId) {
  return PARTNER_TIERS.find((t) => t.id === tierId) || PARTNER_TIERS[0];
}

/**
 * 精準計算：客戶實付金額、必要實支、單層合夥人回饋金額、阿男實拿淨利
 * 恆等式保證：directCost + partnerCommission + ananNetProfit === clientPayable
 */
export function calculateDealBreakdown({
  planId = "entry_rebuild",
  adjustmentId = "none",
  tierId = "single_cash_10",
  customDirectCost = undefined,
} = {}) {
  const plan = findPlan(planId);
  const adjustment = findAdjustment(adjustmentId);
  const tier = findPartnerTier(tierId);

  const basePrice = plan.price;
  let adjustmentAmount = 0;
  let adjustmentApplied = adjustment.id === "none";
  let adjustmentNote = "";

  if (adjustment.id === "credit_3800") {
    if (plan.supportsCredit3800) {
      adjustmentAmount = Math.min(basePrice, 3800);
      adjustmentApplied = true;
      adjustmentNote = "已套用 30 天內健檢 NT$3,800 全額折抵（折抵後補差額 NT$14,200）。";
    } else {
      adjustmentAmount = 0;
      adjustmentApplied = false;
      adjustmentNote = "「30 天內健檢全額折抵」僅適用於 NT$18,000 小型官網 GEO 地基一次改造，目前依標準定價試算。";
    }
  }

  const clientPayable = Math.max(0, basePrice - adjustmentAmount);

  let rawCost;
  if (customDirectCost === undefined || customDirectCost === null || customDirectCost === "") {
    rawCost = plan.defaultDirectCost;
  } else {
    const parsed = Number(customDirectCost);
    rawCost = Number.isFinite(parsed) ? parsed : plan.defaultDirectCost;
  }
  const directCost = Math.max(0, Math.min(clientPayable, Math.round(rawCost)));

  const distributableNet = Math.max(0, clientPayable - directCost);
  const partnerCommission = Math.round(distributableNet * tier.rate);
  const ananNetProfit = distributableNet - partnerCommission;

  return {
    plan,
    adjustment,
    tier,
    basePrice,
    adjustmentAmount,
    adjustmentApplied,
    adjustmentNote,
    clientPayable,
    directCost,
    distributableNet,
    partnerCommission,
    ananNetProfit,
    unitLabel: plan.unitLabel,
  };
}

/**
 * 產出給客戶的白話 LINE 報價文字（嚴格不含內部實支、合夥人分潤、阿男淨利與任何禁字）
 */
export function buildClientQuoteText({
  planId = "entry_rebuild",
  adjustmentId = "none",
  clientName = "",
  partnerName = "",
} = {}) {
  const result = calculateDealBreakdown({ planId, adjustmentId });
  const safeClient = sanitizeText(clientName, 40);
  const safePartner = sanitizeText(partnerName, 40);
  const greeting = safeClient ? `${safeClient} 老闆您好：` : "老闆您好：";

  const lines = [
    greeting,
    `整理您剛才詢問的【阿男 GEO｜${result.plan.name}】白話報價給您參考：`,
    "",
    `・方案內容：${result.plan.summary}`,
    `・標準定價：${formatNtd(result.basePrice)}${result.unitLabel}`,
  ];

  if (result.plan.monthlyPrice && result.plan.months) {
    lines.push(
      `・月費換算：${formatNtd(result.plan.monthlyPrice)}／月，首次一次付清 ${result.plan.months} 個月，第 ${result.plan.months + 1} 個月起每月續費不自動扣款。`
    );
  }

  if (result.adjustmentApplied && result.adjustmentAmount > 0) {
    lines.push(`・健檢折抵：${result.adjustment.label}（折抵 ${formatNtd(result.adjustmentAmount)}）`);
    lines.push(`・實際應付金額：${formatNtd(result.clientPayable)}${result.unitLabel}`);
  } else {
    lines.push(`・實際應付金額：${formatNtd(result.clientPayable)}${result.unitLabel}`);
  }

  if (result.plan.id === "entry_audit") {
    lines.push("・升級折抵說明：看過健檢實測報告後，30 天內決定升級 NT$18,000 小型官網改造可 100% 全額折抵 NT$3,800（只需補 NT$14,200）。");
  }
  lines.push("・透明承諾：不加收刷卡手續費、不自動扣款、不含付費廣告投放。");

  lines.push("");
  if (safePartner) {
    lines.push(`服務協助窗口：${safePartner}`);
  }
  lines.push(`若確認啟動或想先看範例，歡迎直接回覆或加官方 LINE ${LINE_ID} 預約安排！`);

  return lines.join("\n");
}

/**
 * App 內全螢幕安全預覽視窗狀態控制器（使用 sandbox="allow-scripts" iframe[srcdoc] 隔離載入）
 */
export function createReportPreviewController({
  modalEl,
  titleEl,
  iframeEl,
  closeBtnEl,
  onToggleBodyClass,
} = {}) {
  let activeBrief = null;
  let lastTriggerEl = null;

  function open({ title = "老闆互動簡報預覽", html = "", filename = "geo-boss-brief.html", triggerEl = null } = {}) {
    if (!modalEl || !iframeEl || !html) return false;
    lastTriggerEl = triggerEl || null;
    activeBrief = {
      title: sanitizeText(title, 60) || "老闆互動簡報預覽",
      html: String(html),
      filename: String(filename || "geo-boss-brief.html"),
    };

    if (titleEl) {
      titleEl.textContent = activeBrief.title;
    }
    iframeEl.setAttribute("sandbox", "allow-scripts");
    iframeEl.setAttribute("srcdoc", activeBrief.html);
    modalEl.hidden = false;

    if (typeof onToggleBodyClass === "function") {
      onToggleBodyClass("preview-open", true);
    }
    if (closeBtnEl && typeof closeBtnEl.focus === "function") {
      closeBtnEl.focus();
    }
    return true;
  }

  function close() {
    if (!modalEl || !iframeEl) return;
    modalEl.hidden = true;
    if ("srcdoc" in iframeEl) {
      iframeEl.srcdoc = "";
    }
    iframeEl.removeAttribute("srcdoc");
    activeBrief = null;
    if (typeof onToggleBodyClass === "function") {
      onToggleBodyClass("preview-open", false);
    }
    if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
      lastTriggerEl.focus();
    }
    lastTriggerEl = null;
  }

  function isOpen() {
    return Boolean(modalEl && !modalEl.hidden);
  }

  function getActiveBrief() {
    return activeBrief ? { ...activeBrief } : null;
  }

  return {
    open,
    close,
    isOpen,
    getActiveBrief,
  };
}

if (typeof globalThis !== "undefined") {
  globalThis.AnanPricingCalc = {
    PLANS,
    ADJUSTMENTS,
    PARTNER_TIERS,
    sanitizeText,
    formatNtd,
    findPlan,
    findAdjustment,
    findPartnerTier,
    calculateDealBreakdown,
    buildClientQuoteText,
    createReportPreviewController,
  };
}
