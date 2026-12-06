(() => {
  "use strict";

  const MAX_COMPARE_COUNT = 4;

  const state = {
    role: null,
    partnerName: "",
    partnerRefCode: "",
    partnerEnabled: false,
    loginMode: "admin",
    partnerRateLimit: null,
    overview: null,
    overviewSummary: null,
    vipClientName: "",
    activeTab: "overview",
    activeWorkTab: "audit-tools",
    latestAudit: null,
    finderResults: [],
    finderSelectedUrls: new Set(),
    finderCompareEntries: [],
    finderSearching: false,
    finderComparing: false,
    calc: {
      planId: "entry_rebuild",
      adjustmentId: "none",
      tierId: "single_cash_10",
      customDirectCost: null,
      clientName: "",
    },
    posts: [],
    postsLoaded: false,
    postsLoading: false,
    postsSubmitting: false,
    postsConfirmDeleteId: null,
    postsDeletingId: null,
    pointsLoaded: false,
    pointsLoading: false,
    pointsData: null,
    pointsMonth: "",
    latestIssuedVoucher: null,
  };

  const els = {
    loginView: document.getElementById("login-view"),
    appView: document.getElementById("app-view"),
    loginDesc: document.getElementById("login-desc"),
    loginModeTabs: document.getElementById("login-mode-tabs"),
    loginPartnerHint: document.getElementById("login-partner-hint"),
    loginPartnerNameField: document.getElementById("login-partner-name-field"),
    loginPartnerName: document.getElementById("login-partner-name"),
    loginPasswordLabel: document.getElementById("login-password-label"),
    loginForm: document.getElementById("login-form"),
    loginPassword: document.getElementById("login-password"),
    togglePwBtn: document.getElementById("toggle-pw-btn"),
    loginSubmit: document.getElementById("login-submit"),
    loginError: document.getElementById("login-error"),
    loginConfigBanner: document.getElementById("login-config-banner"),
    topbarName: document.getElementById("topbar-name"),
    dbStatusPill: document.getElementById("db-status-pill"),
    dbNoticeBanner: document.getElementById("db-notice-banner"),
    kpiGrid: document.getElementById("kpi-grid"),
    bottomNav: document.getElementById("bottom-nav"),
    partnerWorkspaceBanner: document.getElementById("partner-workspace-banner"),
    partnerQuotaPill: document.getElementById("partner-quota-pill"),
    partnerSignatureInput: document.getElementById("partner-signature-input"),
    auditFormTitle: document.getElementById("audit-form-title"),
    auditFormBadge: document.getElementById("audit-form-badge"),
    refreshBtn: document.getElementById("refresh-btn"),
    logoutBtn: document.getElementById("logout-btn"),
    kpiLeads: document.getElementById("kpi-leads"),
    kpiLeadsSub: document.getElementById("kpi-leads-sub"),
    kpiAudits: document.getElementById("kpi-audits"),
    kpiAuditsSub: document.getElementById("kpi-audits-sub"),
    kpiBaseline: document.getElementById("kpi-baseline"),
    kpiBaselineSub: document.getElementById("kpi-baseline-sub"),
    baselineWindow: document.getElementById("baseline-window"),
    baselineSummary: document.getElementById("baseline-summary"),
    baselineEngines: document.getElementById("baseline-engines"),
    cloudSummaryCard: document.getElementById("cloud-summary-card"),
    summaryStatusBadge: document.getElementById("summary-status-badge"),
    summaryHeadline: document.getElementById("summary-headline"),
    summaryLeadsVal: document.getElementById("summary-leads-val"),
    summaryLeadsSub: document.getElementById("summary-leads-sub"),
    summaryAuditsVal: document.getElementById("summary-audits-val"),
    summaryAuditsSub: document.getElementById("summary-audits-sub"),
    summarySamplesVal: document.getElementById("summary-samples-val"),
    summarySamplesSub: document.getElementById("summary-samples-sub"),
    summaryLightsVal: document.getElementById("summary-lights-val"),
    summaryLightsSub: document.getElementById("summary-lights-sub"),
    summaryUpdatedMeta: document.getElementById("summary-updated-meta"),
    vipDeliveryCard: document.getElementById("vip-delivery-card"),
    vipClientName: document.getElementById("vip-client-name"),
    vipPreviewBtn: document.getElementById("vip-preview-btn"),
    vipCopyLinkBtn: document.getElementById("vip-copy-link-btn"),
    vipGreetingPreview: document.getElementById("vip-greeting-preview"),
    vipCopyFeedback: document.getElementById("vip-copy-feedback"),
    overviewLeadsList: document.getElementById("overview-leads-list"),
    overviewAuditsList: document.getElementById("overview-audits-list"),
    leadsCountBadge: document.getElementById("leads-count-badge"),
    leadsSearch: document.getElementById("leads-search"),
    leadsList: document.getElementById("leads-list"),
    finderForm: document.getElementById("finder-form"),
    finderQuery: document.getElementById("finder-query"),
    finderSubmit: document.getElementById("finder-submit"),
    finderEngineBadge: document.getElementById("finder-engine-badge"),
    finderNotice: document.getElementById("finder-notice"),
    finderError: document.getElementById("finder-error"),
    finderResultsWrap: document.getElementById("finder-results-wrap"),
    finderCountText: document.getElementById("finder-count-text"),
    finderSelectClear: document.getElementById("finder-select-clear"),
    finderCompareBtn: document.getElementById("finder-compare-btn"),
    finderCandidatesList: document.getElementById("finder-candidates-list"),
    finderCompareWrap: document.getElementById("finder-compare-wrap"),
    finderCompareStatus: document.getElementById("finder-compare-status"),
    finderCompareResults: document.getElementById("finder-compare-results"),
    finderCompareActions: document.getElementById("finder-compare-actions"),
    previewFinderPkReport: document.getElementById("preview-finder-pk-report"),
    downloadFinderPkReport: document.getElementById("download-finder-pk-report"),
    auditForm: document.getElementById("audit-form"),
    auditClientName: document.getElementById("audit-client-name"),
    auditTargetUrl: document.getElementById("audit-target-url"),
    presetCompetitors: document.getElementById("preset-competitors"),
    auditCompetitorsText: document.getElementById("audit-competitors-text"),
    auditNotes: document.getElementById("audit-notes"),
    auditError: document.getElementById("audit-error"),
    auditSubmit: document.getElementById("audit-submit"),
    auditResultBox: document.getElementById("audit-result-box"),
    auditResultTitle: document.getElementById("audit-result-title"),
    auditResultBadge: document.getElementById("audit-result-badge"),
    auditStorageMsg: document.getElementById("audit-storage-msg"),
    auditChecksDetail: document.getElementById("audit-checks-detail"),
    auditPkTable: document.getElementById("audit-pk-table"),
    previewLatestReport: document.getElementById("preview-latest-report"),
    downloadLatestReport: document.getElementById("download-latest-report"),
    copyLatestSummary: document.getElementById("copy-latest-summary"),
    workspaceSubtabs: document.getElementById("workspace-subtabs"),
    auditToolsPanel: document.getElementById("audit-tools-panel"),
    pricingCalcPanel: document.getElementById("pricing-calc-panel"),
    calcPlanList: document.getElementById("calc-plan-list"),
    calcAdjustmentList: document.getElementById("calc-adjustment-list"),
    calcAdjustmentNote: document.getElementById("calc-adjustment-note"),
    calcTierList: document.getElementById("calc-tier-list"),
    calcDirectCost: document.getElementById("calc-direct-cost"),
    calcCostReset: document.getElementById("calc-cost-reset"),
    calcCostHint: document.getElementById("calc-cost-hint"),
    calcOutClient: document.getElementById("calc-out-client"),
    calcOutClientSub: document.getElementById("calc-out-client-sub"),
    calcOutPartner: document.getElementById("calc-out-partner"),
    calcOutPartnerSub: document.getElementById("calc-out-partner-sub"),
    calcOutAnan: document.getElementById("calc-out-anan"),
    calcOutAnanSub: document.getElementById("calc-out-anan-sub"),
    calcBreakdownBar: document.getElementById("calc-breakdown-bar"),
    calcClientName: document.getElementById("calc-client-name"),
    calcQuotePreview: document.getElementById("calc-quote-preview"),
    calcCopyQuote: document.getElementById("calc-copy-quote"),
    reportPreviewModal: document.getElementById("report-preview-modal"),
    reportPreviewTitle: document.getElementById("report-preview-title"),
    reportPreviewIframe: document.getElementById("report-preview-iframe"),
    reportPreviewDownload: document.getElementById("report-preview-download"),
    reportPreviewClose: document.getElementById("report-preview-close"),
    reportsCountBadge: document.getElementById("reports-count-badge"),
    reportsList: document.getElementById("reports-list"),
    configChecklist: document.getElementById("config-checklist"),
    postCreateForm: document.getElementById("post-create-form"),
    postTitle: document.getElementById("post-title"),
    postSummary: document.getElementById("post-summary"),
    postPrice: document.getElementById("post-price"),
    postImageUrl: document.getElementById("post-image-url"),
    postPublishThreads: document.getElementById("post-publish-threads"),
    postFormError: document.getElementById("post-form-error"),
    postFormStatus: document.getElementById("post-form-status"),
    postSubmitBtn: document.getElementById("post-submit-btn"),
    postLivePreview: document.getElementById("post-live-preview"),
    postsCountBadge: document.getElementById("posts-count-badge"),
    postsRefreshBtn: document.getElementById("posts-refresh-btn"),
    postsListNotice: document.getElementById("posts-list-notice"),
    postsList: document.getElementById("posts-list"),
    toast: document.getElementById("toast"),
  };

  let toastTimer = null;

  function showToast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2600);
  }

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTime(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr).slice(0, 16);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function scoreClass(light, score) {
    if (light === "green" || (light == null && Number(score) >= 80)) return "score-green";
    if (light === "yellow" || (light == null && Number(score) >= 50)) return "score-yellow";
    return "score-red";
  }

  function lightColor(light) {
    if (light === "green") return "#34b399";
    if (light === "yellow") return "#d9a74a";
    return "#e26d5a";
  }

  function hostOnly(urlStr) {
    try {
      return new URL(urlStr).hostname;
    } catch {
      return String(urlStr || "");
    }
  }

  async function apiFetch(url, options = {}) {
    const resp = await fetch(url, {
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
    });
    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = { ok: false, error: `伺服器回傳非預期格式（HTTP ${resp.status}）` };
    }
    return { status: resp.status, ok: resp.ok, data };
  }

  function getEffectivePartnerName() {
    if (state.role !== "partner") return "";
    const typed = (els.partnerSignatureInput?.value || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return typed || state.partnerName || "特約合夥人";
  }

  function renderPartnerQuota(rateLimit) {
    if (rateLimit && typeof rateLimit === "object") {
      state.partnerRateLimit = rateLimit;
    }
    const rl = state.partnerRateLimit;
    if (!els.partnerQuotaPill) return;
    if (!rl) {
      els.partnerQuotaPill.textContent = "每小時上限 30 次";
      return;
    }
    els.partnerQuotaPill.textContent = `搜尋剩餘 ${rl.hourly_remaining}/${rl.hourly_limit}（時）・${rl.daily_remaining}/${rl.daily_limit}（日）`;
  }

  function setLoginMode(mode) {
    const next = mode === "partner" ? "partner" : "admin";
    state.loginMode = next;
    const isPartner = next === "partner";
    if (els.loginModeTabs) {
      els.loginModeTabs.querySelectorAll("[data-login-mode]").forEach((btn) => {
        const active = btn.getAttribute("data-login-mode") === next;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
    }
    if (els.loginPartnerNameField) els.loginPartnerNameField.hidden = !isPartner;
    if (els.loginPartnerHint) els.loginPartnerHint.hidden = !isPartner;
    if (els.loginPasswordLabel) {
      els.loginPasswordLabel.textContent = isPartner ? "合夥人專用口令" : "管理密碼";
    }
    if (els.loginPassword) {
      els.loginPassword.placeholder = isPartner ? "請輸入合夥人專用口令" : "請輸入管理密碼";
    }
    if (els.loginSubmit && !els.loginSubmit.disabled) {
      els.loginSubmit.textContent = isPartner ? "進入合夥人工作台" : "進入雲端後台";
    }
    if (els.loginError) els.loginError.hidden = true;
  }

  function clearAdminOnlyDom() {
    state.overviewSummary = null;
    if (els.overviewLeadsList) els.overviewLeadsList.innerHTML = "";
    if (els.overviewAuditsList) els.overviewAuditsList.innerHTML = "";
    if (els.leadsList) els.leadsList.innerHTML = "";
    if (els.reportsList) els.reportsList.innerHTML = "";
    if (els.configChecklist) els.configChecklist.innerHTML = "";
    if (els.postsList) els.postsList.innerHTML = "";
    if (els.postsListNotice) els.postsListNotice.hidden = true;
    state.posts = [];
    state.postsLoaded = false;
    state.postsConfirmDeleteId = null;
    state.postsDeletingId = null;
    state.pointsLoaded = false;
    state.pointsData = null;
    state.latestIssuedVoucher = null;
    const ptsListIds = [
      "pts-vouchers-list",
      "pts-passphrases-list",
      "pts-partners-list",
      "pts-commissions-list",
      "pts-reviews-list",
    ];
    for (const id of ptsListIds) {
      const n = document.getElementById(id);
      if (n) n.innerHTML = "";
    }
  }

  function applyRoleView(role, partnerName = "", rateLimit = null, partnerRefCode = "") {
    const isPartner = role === "partner";
    state.role = isPartner ? "partner" : "admin";
    state.partnerName = isPartner ? String(partnerName || "").trim().slice(0, 40) : "";
    state.partnerRefCode = isPartner ? String(partnerRefCode || "").trim() : "";
    document.body.classList.toggle("role-partner", isPartner);

    if (isPartner) {
      state.overview = null;
      clearAdminOnlyDom();
      if (els.kpiGrid) els.kpiGrid.hidden = true;
      if (els.dbNoticeBanner) els.dbNoticeBanner.hidden = true;
      if (els.bottomNav) els.bottomNav.hidden = true;
      if (els.partnerWorkspaceBanner) els.partnerWorkspaceBanner.hidden = false;
      if (els.topbarName) els.topbarName.textContent = "合夥人工作台";
      if (els.dbStatusPill) {
        els.dbStatusPill.textContent = state.partnerName ? `合夥人・${state.partnerName}` : "合夥人免費入口";
        els.dbStatusPill.className = "status-pill status-ok";
      }
      if (els.partnerSignatureInput) {
        els.partnerSignatureInput.value = state.partnerName;
      }
      renderPartnerQuota(rateLimit);
      if (els.auditFormTitle) els.auditFormTitle.textContent = "10 秒即時健檢與對手 PK";
      if (els.auditFormBadge) els.auditFormBadge.textContent = "合夥人免費直跑";
      if (els.auditSubmit && !els.auditSubmit.disabled) {
        els.auditSubmit.textContent = "開始 10 秒健檢並產出簡報";
      }
      switchTab("audit");
    } else {
      if (els.kpiGrid) els.kpiGrid.hidden = false;
      if (els.bottomNav) els.bottomNav.hidden = false;
      if (els.partnerWorkspaceBanner) els.partnerWorkspaceBanner.hidden = true;
      if (els.topbarName) els.topbarName.textContent = "阿男 GEO 雲端後台";
      if (els.auditFormTitle) els.auditFormTitle.textContent = "手機即時健檢與對手 PK";
      if (els.auditFormBadge) els.auditFormBadge.textContent = "雲端直跑";
      if (els.auditSubmit && !els.auditSubmit.disabled) {
        els.auditSubmit.textContent = "開始雲端健檢並產出簡報";
      }
    }

    renderShareLinks();
  }

  function switchTab(tabName) {
    const safeTab = state.role === "partner" ? "audit" : tabName;
    state.activeTab = safeTab;
    document.querySelectorAll("[data-tab-panel]").forEach((panel) => {
      panel.hidden = panel.getAttribute("data-tab-panel") !== safeTab;
    });
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      const active = btn.getAttribute("data-tab") === safeTab;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    if (safeTab === "posts" && state.role === "admin") {
      renderPostLivePreview();
      if (!state.postsLoaded && !state.postsLoading) {
        loadAdminPosts({ silent: true });
      }
    }
    if (safeTab === "points" && state.role === "admin") {
      if (!state.pointsLoaded && !state.pointsLoading) {
        loadAdminPointsOverview({ silent: true });
      }
      if (!payState.loaded) {
        loadAdminPayOrders({ silent: true });
      }
    }
  }

  function showLoginView(passwordConfigured = true, partnerEnabled = state.partnerEnabled) {
    state.partnerEnabled = Boolean(partnerEnabled);
    document.body.classList.remove("role-partner");
    els.appView.hidden = true;
    els.loginView.hidden = false;
    if (els.loginModeTabs) {
      els.loginModeTabs.hidden = !state.partnerEnabled;
    }
    if (!state.partnerEnabled) {
      setLoginMode("admin");
    } else {
      setLoginMode(state.loginMode);
    }
    if (!passwordConfigured && !state.partnerEnabled) {
      els.loginConfigBanner.textContent =
        "提示：雲端環境尚未設定 GEO_ADMIN_PASSWORD。請先至 Cloudflare Workers 後台 → Settings → Variables and Secrets 新增此 Secret 變數。";
      els.loginConfigBanner.hidden = false;
    } else {
      els.loginConfigBanner.hidden = true;
    }
  }

  function showAppView() {
    els.loginView.hidden = true;
    els.appView.hidden = false;
    // 第一次登入後自動跳出教學；等角色與分頁都套用完成再開。
    window.setTimeout(() => {
      geoAdminTourMaybeAutoStart();
    }, 250);
  }

  function renderLeadCard(lead, compact = false) {
    const myScore = lead.score != null ? `${lead.score} 分` : "未記分";
    const pkText =
      lead.competitor_url && lead.competitor_score != null
        ? `PK 對手 ${hostOnly(lead.competitor_url)}（${lead.competitor_score} 分）`
        : lead.competitor_url
          ? `對手：${hostOnly(lead.competitor_url)}`
          : "單站初檢";
    const actionsHtml = compact
      ? ""
      : `<div class="record-actions">
          <button type="button" class="ghost-mini" data-copy-email="${escapeHtml(lead.email)}">複製 Email</button>
          <button type="button" class="ghost-mini" data-audit-url="${escapeHtml(lead.target_url)}" data-audit-comp="${escapeHtml(lead.competitor_url || "")}">帶去健檢/PK</button>
        </div>`;

    return `
      <article class="record-item">
        <div class="record-top">
          <div class="record-primary">${escapeHtml(lead.email)}</div>
          <span class="score-pill ${scoreClass(lead.grade_light, lead.score)}">${escapeHtml(myScore)}</span>
        </div>
        <div class="record-url">${escapeHtml(lead.target_url)}</div>
        <div class="record-meta">
          <span>${escapeHtml(pkText)}</span>
          <span class="mono">${escapeHtml(formatTime(lead.created_at))}</span>
        </div>
        ${actionsHtml}
      </article>`;
  }

  function renderAuditCard(audit, includeDownload = false) {
    const compSummary =
      audit.competitors_count > 0
        ? `對比 ${audit.competitors_count} 個對手`
        : "單站健檢";
    const actionsHtml = includeDownload
      ? `<div class="record-actions">
          <a class="ghost-mini" href="/api/admin/audit-report?id=${encodeURIComponent(audit.id)}" target="_blank" rel="noopener">預覽簡報</a>
          <a class="ghost-mini" href="/api/admin/audit-report?id=${encodeURIComponent(audit.id)}&download=1">下載 HTML</a>
        </div>`
      : "";

    return `
      <article class="record-item">
        <div class="record-top">
          <div class="record-primary">${escapeHtml(audit.client_name || hostOnly(audit.target_url))}</div>
          <span class="score-pill ${scoreClass(audit.target_light, audit.target_score)}">${audit.target_score} / 100</span>
        </div>
        <div class="record-url">${escapeHtml(audit.target_url)}</div>
        <div class="record-meta">
          <span>${escapeHtml(compSummary)}</span>
          <span class="mono">${escapeHtml(formatTime(audit.created_at))}</span>
        </div>
        ${actionsHtml}
      </article>`;
  }

  function renderLeadsFiltered() {
    const leads = state.overview?.leads || [];
    const q = (els.leadsSearch.value || "").trim().toLowerCase();
    const filtered = q
      ? leads.filter(
          (item) =>
            String(item.email || "").toLowerCase().includes(q) ||
            String(item.target_url || "").toLowerCase().includes(q) ||
            String(item.competitor_url || "").toLowerCase().includes(q)
        )
      : leads;

    els.leadsCountBadge.textContent = `${filtered.length} 筆`;
    if (filtered.length === 0) {
      els.leadsList.innerHTML = `<div class="empty-state">${
        state.overview?.db_connected
          ? q
            ? "找不到符合條件的名單，請試試其他關鍵字。"
            : "目前尚未收到訪客 Email 解鎖名單，公開站收到新名單後會即時出現在這裡。"
          : "目前尚未綁定雲端 D1 資料庫，綁定後訪客於首頁解鎖報告的 Email 會自動同步匯入這裡。"
      }</div>`;
      return;
    }
    els.leadsList.innerHTML = filtered.map((l) => renderLeadCard(l, false)).join("");
  }

  function renderOverview(data) {
    state.overview = data;

    // 狀態燈號
    if (data.db_connected) {
      els.dbStatusPill.textContent = "D1 雲端已連線";
      els.dbStatusPill.className = "status-pill status-ok";
      els.dbNoticeBanner.hidden = true;
    } else {
      els.dbStatusPill.textContent = "未綁定 D1（降級模式）";
      els.dbStatusPill.className = "status-pill status-degraded";
      els.dbNoticeBanner.textContent =
        data.db_notice || "尚未綁定 Cloudflare D1，以下顯示 1,298 筆公開基準統計與即時健檢功能。";
      els.dbNoticeBanner.hidden = false;
    }

    // KPI 看板
    const kpi = data.kpi || {};
    const base = data.baseline || {};
    els.kpiLeads.textContent = String(kpi.leads_count ?? 0);
    els.kpiLeadsSub.textContent = data.db_connected ? "雲端 D1 即時統計" : "綁 D1 後自動累計";

    els.kpiAudits.textContent = String(kpi.audits_count ?? 0);
    els.kpiAuditsSub.textContent = data.db_connected ? "雲端儲存簡報數" : "即時健檢免綁可用";

    els.kpiBaseline.textContent = `${kpi.baseline_score_before ?? 41}→${kpi.baseline_score_after ?? 89}`;
    els.kpiBaselineSub.textContent = `${Number(kpi.baseline_samples ?? 1298).toLocaleString("en-US")} 筆實測基準`;

    // 基準卡片
    els.baselineWindow.textContent = `${base.test_days || 35} 實測日・${base.site_pages_current || 44} 頁`;
    els.baselineSummary.textContent = `品牌案例 ${base.brand_name || "阿男音樂"}（${base.domain || "www.cccnan.art"}）：自然露出 ${base.before_natural_mention || "0%"} → ${base.after_natural_mention || "50%"}；官方 LINE 命中 ${base.after_line_accuracy || "100%"}。`;

    const engines = Array.isArray(base.engines) ? base.engines : [];
    els.baselineEngines.innerHTML = engines
      .map(
        (eng) => `
        <div class="engine-tile">
          <div class="engine-name">${escapeHtml(eng.label)}</div>
          <div class="engine-metric">${escapeHtml(eng.after_metric)}</div>
          <div class="engine-badge">${escapeHtml(eng.badge)}</div>
        </div>`
      )
      .join("");

    // 總覽精簡列表
    const leads = Array.isArray(data.leads) ? data.leads : [];
    const audits = Array.isArray(data.audits) ? data.audits : [];

    els.overviewLeadsList.innerHTML =
      leads.length > 0
        ? leads.slice(0, 3).map((l) => renderLeadCard(l, true)).join("")
        : `<div class="empty-state">${data.db_connected ? "目前還沒有訪客名單。" : "綁定 D1 後會在此顯示最新 3 筆名單。"}</div>`;

    els.overviewAuditsList.innerHTML =
      audits.length > 0
        ? audits.slice(0, 3).map((a) => renderAuditCard(a, false)).join("")
        : `<div class="empty-state">尚未有雲端健檢紀錄，點下方「手機健檢/PK」馬上測一站。</div>`;

    // 名單頁
    renderLeadsFiltered();

    // 報告與設定頁
    els.reportsCountBadge.textContent = `${audits.length} 份`;
    els.reportsList.innerHTML =
      audits.length > 0
        ? audits.map((a) => renderAuditCard(a, true)).join("")
        : `<div class="empty-state">${
            data.db_connected
              ? "尚無歷史簡報，完成一次「手機健檢/PK」就會自動收錄於此。"
              : "未綁定 D1 時無法保存歷史簡報清單；請於「手機健檢/PK」完成檢測後直接下載單頁 HTML。"
          }</div>`;

    const cfg = data.config_status || {};
    const rows = [
      { label: "管理密碼（GEO_ADMIN_PASSWORD）", ok: Boolean(cfg.password_configured), okText: "已設定", noText: "未設定" },
      { label: "合夥人免費入口（PARTNER_ACCESS_CODE）", ok: Boolean(cfg.partner_configured), okText: "已啟用", noText: "未設定（選配）" },
      { label: "雲端資料庫（D1 綁定 DB）", ok: Boolean(cfg.db_bound), okText: "已連線", noText: "未綁定（降級模式）" },
      { label: "自動追單信件（RESEND_API_KEY）", ok: Boolean(cfg.resend_configured), okText: "已啟用", noText: "預覽解鎖模式" },
      { label: "關鍵字找對手（SERPER_API_KEY）", ok: Boolean(cfg.serper_configured), okText: "Google＋地圖加速", noText: "免 Key 備用搜尋" },
      { label: "官網貼文管理（RELAY_ADMIN_TOKEN）", ok: Boolean(cfg.relay_admin_configured), okText: "已設定", noText: "未設定（選配）" },
    ];
    els.configChecklist.innerHTML = rows
      .map(
        (r) => `
        <div class="check-row">
          <span>${escapeHtml(r.label)}</span>
          <span class="score-pill ${r.ok ? "score-green" : "score-yellow"}">${escapeHtml(r.ok ? r.okText : r.noText)}</span>
        </div>`
      )
      .join("");
  }

  function resolveVipShareUrl() {
    const apiUrl = state.overviewSummary?.vip_delivery?.url;
    if (typeof apiUrl === "string" && /^https:\/\/anangeo\.com\/guides\/store-owner-vip\/?$/i.test(apiUrl)) {
      return apiUrl;
    }
    return "https://anangeo.com/guides/store-owner-vip/";
  }

  function buildVipDeliveryGreeting(clientName = "") {
    const cleanName = String(clientName || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
    const greetingHead = cleanName ? `${cleanName} 您好：` : "老闆您好：";
    const vipUrl = resolveVipShareUrl();
    return [
      greetingHead,
      "感謝您的信任與合作！這邊附上為您準備的 VIP 結案專屬贈禮《實體店網路吸客 5 堂實戰微課》（全 5 堂互動閱讀版，支援手機三行好讀排版與 15 項 3 分鐘落地練習）：",
      vipUrl,
      "",
      "這頁為客戶專屬未公開連結，建議直接存成手機書籤隨時複習。操作上有任何問題，歡迎隨時加官方 LINE @954pwtpz（阿男GEO總公司）找我們討論！",
    ].join("\n");
  }

  function renderVipDeliveryPreview() {
    if (!els.vipGreetingPreview) return;
    els.vipGreetingPreview.textContent = buildVipDeliveryGreeting(state.vipClientName);
  }

  async function copyTextWithFallback(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // 降級改用暫時 textarea 複製
      }
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand("copy");
      ta.remove();
      return Boolean(copied);
    } catch {
      return false;
    }
  }

  // ==================== geo-share-1：分享我的網頁 ====================
  let shareLinksModCache = null;
  let shareLinksBound = false;

  function shareLinkHosts() {
    return [document.getElementById("share-links-list"), document.getElementById("share-links-list-partner")].filter(
      Boolean
    );
  }

  async function loadShareLinksMod() {
    if (shareLinksModCache) return shareLinksModCache;
    shareLinksModCache = await import("/admin/share-links.js");
    return shareLinksModCache;
  }

  async function renderShareLinks() {
    const mod = await loadShareLinksMod();
    const pages = Array.isArray(mod.PUBLIC_SHARE_PAGES) ? mod.PUBLIC_SHARE_PAGES : [];
    const role = state.role === "partner" ? "partner" : "admin";
    const refCode = state.role === "partner" ? state.partnerRefCode : "";
    const hasNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

    const rows = pages
      .map((page) => {
        const url = mod.buildShareUrl(page.path, { role, refCode });
        const lineUrl = mod.buildLineShareUrl(url);
        const shareBtn = hasNativeShare
          ? `<button type="button" class="share-link-btn" data-share-action="share">分享</button>`
          : "";
        return `
          <article class="share-link-row" data-share-url="${escapeHtml(url)}" data-share-title="${escapeHtml(page.name)}">
            <div class="share-link-info">
              <strong class="share-link-name">${escapeHtml(page.name)}</strong>
              <span class="share-link-desc">${escapeHtml(page.desc)}</span>
            </div>
            <div class="share-link-actions">
              <button type="button" class="share-link-btn" data-share-action="copy">複製連結</button>
              <a class="share-link-btn share-link-btn-line" href="${escapeHtml(lineUrl)}" target="_blank" rel="noopener noreferrer">傳到 LINE</a>
              ${shareBtn}
            </div>
          </article>`;
      })
      .join("");

    for (const host of shareLinkHosts()) {
      host.innerHTML = rows;
    }
    bindShareLinkActions();
  }

  function selectShareUrlText(url) {
    const inputs = document.querySelectorAll(".share-link-manual-input");
    for (const input of inputs) {
      const card = input.closest(".share-links-card");
      if (!card || card.offsetParent === null) continue;
      const manual = input.closest(".share-link-manual");
      if (manual) manual.hidden = false;
      input.value = url;
      input.focus();
      input.select();
      break;
    }
    showToast("已為您選取連結文字，請手動複製");
  }

  async function copyShareUrl(url) {
    if (!url) return;
    // 1) 現代剪貼簿 API
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(url);
        showToast("已複製連結");
        return;
      } catch {
        // 往下退回
      }
    }
    // 2) 退回 execCommand 複製
    try {
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) {
        showToast("已複製連結");
        return;
      }
    } catch {
      // 往下退回
    }
    // 3) 最後退回「選取文字」供手動複製
    selectShareUrlText(url);
  }

  function bindShareLinkActions() {
    if (shareLinksBound) return;
    shareLinksBound = true;
    for (const host of shareLinkHosts()) {
      host.addEventListener("click", (evt) => {
        const btn = evt.target.closest("[data-share-action]");
        if (!btn) return;
        const row = btn.closest(".share-link-row");
        const action = btn.getAttribute("data-share-action");
        const url = row?.getAttribute("data-share-url") || "";
        if (action === "copy") {
          copyShareUrl(url);
        } else if (action === "share") {
          const title = row?.getAttribute("data-share-title") || "阿男 GEO 實戰工坊";
          if (typeof navigator.share === "function") {
            navigator.share({ title, url }).catch(() => {
              // 使用者取消分享，不提示
            });
          }
        }
      });
    }
  }

  function renderOverviewSummary(summaryData) {
    if (!summaryData || typeof summaryData !== "object") return;
    state.overviewSummary = summaryData;

    const base = summaryData.baseline || {};
    const stats = summaryData.stats || {};
    const dbConnected = Boolean(summaryData.db_connected);

    if (els.summaryStatusBadge) {
      els.summaryStatusBadge.textContent = dbConnected ? "D1 即時戰績" : "基準唯讀模式";
      els.summaryStatusBadge.className = dbConnected ? "tag-brass" : "tag-mono";
    }

    if (els.summaryHeadline) {
      els.summaryHeadline.textContent = `對齊 ${base.brand_name || "阿男音樂"}（${base.window || "公開實測基準"}）：自然露出 ${base.before_natural_mention || "0%"} → ${base.after_natural_mention || "50%"}。`;
    }

    if (els.summaryLeadsVal) {
      els.summaryLeadsVal.textContent = `${Number(stats.leads_total || 0)} 筆`;
    }
    if (els.summaryLeadsSub) {
      const avgText = stats.leads_avg_score != null ? `・均分 ${stats.leads_avg_score}` : "";
      els.summaryLeadsSub.textContent = dbConnected
        ? `近 7 天 +${Number(stats.leads_last_7d || 0)} 筆${avgText}`
        : "綁定 D1 後即時統計";
    }

    if (els.summaryAuditsVal) {
      els.summaryAuditsVal.textContent = `${Number(stats.audits_total || 0)} 次`;
    }
    if (els.summaryAuditsSub) {
      const green = Number(stats.audits_green_count || 0);
      const yellow = Number(stats.audits_yellow_count || 0);
      const red = Number(stats.audits_red_count || 0);
      els.summaryAuditsSub.textContent = dbConnected
        ? `近 7 天 +${Number(stats.audits_last_7d || 0)} 次・綠${green}/黃${yellow}/紅${red}`
        : "即時健檢免綁可用";
    }

    if (els.summarySamplesVal) {
      els.summarySamplesVal.textContent = `${Number(base.total_samples || 0).toLocaleString("en-US")} 筆`;
    }
    if (els.summarySamplesSub) {
      els.summarySamplesSub.textContent = `${Number(base.test_days || 0)} 實測日・官網 ${Number(base.site_pages_current || 0)} 頁・${Number(base.content_assets || 0)} 主題`;
    }

    if (els.summaryLightsVal) {
      els.summaryLightsVal.textContent = `${Number(base.audit_score_before || 0)}→${Number(base.audit_score_after || 0)} 分`;
    }
    if (els.summaryLightsSub) {
      els.summaryLightsSub.textContent = `入口核對：${base.after_line_accuracy || "100%"}`;
    }

    if (els.summaryUpdatedMeta) {
      const totalRecords = Number(stats.total_records || 0);
      const latestStamp = stats.latest_audit_at || stats.latest_lead_at;
      const latestText = latestStamp ? `｜最新活動 ${formatTime(latestStamp)}` : "";
      els.summaryUpdatedMeta.textContent = `雲端累計紀錄 ${totalRecords} 筆（名單＋健檢）｜來源 ${base.source || "case-cccnan.json"}｜同步時間 ${formatTime(summaryData.generated_at)}${latestText}`;
    }

    renderVipDeliveryPreview();
  }

  async function loadOverviewSummary() {
    if (state.role === "partner") return false;
    const res = await apiFetch("/api/admin/overview-summary", { method: "GET" });
    if (res.ok && res.data?.ok) {
      renderOverviewSummary(res.data);
      return true;
    }
    return false;
  }

  async function loadPartnerWorkspace() {
    const res = await apiFetch("/api/admin/me", { method: "GET" });
    if (res.status === 401) {
      showLoginView(res.data?.password_configured !== false, res.data?.partner_enabled ?? state.partnerEnabled);
      return false;
    }
    if (!res.ok || !res.data?.ok) {
      showToast(res.data?.error || "讀取合夥人工作台失敗");
      return false;
    }
    if (res.data.role === "admin") {
      return loadOverview();
    }
    showAppView();
    applyRoleView("partner", res.data.partner_name || "", res.data.rate_limit || null, res.data.ref_code || "");
    return true;
  }

  async function loadOverview() {
    if (state.role === "partner") {
      return loadPartnerWorkspace();
    }
    const [res, summaryRes] = await Promise.all([
      apiFetch("/api/admin/overview", { method: "GET" }),
      apiFetch("/api/admin/overview-summary", { method: "GET" }).catch(() => ({ ok: false, data: null })),
    ]);
    if (res.status === 401) {
      showLoginView(res.data?.password_configured !== false, res.data?.partner_enabled ?? state.partnerEnabled);
      return false;
    }
    if (res.status === 403) {
      return loadPartnerWorkspace();
    }
    if (!res.ok || !res.data?.ok) {
      showToast(res.data?.error || "讀取總覽資料失敗");
      return false;
    }
    applyRoleView("admin");
    showAppView();
    renderOverview(res.data);
    if (summaryRes.ok && summaryRes.data?.ok) {
      renderOverviewSummary(summaryRes.data);
    }
    return true;
  }

  function renderLatestAudit(data) {
    state.latestAudit = data;
    const t = data.target;
    els.auditResultTitle.textContent = `${data.client_name} 健檢結果`;
    els.auditResultBadge.textContent = `${t.score} / 100 分`;
    els.auditResultBadge.className = `score-pill ${scoreClass(t.grade_light, t.score)}`;
    els.auditStorageMsg.textContent = data.storage_notice || "";

    const checkDefs = [
      { key: "robots", title: "01｜AI 爬蟲放行（robots.txt）" },
      { key: "llms", title: "02｜AI 導覽索引（llms.txt）" },
      { key: "homepage", title: "03｜官網結構與標籤（HTML / JSON-LD）" },
    ];
    els.auditChecksDetail.innerHTML = checkDefs
      .map((def) => {
        const item = t.checks?.[def.key];
        if (!item) return "";
        const pct = Math.max(0, Math.min(100, Math.round((item.score / (item.max_score || 1)) * 100)));
        return `
          <div class="check-bar-card">
            <div class="record-top">
              <strong style="font-size:13.5px;">${escapeHtml(def.title)}</strong>
              <span class="score-pill ${scoreClass(item.light, item.score)}">${item.score}/${item.max_score}</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${lightColor(item.light)};"></div></div>
            <div class="record-url">${escapeHtml(item.summary || "")}</div>
          </div>`;
      })
      .join("");

    const comps = Array.isArray(data.competitors_summary) ? data.competitors_summary : [];
    if (comps.length > 0) {
      els.auditPkTable.innerHTML =
        `<div class="field-label">對手即時 PK 比較</div>` +
        comps
          .map((c) => {
            const diffText =
              c.diff > 0 ? `領先 +${c.diff} 分` : c.diff < 0 ? `落後 ${Math.abs(c.diff)} 分` : "平手";
            const cls = c.diff > 0 ? "score-green" : c.diff < 0 ? "score-red" : "score-yellow";
            return `
              <div class="check-row">
                <div style="min-width:0;">
                  <div class="record-primary" style="font-size:13.5px;">${escapeHtml(hostOnly(c.target_url))}</div>
                  <div class="record-meta">對手分數 ${c.score} / 100</div>
                </div>
                <span class="score-pill ${cls}">${escapeHtml(diffText)}</span>
              </div>`;
          })
          .join("");
    } else {
      els.auditPkTable.innerHTML = "";
    }

    els.auditResultBox.hidden = false;
  }

  function downloadHtmlFile(filename, htmlContent) {
    const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "geo-boss-brief.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function resolveBossReportBuilder() {
    if (window.AnanBossReport && typeof window.AnanBossReport.buildBossReportHtml === "function") {
      return window.AnanBossReport;
    }
    try {
      const mod = await import("/admin/boss-report.js");
      if (mod && typeof mod.buildBossReportHtml === "function") {
        window.AnanBossReport = mod;
        return mod;
      }
    } catch {
      // 降級回既有伺服器簡報 HTML
    }
    return null;
  }

  let pricingCalcModCache = null;
  let previewController = null;

  function getLoadedPricingCalc() {
    if (pricingCalcModCache) return pricingCalcModCache;
    if (window.AnanPricingCalc && typeof window.AnanPricingCalc.calculateDealBreakdown === "function") {
      pricingCalcModCache = window.AnanPricingCalc;
      return pricingCalcModCache;
    }
    return null;
  }

  async function resolvePricingCalc() {
    const loaded = getLoadedPricingCalc();
    if (loaded) return loaded;
    try {
      const mod = await import("/admin/pricing-calc.js");
      if (mod && typeof mod.calculateDealBreakdown === "function") {
        window.AnanPricingCalc = mod;
        pricingCalcModCache = mod;
        return pricingCalcModCache;
      }
    } catch {
      // 忽略載入失敗
    }
    return null;
  }

  async function ensurePreviewController() {
    if (previewController) return previewController;
    const calcMod = await resolvePricingCalc();
    if (calcMod && typeof calcMod.createReportPreviewController === "function") {
      previewController = calcMod.createReportPreviewController({
        modalEl: els.reportPreviewModal,
        titleEl: els.reportPreviewTitle,
        iframeEl: els.reportPreviewIframe,
        closeBtnEl: els.reportPreviewClose,
        onToggleBodyClass(cls, active) {
          document.body.classList.toggle(cls, Boolean(active));
        },
      });
      return previewController;
    }
    return null;
  }

  async function openReportPreview({ title, html, filename, triggerEl }) {
    if (!html) {
      showToast("目前沒有可預覽的簡報內容");
      return;
    }
    const ctrl = await ensurePreviewController();
    if (!ctrl) {
      showToast("預覽視窗元件尚未載入，請改點下載 HTML");
      return;
    }
    const ok = ctrl.open({ title, html, filename, triggerEl });
    if (!ok) {
      showToast("無法開啟 App 內預覽視窗");
    }
  }

  function closeReportPreview() {
    if (previewController) {
      previewController.close();
    } else if (els.reportPreviewModal) {
      els.reportPreviewModal.hidden = true;
      document.body.classList.remove("preview-open");
      if (els.reportPreviewIframe) {
        els.reportPreviewIframe.removeAttribute("srcdoc");
        els.reportPreviewIframe.srcdoc = "";
      }
    }
  }

  async function buildLatestAuditBriefPayload() {
    const audit = state.latestAudit;
    if (!audit?.target) return null;

    const builder = await resolveBossReportBuilder();
    if (builder) {
      const comps = Array.isArray(audit.competitors) ? audit.competitors.slice(0, MAX_COMPARE_COUNT) : [];
      const html = builder.buildBossReportHtml({
        clientName: audit.client_name,
        targetReport: audit.target,
        competitorReports: comps,
        notes: (els.auditNotes?.value || "").trim(),
        partnerName: getEffectivePartnerName(),
        generatedAt: audit.created_at || new Date().toISOString(),
      });
      const filename = builder.buildBossReportFilename({
        clientName: audit.client_name,
        targetUrl: audit.target.target_url,
        competitorCount: comps.length,
        generatedAt: audit.created_at || new Date().toISOString(),
      });
      return {
        title: `${audit.client_name || hostOnly(audit.target.target_url)}｜老闆互動簡報`,
        html,
        filename,
        competitorCount: comps.length,
      };
    }

    if (audit.report_html) {
      return {
        title: `${audit.client_name || hostOnly(audit.target.target_url)}｜單頁簡報`,
        html: audit.report_html,
        filename: audit.report_filename || "geo-boss-brief.html",
        competitorCount: Array.isArray(audit.competitors_summary) ? audit.competitors_summary.length : 0,
      };
    }
    return null;
  }

  async function buildFinderPkBriefPayload() {
    const completed = (state.finderCompareEntries || []).filter(
      (e) => e.status === "done" && e.report && typeof e.report === "object"
    );
    if (completed.length === 0) return { error: "目前沒有已完成的同業比對資料可供檢視" };

    const builder = await resolveBossReportBuilder();
    if (!builder) return { error: "簡報產生模組尚未載入，請重新整理後再試" };

    const nowIso = new Date().toISOString();
    const decorated = completed.map((entry) => ({
      ...entry.report,
      display_name: entry.title || entry.domain || hostOnly(entry.url),
    }));

    // 若下方已有完成主測站健檢，且與同業清單不重複，就以我方主測站 vs 最多 4 家同業產出 PK 簡報
    let clientName;
    let targetReport;
    let competitorReports;
    let notes = "";

    const latestTarget = state.latestAudit?.target;
    if (latestTarget && latestTarget.target_url) {
      const myHost = hostOnly(latestTarget.target_url).toLowerCase();
      clientName = state.latestAudit.client_name || hostOnly(latestTarget.target_url);
      targetReport = latestTarget;
      competitorReports = decorated
        .filter((item) => hostOnly(item.target_url).toLowerCase() !== myHost)
        .slice(0, MAX_COMPARE_COUNT);
      notes = (els.auditNotes?.value || "").trim();
    } else {
      const primary = decorated[0];
      clientName = primary.display_name || hostOnly(primary.target_url);
      targetReport = primary;
      competitorReports = decorated.slice(1, MAX_COMPARE_COUNT + 1);
      const q = (els.finderQuery?.value || "").trim();
      if (q) notes = `關鍵字「${q}」同業即時比對簡報`;
    }

    const html = builder.buildBossReportHtml({
      clientName,
      targetReport,
      competitorReports,
      notes,
      partnerName: getEffectivePartnerName(),
      generatedAt: nowIso,
    });
    const filename = builder.buildBossReportFilename({
      clientName,
      targetUrl: targetReport.target_url,
      competitorCount: competitorReports.length,
      generatedAt: nowIso,
    });
    return {
      title:
        competitorReports.length > 0
          ? `${clientName}｜同業 PK 簡報（${competitorReports.length} 家對手）`
          : `${clientName}｜老闆互動簡報`,
      html,
      filename,
      competitorCount: competitorReports.length,
    };
  }

  async function previewFinderPkReport(triggerEl) {
    const payload = await buildFinderPkBriefPayload();
    if (!payload || payload.error) {
      showToast(payload?.error || "目前沒有可預覽的同業比對簡報");
      return;
    }
    await openReportPreview({
      title: payload.title,
      html: payload.html,
      filename: payload.filename,
      triggerEl,
    });
  }

  async function downloadFinderPkReport() {
    const payload = await buildFinderPkBriefPayload();
    if (!payload || payload.error) {
      showToast(payload?.error || "目前沒有已完成的同業比對資料可供下載");
      return;
    }
    downloadHtmlFile(payload.filename, payload.html);
    showToast(
      payload.competitorCount > 0
        ? `已下載同業 PK 超炫老闆簡報（含 ${payload.competitorCount} 家對手）`
        : "已下載單站超炫老闆簡報（HTML）"
    );
  }

  // ==================== 工作區子分頁與方案分潤試算 ====================
  function switchWorkTab(workTab) {
    const next = workTab === "pricing-calc" ? "pricing-calc" : "audit-tools";
    state.activeWorkTab = next;
    if (els.workspaceSubtabs) {
      els.workspaceSubtabs.querySelectorAll("[data-work-tab]").forEach((btn) => {
        const active = btn.getAttribute("data-work-tab") === next;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
    }
    if (els.auditToolsPanel) els.auditToolsPanel.hidden = next !== "audit-tools";
    if (els.pricingCalcPanel) els.pricingCalcPanel.hidden = next !== "pricing-calc";
    if (next === "pricing-calc") {
      renderPricingCalculator();
    }
  }

  function renderPricingCalculator() {
    const loaded = getLoadedPricingCalc();
    if (!loaded) {
      resolvePricingCalc().then((mod) => {
        if (mod) renderPricingCalculatorWithMod(mod);
      });
      return;
    }
    renderPricingCalculatorWithMod(loaded);
  }

  function renderPricingCalculatorWithMod(calcMod) {
    if (!calcMod || !els.calcPlanList) return;

    const currentPlan = calcMod.findPlan(state.calc.planId);
    const breakdown = calcMod.calculateDealBreakdown({
      planId: state.calc.planId,
      adjustmentId: state.calc.adjustmentId,
      tierId: state.calc.tierId,
      customDirectCost: state.calc.customDirectCost === null ? undefined : state.calc.customDirectCost,
    });

    // 1. 方案按鈕列
    els.calcPlanList.innerHTML = calcMod.PLANS.map((plan) => {
      const selected = plan.id === breakdown.plan.id;
      return `
        <button
          type="button"
          class="calc-opt-btn${selected ? " is-selected" : ""}"
          data-calc-plan="${escapeHtml(plan.id)}"
          role="radio"
          aria-checked="${selected ? "true" : "false"}"
        >
          <div class="calc-opt-top">
            <span class="calc-opt-title">${escapeHtml(plan.name)}</span>
            <span class="calc-opt-price mono">${escapeHtml(calcMod.formatNtd(plan.price))}${escapeHtml(plan.unitLabel)}</span>
          </div>
          <span class="calc-opt-desc">${escapeHtml(plan.summary)}</span>
        </button>`;
    }).join("");

    // 2. 專案折抵／減免按鈕列
    els.calcAdjustmentList.innerHTML = calcMod.ADJUSTMENTS.map((adj) => {
      const selected = adj.id === breakdown.adjustment.id;
      return `
        <button
          type="button"
          class="calc-opt-btn${selected ? " is-selected" : ""}"
          data-calc-adjustment="${escapeHtml(adj.id)}"
          role="radio"
          aria-checked="${selected ? "true" : "false"}"
        >
          <div class="calc-opt-top">
            <span class="calc-opt-title">${escapeHtml(adj.label)}</span>
          </div>
          <span class="calc-opt-desc">${escapeHtml(adj.shortDesc)}</span>
        </button>`;
    }).join("");

    if (els.calcAdjustmentNote) {
      if (breakdown.adjustmentNote) {
        els.calcAdjustmentNote.textContent = breakdown.adjustmentNote;
        els.calcAdjustmentNote.className = breakdown.adjustmentApplied
          ? "notice-banner notice-info"
          : "notice-banner notice-warn";
        els.calcAdjustmentNote.hidden = false;
      } else {
        els.calcAdjustmentNote.hidden = true;
      }
    }

    // 3. 合夥人合作模式按鈕列
    els.calcTierList.innerHTML = calcMod.PARTNER_TIERS.map((tier) => {
      const selected = tier.id === breakdown.tier.id;
      return `
        <button
          type="button"
          class="calc-opt-btn${selected ? " is-selected" : ""}"
          data-calc-tier="${escapeHtml(tier.id)}"
          role="radio"
          aria-checked="${selected ? "true" : "false"}"
        >
          <div class="calc-opt-top">
            <span class="calc-opt-title">${escapeHtml(tier.label)}</span>
            <span class="calc-opt-price mono">${tier.ratePct}%</span>
          </div>
          <span class="calc-opt-desc">${escapeHtml(tier.shortDesc)}</span>
        </button>`;
    }).join("");

    // 4. 必要實支輸入框與說明
    if (els.calcDirectCost && document.activeElement !== els.calcDirectCost) {
      els.calcDirectCost.value = String(breakdown.directCost);
    }
    if (els.calcCostHint) {
      els.calcCostHint.textContent = currentPlan.directCostHint;
    }

    // 5. 即時試算輸出卡片
    const unit = breakdown.unitLabel === "／月" ? "／月" : "";
    if (els.calcOutClient) {
      els.calcOutClient.textContent = `${calcMod.formatNtd(breakdown.clientPayable)}${unit}`;
    }
    if (els.calcOutClientSub) {
      els.calcOutClientSub.textContent =
        breakdown.adjustmentAmount > 0
          ? `原價 ${calcMod.formatNtd(breakdown.basePrice)} − 減免 ${calcMod.formatNtd(breakdown.adjustmentAmount)}`
          : `標準原價 ${calcMod.formatNtd(breakdown.basePrice)}`;
    }
    if (els.calcOutPartner) {
      els.calcOutPartner.textContent = `${calcMod.formatNtd(breakdown.partnerCommission)}${unit}`;
    }
    if (els.calcOutPartnerSub) {
      els.calcOutPartnerSub.textContent = `${breakdown.tier.label}・依淨額 ${calcMod.formatNtd(breakdown.distributableNet)} 計算`;
    }
    if (els.calcOutAnan) {
      els.calcOutAnan.textContent = `${calcMod.formatNtd(breakdown.ananNetProfit)}${unit}`;
    }
    if (els.calcOutAnanSub) {
      els.calcOutAnanSub.textContent = `已扣必要實支 ${calcMod.formatNtd(breakdown.directCost)} 與分潤`;
    }
    if (els.calcBreakdownBar) {
      els.calcBreakdownBar.textContent = `明細核對：客戶實付 ${calcMod.formatNtd(breakdown.clientPayable)} − 必要實支 ${calcMod.formatNtd(breakdown.directCost)} ＝ 可分配淨額 ${calcMod.formatNtd(breakdown.distributableNet)} → 合夥人 ${calcMod.formatNtd(breakdown.partnerCommission)} ＋ 阿男實拿 ${calcMod.formatNtd(breakdown.ananNetProfit)}。`;
    }

    // 6. 給客戶看的白話 LINE 報價文字預覽（嚴格不含內部成本與分潤）
    if (els.calcQuotePreview) {
      els.calcQuotePreview.textContent = calcMod.buildClientQuoteText({
        planId: breakdown.plan.id,
        adjustmentId: breakdown.adjustment.id,
        clientName: state.calc.clientName,
        partnerName: getEffectivePartnerName(),
      });
    }
  }

  async function copyCalcQuote() {
    const calcMod = await resolvePricingCalc();
    if (!calcMod) return;
    const text = calcMod.buildClientQuoteText({
      planId: state.calc.planId,
      adjustmentId: state.calc.adjustmentId,
      clientName: state.calc.clientName,
      partnerName: getEffectivePartnerName(),
    });
    try {
      await navigator.clipboard.writeText(text);
      showToast("已複製白話報價文字，可直接貼進 LINE 傳給客戶");
    } catch {
      showToast("無法自動複製，請長按上方報價文字複製");
    }
  }

  function buildLineSummaryText(auditData) {
    const t = auditData.target;
    const lines = [
      `【GEO 基礎公開頁健檢摘要｜${auditData.client_name}】`,
      `檢測網址：${t.target_url}`,
      `基礎準備度：${t.score} / 100 分（${t.grade_label || ""}）`,
      `- AI 爬蟲放行：${t.checks?.robots?.score ?? 0} / 35`,
      `- AI 導覽索引 llms.txt：${t.checks?.llms?.score ?? 0} / 30`,
      `- 首頁結構與 JSON-LD：${t.checks?.homepage?.score ?? 0} / 35`,
    ];
    if (Array.isArray(auditData.competitors_summary) && auditData.competitors_summary.length > 0) {
      lines.push("", "【同行對手比較】");
      for (const c of auditData.competitors_summary) {
        const diffText = c.diff > 0 ? `領先 +${c.diff} 分` : c.diff < 0 ? `落後 ${Math.abs(c.diff)} 分` : "平手";
        lines.push(`- ${hostOnly(c.target_url)}：${c.score} 分（我方${diffText}）`);
      }
    }
    if (Array.isArray(t.recommendations) && t.recommendations.length > 0) {
      lines.push("", "【優先補強方向】");
      t.recommendations.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
    }
    const partnerSig = getEffectivePartnerName();
    if (partnerSig) {
      lines.push("", `推薦協助健檢窗口：${partnerSig}`);
    }
    return lines.join("\n");
  }

  // ==================== 官網貼文管理（列表預覽／新增發布／二次確認刪除） ====================
  function sanitizePreviewHttpUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
      return parsed.toString();
    } catch {
      return "";
    }
  }

  function formatTodayDateTaipei() {
    const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, "0");
    const d = String(now.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function renderPostLivePreview() {
    if (!els.postLivePreview) return;
    const title = (els.postTitle?.value || "").trim() || "這裡會即時顯示貼文標題";
    const summary =
      (els.postSummary?.value || "").trim() ||
      "輸入貼文摘要後，這裡會直接模擬官網首頁深海金綠動態卡片的呈現效果。";
    const price = (els.postPrice?.value || "").trim();
    const safeImg = sanitizePreviewHttpUrl(els.postImageUrl?.value || "");
    const willThreads = Boolean(els.postPublishThreads?.checked);

    const mediaHtml = safeImg
      ? `<div class="relay-preview-media"><img src="${escapeHtml(safeImg)}" alt="${escapeHtml(title)}" loading="lazy"></div>`
      : "";
    const priceBadge = price ? `<span class="relay-preview-price">${escapeHtml(price)}</span>` : "";
    const footHtml = willThreads
      ? `<div class="relay-preview-foot">查看 Threads 原文 →（發布後自動帶入）</div>`
      : "";

    els.postLivePreview.innerHTML = `
      <article class="relay-preview-card">
        ${mediaHtml}
        <div class="relay-preview-body">
          <div class="relay-preview-meta">
            <span class="relay-preview-date">${escapeHtml(formatTodayDateTaipei())}</span>
            ${priceBadge}
          </div>
          <h3 class="relay-preview-title">${escapeHtml(title)}</h3>
          <p class="relay-preview-summary">${escapeHtml(summary)}</p>
          ${footHtml}
        </div>
      </article>`;
  }

  function renderAdminPostsList() {
    if (!els.postsList) return;
    const list = Array.isArray(state.posts) ? state.posts : [];
    if (els.postsCountBadge) {
      els.postsCountBadge.textContent = `${list.length} 則`;
    }
    if (list.length === 0) {
      els.postsList.innerHTML =
        '<div class="empty-state">目前還沒有官網貼文，填寫上方表單按「🚀 立即發布」就會立刻出現在首頁。</div>';
      return;
    }

    els.postsList.innerHTML = list
      .map((item) => {
        const id = String(item.id || "");
        const safeImg = sanitizePreviewHttpUrl(item.image_url || "");
        const safePermalink = sanitizePreviewHttpUrl(item.threads_permalink || "");
        const hasThreads = Boolean(item.threads_post_id || safePermalink);
        const isArchived = item.status === "archived";
        const isConfirming = state.postsConfirmDeleteId === id;
        const isDeleting = state.postsDeletingId === id;

        const thumbHtml = safeImg
          ? `<div class="post-thumb"><img src="${escapeHtml(safeImg)}" alt="${escapeHtml(item.title || "貼文縮圖")}" loading="lazy"></div>`
          : "";
        const priceHtml = item.price_summary
          ? `<span class="tag-brass">${escapeHtml(item.price_summary)}</span>`
          : "";
        const statusHtml = isArchived
          ? `<span class="post-badge-site">已封存</span>`
          : `<span class="score-pill score-green">顯示中</span>`;
        const threadsHtml = hasThreads
          ? safePermalink
            ? `<a class="post-badge-threads" href="${escapeHtml(safePermalink)}" target="_blank" rel="noopener noreferrer">已發 Threads ↗</a>`
            : `<span class="post-badge-threads">已發 Threads</span>`
          : `<span class="post-badge-site">僅官網顯示</span>`;

        const confirmBar = isConfirming
          ? `<div class="post-confirm-bar" role="region" aria-label="確認刪除貼文">
              <span>確定要從官網刪除這則貼文嗎？刪除後無法復原。</span>
              <div class="post-confirm-actions">
                <button type="button" class="ghost-mini" data-cancel-delete-post-id="${escapeHtml(id)}" ${isDeleting ? "disabled" : ""}>取消</button>
                <button type="button" class="btn-danger-mini" data-confirm-delete-post-id="${escapeHtml(id)}" ${isDeleting ? "disabled" : ""}>${isDeleting ? "刪除中…" : "確認刪除"}</button>
              </div>
            </div>`
          : "";

        return `
          <article class="post-item-card" data-post-id="${escapeHtml(id)}">
            <div class="post-item-main">
              ${thumbHtml}
              <div class="post-item-content">
                <h3 class="post-item-title">${escapeHtml(item.title || "未命名貼文")}</h3>
                ${item.summary ? `<p class="post-item-summary">${escapeHtml(item.summary)}</p>` : ""}
                <div class="post-badges">
                  ${statusHtml}
                  ${threadsHtml}
                  ${priceHtml}
                </div>
              </div>
            </div>
            <div class="post-item-footer">
              <span class="record-meta mono">發布時間：${escapeHtml(formatTime(item.published_at || item.updated_at))}</span>
              <button
                type="button"
                class="btn-danger-mini"
                data-delete-post-id="${escapeHtml(id)}"
                ${isDeleting ? "disabled" : ""}
              >
                🗑️ 刪除
              </button>
            </div>
            ${confirmBar}
          </article>`;
      })
      .join("");
  }

  async function loadAdminPosts({ silent = false } = {}) {
    if (state.role !== "admin" || !els.postsList) return false;
    state.postsLoading = true;
    if (els.postsRefreshBtn) {
      els.postsRefreshBtn.disabled = true;
      els.postsRefreshBtn.textContent = "載入中…";
    }
    if (els.postsListNotice) els.postsListNotice.hidden = true;
    if (!state.postsLoaded) {
      els.postsList.innerHTML = '<div class="empty-state">正在讀取目前官網貼文…</div>';
    }

    try {
      const res = await apiFetch("/api/admin/promotions", { method: "GET" });
      if (res.status === 401) {
        showLoginView(true, state.partnerEnabled);
        showToast("登入階段已逾時，請重新登入");
        return false;
      }
      if (!res.ok) {
        state.postsLoaded = true;
        state.posts = [];
        renderAdminPostsList();
        if (els.postsListNotice) {
          els.postsListNotice.textContent =
            res.data?.error ||
            (res.status === 503
              ? "尚未設定官網貼文管理權杖（RELAY_ADMIN_TOKEN），請於 Cloudflare Workers 後台設定後再整理。"
              : `讀取官網貼文失敗（HTTP ${res.status}）。`);
          els.postsListNotice.hidden = false;
        }
        return false;
      }

      const list = Array.isArray(res.data?.promotions) ? res.data.promotions : [];
      state.posts = list;
      state.postsLoaded = true;
      state.postsConfirmDeleteId = null;
      renderAdminPostsList();
      if (!silent) {
        showToast(`已更新官網貼文（共 ${list.length} 則）`);
      }
      return true;
    } catch {
      if (els.postsListNotice) {
        els.postsListNotice.textContent = "連線貼文服務暫時失敗，請稍後按「重新整理」再試。";
        els.postsListNotice.hidden = false;
      }
      return false;
    } finally {
      state.postsLoading = false;
      if (els.postsRefreshBtn) {
        els.postsRefreshBtn.disabled = false;
        els.postsRefreshBtn.textContent = "🔄 重新整理";
      }
    }
  }

  async function deleteAdminPost(promoId) {
    if (!promoId || state.postsDeletingId) return;
    state.postsDeletingId = promoId;
    renderAdminPostsList();

    try {
      const res = await apiFetch(`/api/admin/promotions?id=${encodeURIComponent(promoId)}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        showLoginView(true, state.partnerEnabled);
        showToast("登入階段已逾時，請重新登入");
        return;
      }
      if (!res.ok) {
        showToast(res.data?.error || `刪除失敗（HTTP ${res.status}）`);
        return;
      }
      state.postsConfirmDeleteId = null;
      state.postsDeletingId = null;
      showToast("已從官網刪除貼文");
      await loadAdminPosts({ silent: true });
    } catch {
      showToast("刪除時網路連線失敗，請稍後再試");
    } finally {
      state.postsDeletingId = null;
      renderAdminPostsList();
    }
  }

  // ==================== 事件綁定 ====================
  if (els.loginModeTabs) {
    els.loginModeTabs.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-login-mode]");
      if (!btn) return;
      setLoginMode(btn.getAttribute("data-login-mode") || "admin");
    });
  }

  if (els.partnerSignatureInput) {
    els.partnerSignatureInput.addEventListener("input", () => {
      const sig = els.partnerSignatureInput.value.replace(/\s+/g, " ").trim().slice(0, 40);
      state.partnerName = sig;
      if (state.role === "partner" && els.dbStatusPill) {
        els.dbStatusPill.textContent = sig ? `合夥人・${sig}` : "合夥人免費入口";
      }
      if (state.activeWorkTab === "pricing-calc") {
        renderPricingCalculator();
      }
    });
  }

  els.togglePwBtn.addEventListener("click", () => {
    const isPw = els.loginPassword.type === "password";
    els.loginPassword.type = isPw ? "text" : "password";
    els.togglePwBtn.textContent = isPw ? "隱藏" : "顯示";
  });

  els.loginForm.addEventListener("submit", async (evt) => {
    evt.preventDefault();
    els.loginError.hidden = true;
    const password = els.loginPassword.value || "";
    const partnerNameInput = (els.loginPartnerName?.value || "").trim();
    if (!password) {
      els.loginError.textContent =
        state.loginMode === "partner" ? "請先輸入合夥人專用口令。" : "請先輸入管理密碼。";
      els.loginError.hidden = false;
      return;
    }

    els.loginSubmit.disabled = true;
    els.loginSubmit.textContent = "驗證中…";
    try {
      const res = await apiFetch("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({
          password,
          ...(partnerNameInput ? { partner_name: partnerNameInput } : {}),
        }),
      });
      if (!res.ok || !res.data?.ok) {
        els.loginError.textContent = res.data?.error || "登入失敗，請重新確認密碼或口令。";
        els.loginError.hidden = false;
        return;
      }
      els.loginPassword.value = "";
      if (res.data.role === "partner") {
        await loadPartnerWorkspace();
        showToast("已進入合夥人工作台");
      } else {
        await loadOverview();
        switchTab("overview");
        showToast("已進入雲端後台");
      }
    } finally {
      els.loginSubmit.disabled = false;
      els.loginSubmit.textContent = state.loginMode === "partner" ? "進入合夥人工作台" : "進入雲端後台";
    }
  });

  function sourceLabel(source) {
    if (source === "google_places") return "Google 地圖";
    if (source === "google_organic") return "Google 搜尋";
    if (source === "duckduckgo_html") return "免 Key 搜尋";
    return "公開官網";
  }

  function updateFinderSelectionUi() {
    if (!els.finderCountText || !els.finderCompareBtn) return;
    const total = state.finderResults.length;
    const selectedCount = state.finderSelectedUrls.size;
    els.finderCountText.textContent = `找到 ${total} 家同業官網（已勾選 ${selectedCount} / ${MAX_COMPARE_COUNT}）`;
    els.finderCompareBtn.disabled = state.finderComparing || selectedCount === 0;
    if (!state.finderComparing) {
      els.finderCompareBtn.textContent =
        selectedCount > 0 ? `帶入健檢／比對（${selectedCount} 家）` : "帶入健檢／比對";
    }
  }

  function renderFinderCandidates() {
    if (!els.finderCandidatesList || !els.finderResultsWrap) return;
    const list = state.finderResults;
    if (list.length === 0) {
      els.finderResultsWrap.hidden = false;
      els.finderCandidatesList.innerHTML =
        '<div class="empty-state">目前沒有找到符合條件的獨立同業官網，請嘗試不同地區＋行業關鍵字，或於下方手動輸入網址。</div>';
      updateFinderSelectionUi();
      return;
    }

    els.finderResultsWrap.hidden = false;
    els.finderCandidatesList.innerHTML = list
      .map((item, idx) => {
        const checked = state.finderSelectedUrls.has(item.url);
        return `
          <label class="candidate-card${checked ? " is-selected" : ""}" data-candidate-url="${escapeHtml(item.url)}">
            <input
              type="checkbox"
              class="candidate-check"
              data-candidate-idx="${idx}"
              value="${escapeHtml(item.url)}"
              ${checked ? "checked" : ""}
            >
            <div class="candidate-body">
              <div class="candidate-top">
                <span class="candidate-title">${escapeHtml(item.title || item.domain)}</span>
                <span class="candidate-source">${escapeHtml(sourceLabel(item.source))}</span>
              </div>
              <div class="candidate-domain mono">${escapeHtml(item.domain)}</div>
              <div class="candidate-url">${escapeHtml(item.url)}</div>
              ${item.snippet ? `<div class="candidate-snippet">${escapeHtml(item.snippet)}</div>` : ""}
            </div>
          </label>`;
      })
      .join("");
    updateFinderSelectionUi();
  }

  function renderCompareCardHtml(entry) {
    const title = entry.title || entry.domain || hostOnly(entry.url);
    const domain = entry.domain || hostOnly(entry.url);

    if (entry.status === "pending" || entry.status === "loading") {
      const label = entry.status === "loading" ? "即時健檢中…" : "排隊等候中";
      return `
        <article class="compare-card is-loading">
          <div class="compare-card-head">
            <strong class="compare-title">${escapeHtml(title)}</strong>
            <span class="compare-domain mono">${escapeHtml(domain)}</span>
          </div>
          <div class="compare-loading-text">${escapeHtml(label)}</div>
        </article>`;
    }

    if (entry.status === "error" || !entry.report) {
      return `
        <article class="compare-card is-error">
          <div class="compare-card-head">
            <strong class="compare-title">${escapeHtml(title)}</strong>
            <span class="compare-domain mono">${escapeHtml(domain)}</span>
          </div>
          <div class="compare-score-row">
            <span class="score-pill score-red">無法讀取</span>
          </div>
          <p class="compare-summary">${escapeHtml(entry.error || "網站連線逾時或暫時阻擋抓取。")}</p>
          <div class="compare-actions">
            <button type="button" class="ghost-mini" data-set-primary-url="${escapeHtml(entry.url)}" data-set-primary-name="${escapeHtml(title)}">設為主測站</button>
          </div>
        </article>`;
    }

    const r = entry.report;
    const robotsScore = r.checks?.robots?.score ?? 0;
    const llmsScore = r.checks?.llms?.score ?? 0;
    const homeScore = r.checks?.homepage?.score ?? 0;
    const lightText = r.grade_light === "green" ? "綠燈" : r.grade_light === "yellow" ? "黃燈" : "紅燈";

    return `
      <article class="compare-card">
        <div class="compare-card-head">
          <strong class="compare-title">${escapeHtml(title)}</strong>
          <span class="compare-domain mono">${escapeHtml(domain)}</span>
        </div>
        <div class="compare-score-row">
          <strong class="compare-score mono">${r.score}<span>/100</span></strong>
          <span class="score-pill ${scoreClass(r.grade_light, r.score)}">${escapeHtml(lightText)}</span>
        </div>
        <div class="compare-pillars">
          <div class="compare-pillar"><span>爬蟲</span><strong class="mono">${robotsScore}/35</strong></div>
          <div class="compare-pillar"><span>llms</span><strong class="mono">${llmsScore}/30</strong></div>
          <div class="compare-pillar"><span>結構</span><strong class="mono">${homeScore}/35</strong></div>
        </div>
        <p class="compare-summary">${escapeHtml(r.grade_label || "")}</p>
        <div class="compare-actions">
          <button type="button" class="ghost-mini" data-set-primary-url="${escapeHtml(entry.url)}" data-set-primary-name="${escapeHtml(title)}">設為主測站</button>
        </div>
      </article>`;
  }

  function renderCompareCards(entries) {
    if (!els.finderCompareResults || !els.finderCompareWrap) return;
    els.finderCompareWrap.hidden = false;
    els.finderCompareResults.innerHTML = entries.map(renderCompareCardHtml).join("");
  }

  function resetFinderState() {
    state.finderResults = [];
    state.finderSelectedUrls = new Set();
    state.finderCompareEntries = [];
    state.finderSearching = false;
    state.finderComparing = false;
    if (els.finderNotice) els.finderNotice.hidden = true;
    if (els.finderError) els.finderError.hidden = true;
    if (els.finderResultsWrap) els.finderResultsWrap.hidden = true;
    if (els.finderCompareWrap) els.finderCompareWrap.hidden = true;
    if (els.finderCompareActions) els.finderCompareActions.hidden = true;
    if (els.finderCandidatesList) els.finderCandidatesList.innerHTML = "";
    if (els.finderCompareResults) els.finderCompareResults.innerHTML = "";
  }

  els.logoutBtn.addEventListener("click", async () => {
    closeReportPreview();
    await apiFetch("/api/admin/logout", { method: "POST", body: "{}" });
    state.role = null;
    state.partnerName = "";
    state.partnerRateLimit = null;
    state.overview = null;
    state.latestAudit = null;
    clearAdminOnlyDom();
    resetFinderState();
    switchWorkTab("audit-tools");
    els.auditResultBox.hidden = true;
    showLoginView(true, state.partnerEnabled);
    showToast("已安全登出");
  });

  els.refreshBtn.addEventListener("click", async () => {
    showToast("更新資料中…");
    if (state.role === "partner") {
      const ok = await loadPartnerWorkspace();
      if (ok) showToast("已更新合夥人工作台狀態");
      return;
    }
    const ok = await loadOverview();
    if (state.activeTab === "posts") {
      await loadAdminPosts({ silent: true });
    }
    if (ok) showToast("已更新最新雲端資料");
  });

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.getAttribute("data-tab") || "overview");
    });
  });

  document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.getAttribute("data-jump-tab") || "overview");
    });
  });

  els.leadsSearch.addEventListener("input", renderLeadsFiltered);

  els.leadsList.addEventListener("click", async (evt) => {
    const copyBtn = evt.target.closest("[data-copy-email]");
    if (copyBtn) {
      const email = copyBtn.getAttribute("data-copy-email") || "";
      try {
        await navigator.clipboard.writeText(email);
        showToast(`已複製 ${email}`);
      } catch {
        showToast("無法自動複製，請長按 Email 複製");
      }
      return;
    }

    const auditBtn = evt.target.closest("[data-audit-url]");
    if (auditBtn) {
      els.auditTargetUrl.value = auditBtn.getAttribute("data-audit-url") || "";
      const comp = auditBtn.getAttribute("data-audit-comp") || "";
      els.auditCompetitorsText.value = comp;
      switchWorkTab("audit-tools");
      switchTab("audit");
      showToast("已帶入網址，按下開始即可健檢");
    }
  });

  els.auditForm.addEventListener("submit", async (evt) => {
    evt.preventDefault();
    els.auditError.hidden = true;

    const targetUrl = (els.auditTargetUrl.value || "").trim();
    if (!targetUrl) {
      els.auditError.textContent = "請輸入要檢測的客戶公開網址。";
      els.auditError.hidden = false;
      return;
    }

    const checkedPresets = Array.from(
      els.presetCompetitors.querySelectorAll('input[type="checkbox"]:checked')
    ).map((i) => i.value);
    const customLines = (els.auditCompetitorsText.value || "")
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const competitorUrls = [...checkedPresets, ...customLines].slice(0, MAX_COMPARE_COUNT);

    const defaultAuditBtnText =
      state.role === "partner" ? "開始 10 秒健檢並產出簡報" : "開始雲端健檢並產出簡報";

    els.auditSubmit.disabled = true;
    els.auditSubmit.textContent =
      state.role === "partner" ? "10 秒即時健檢中…" : "雲端檢測與產生簡報中…";
    try {
      // 合夥人模式：全程透過公開 /api/check 與純前端簡報產生器執行，絕不寫入或存取站長總庫
      if (state.role === "partner") {
        const targetRes = await apiFetch(`/api/check?url=${encodeURIComponent(targetUrl)}`, {
          method: "GET",
        });
        if (!targetRes.ok || !targetRes.data?.ok) {
          els.auditError.textContent = targetRes.data?.error || "健檢失敗，請確認客戶網址可公開讀取。";
          els.auditError.hidden = false;
          return;
        }

        const targetReport = targetRes.data;
        const dedupCompUrls = [];
        const seenUrls = new Set([targetReport.target_url]);
        for (const rawComp of competitorUrls) {
          if (dedupCompUrls.length >= MAX_COMPARE_COUNT) break;
          if (rawComp && !seenUrls.has(rawComp)) {
            seenUrls.add(rawComp);
            dedupCompUrls.push(rawComp);
          }
        }

        const compResponses = await Promise.all(
          dedupCompUrls.map((compUrl) =>
            apiFetch(`/api/check?url=${encodeURIComponent(compUrl)}`, { method: "GET" }).catch(() => ({
              ok: false,
              data: null,
            }))
          )
        );
        const competitorReports = compResponses
          .filter((r) => r.ok && r.data?.ok && r.data.target_url !== targetReport.target_url)
          .map((r) => r.data);

        const compactCompetitors = competitorReports.map((c) => ({
          target_url: c.target_url,
          score: c.score,
          grade_light: c.grade_light,
          diff: targetReport.score - c.score,
          robots_score: c.checks?.robots?.score ?? 0,
          llms_score: c.checks?.llms?.score ?? 0,
          homepage_score: c.checks?.homepage?.score ?? 0,
        }));

        const clientName = (els.auditClientName.value || "").trim() || hostOnly(targetReport.target_url);
        const generatedAt = new Date().toISOString();
        const partnerSig = getEffectivePartnerName();
        renderLatestAudit({
          ok: true,
          client_name: clientName,
          created_at: generatedAt,
          target: targetReport,
          competitors: competitorReports,
          competitors_summary: compactCompetitors,
          storage_notice: `已完成 10 秒即時健檢；下載簡報將自動帶入合夥人推薦署名「${partnerSig}」。`,
        });
        showToast("10 秒健檢完成，簡報已自動帶入合夥人署名");
        return;
      }

      const res = await apiFetch("/api/admin/audit", {
        method: "POST",
        body: JSON.stringify({
          client_name: (els.auditClientName.value || "").trim(),
          target_url: targetUrl,
          competitor_urls: competitorUrls,
          notes: (els.auditNotes.value || "").trim(),
        }),
      });
      if (res.status === 401) {
        showLoginView(true, state.partnerEnabled);
        showToast("登入階段已逾時，請重新登入");
        return;
      }
      if (!res.ok || !res.data?.ok) {
        els.auditError.textContent = res.data?.error || "健檢失敗，請確認網址可公開讀取。";
        els.auditError.hidden = false;
        return;
      }
      renderLatestAudit(res.data);
      showToast("健檢完成，簡報已可下載");
      await loadOverview();
    } finally {
      els.auditSubmit.disabled = false;
      els.auditSubmit.textContent = defaultAuditBtnText;
    }
  });

  if (els.previewLatestReport) {
    els.previewLatestReport.addEventListener("click", async () => {
      const payload = await buildLatestAuditBriefPayload();
      if (!payload) {
        showToast("目前沒有可預覽的簡報");
        return;
      }
      await openReportPreview({
        title: payload.title,
        html: payload.html,
        filename: payload.filename,
        triggerEl: els.previewLatestReport,
      });
    });
  }

  els.downloadLatestReport.addEventListener("click", async () => {
    const payload = await buildLatestAuditBriefPayload();
    if (!payload) {
      showToast("目前沒有可下載的簡報");
      return;
    }
    downloadHtmlFile(payload.filename, payload.html);
    showToast(
      payload.competitorCount > 0
        ? `已下載超炫老闆 PK 簡報（含 ${payload.competitorCount} 家對手）`
        : "已下載超炫老闆簡報（HTML）"
    );
  });

  els.copyLatestSummary.addEventListener("click", async () => {
    if (!state.latestAudit) return;
    const text = buildLineSummaryText(state.latestAudit);
    try {
      await navigator.clipboard.writeText(text);
      showToast("已複製重點摘要，可直接貼進 LINE");
    } catch {
      showToast("複製失敗，請改下載單頁 HTML 簡報");
    }
  });

  if (els.finderForm) {
    els.finderForm.addEventListener("submit", async (evt) => {
      evt.preventDefault();
      if (state.finderSearching) return;
      els.finderError.hidden = true;
      els.finderNotice.hidden = true;

      const query = (els.finderQuery.value || "").trim();
      if (!query) {
        els.finderError.textContent = "請先輸入要搜尋的關鍵字（例如：高雄 牙醫）。";
        els.finderError.hidden = false;
        return;
      }

      const excludeDomain = (els.auditTargetUrl.value || "").trim();
      state.finderSearching = true;
      els.finderSubmit.disabled = true;
      els.finderSubmit.textContent = "搜尋中…";

      try {
        const res = await apiFetch("/api/admin/search-competitors", {
          method: "POST",
          body: JSON.stringify({
            query,
            exclude_domain: excludeDomain || undefined,
            limit: 8,
          }),
        });
        if (res.status === 401) {
          showLoginView(true, state.partnerEnabled);
          showToast("登入階段已逾時，請重新登入");
          return;
        }
        if (res.data?.rate_limit) {
          renderPartnerQuota(res.data.rate_limit);
        }
        if (!res.ok || !res.data?.ok) {
          els.finderError.textContent = res.data?.error || "搜尋失敗，請稍後再試。";
          els.finderError.hidden = false;
          return;
        }

        const data = res.data;
        const results = Array.isArray(data.results) ? data.results : [];
        state.finderResults = results;
        state.finderSelectedUrls = new Set(results.slice(0, MAX_COMPARE_COUNT).map((r) => r.url));

        if (els.finderEngineBadge) {
          els.finderEngineBadge.textContent =
            data.engine === "serper" ? "Serper Google＋地圖" : "免 Key 備用搜尋";
          els.finderEngineBadge.className = data.engine === "serper" ? "tag-brass" : "tag-mono";
        }

        const bannerMessages = [data.notice, data.warning].filter(Boolean);
        if (bannerMessages.length > 0) {
          els.finderNotice.textContent = bannerMessages.join(" ");
          els.finderNotice.hidden = false;
        }

        renderFinderCandidates();
        showToast(
          results.length > 0
            ? `找到 ${results.length} 家同業官網，已預選前 ${Math.min(results.length, MAX_COMPARE_COUNT)} 家`
            : "查無符合條件的獨立同業官網"
        );
      } finally {
        state.finderSearching = false;
        els.finderSubmit.disabled = false;
        els.finderSubmit.textContent = "搜尋對手";
      }
    });
  }

  if (els.finderCandidatesList) {
    els.finderCandidatesList.addEventListener("change", (evt) => {
      const input = evt.target.closest('input.candidate-check[type="checkbox"]');
      if (!input) return;
      const url = input.value;
      const card = input.closest(".candidate-card");
      if (input.checked) {
        if (state.finderSelectedUrls.size >= MAX_COMPARE_COUNT) {
          input.checked = false;
          showToast(`最多同時勾選 ${MAX_COMPARE_COUNT} 家進行並排比對`);
          return;
        }
        state.finderSelectedUrls.add(url);
        if (card) card.classList.add("is-selected");
      } else {
        state.finderSelectedUrls.delete(url);
        if (card) card.classList.remove("is-selected");
      }
      updateFinderSelectionUi();
    });
  }

  if (els.finderSelectClear) {
    els.finderSelectClear.addEventListener("click", () => {
      state.finderSelectedUrls.clear();
      els.finderCandidatesList.querySelectorAll("input.candidate-check").forEach((cb) => {
        cb.checked = false;
      });
      els.finderCandidatesList.querySelectorAll(".candidate-card").forEach((card) => {
        card.classList.remove("is-selected");
      });
      updateFinderSelectionUi();
    });
  }

  if (els.finderCompareBtn) {
    els.finderCompareBtn.addEventListener("click", async () => {
      if (state.finderComparing) return;
      const selected = state.finderResults
        .filter((item) => state.finderSelectedUrls.has(item.url))
        .slice(0, MAX_COMPARE_COUNT);

      if (selected.length === 0) {
        showToast("請先勾選至少 1 家同業官網");
        return;
      }

      // 同步帶入下方「手機健檢/PK」對手欄位（最多 4 家供完整 PK 簡報使用）
      if (els.auditCompetitorsText) {
        els.auditCompetitorsText.value = selected
          .slice(0, MAX_COMPARE_COUNT)
          .map((item) => item.url)
          .join("\n");
      }

      state.finderComparing = true;
      els.finderCompareBtn.disabled = true;
      els.finderCompareBtn.textContent = "逐一健檢比對中…";

      const entries = selected.map((item) => ({
        title: item.title,
        domain: item.domain,
        url: item.url,
        status: "pending",
        report: null,
        error: null,
      }));
      state.finderCompareEntries = entries;
      if (els.finderCompareActions) els.finderCompareActions.hidden = true;
      renderCompareCards(entries);

      try {
        for (let i = 0; i < entries.length; i += 1) {
          entries[i].status = "loading";
          if (els.finderCompareStatus) {
            els.finderCompareStatus.textContent = `檢測中 ${i + 1} / ${entries.length}`;
          }
          renderCompareCards(entries);

          try {
            const res = await apiFetch(`/api/check?url=${encodeURIComponent(entries[i].url)}`, {
              method: "GET",
            });
            if (res.ok && res.data?.ok) {
              entries[i].status = "done";
              entries[i].report = res.data;
            } else {
              entries[i].status = "error";
              entries[i].error = res.data?.error || `HTTP ${res.status} 無法完成初檢`;
            }
          } catch {
            entries[i].status = "error";
            entries[i].error = "連線逾時或暫時無法讀取該網站。";
          }
          renderCompareCards(entries);
        }

        const doneCount = entries.filter((e) => e.status === "done" && e.report).length;
        if (els.finderCompareActions) {
          els.finderCompareActions.hidden = doneCount === 0;
        }
        if (els.finderCompareStatus) {
          els.finderCompareStatus.textContent = `已完成 ${entries.length} 家比對`;
        }
        showToast(`已完成 ${entries.length} 家同業即時健檢比對，可直接下載超炫 PK 簡報`);
      } finally {
        state.finderComparing = false;
        updateFinderSelectionUi();
      }
    });
  }

  if (els.previewFinderPkReport) {
    els.previewFinderPkReport.addEventListener("click", () => {
      previewFinderPkReport(els.previewFinderPkReport);
    });
  }

  if (els.downloadFinderPkReport) {
    els.downloadFinderPkReport.addEventListener("click", () => {
      downloadFinderPkReport();
    });
  }

  if (els.reportPreviewClose) {
    els.reportPreviewClose.addEventListener("click", () => {
      closeReportPreview();
    });
  }

  if (els.reportPreviewDownload) {
    els.reportPreviewDownload.addEventListener("click", () => {
      const active = previewController?.getActiveBrief();
      if (!active || !active.html) {
        showToast("目前沒有可下載的預覽簡報");
        return;
      }
      downloadHtmlFile(active.filename, active.html);
      showToast("已下載超炫老闆簡報（HTML），可直接傳進 LINE");
    });
  }

  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape" && previewController?.isOpen()) {
      evt.preventDefault();
      closeReportPreview();
    }
  });

  if (els.workspaceSubtabs) {
    els.workspaceSubtabs.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-work-tab]");
      if (!btn) return;
      switchWorkTab(btn.getAttribute("data-work-tab") || "audit-tools");
    });
  }

  if (els.calcPlanList) {
    els.calcPlanList.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-calc-plan]");
      if (!btn) return;
      state.calc.planId = btn.getAttribute("data-calc-plan") || "entry_rebuild";
      state.calc.customDirectCost = null;
      renderPricingCalculator();
    });
  }

  if (els.calcAdjustmentList) {
    els.calcAdjustmentList.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-calc-adjustment]");
      if (!btn) return;
      state.calc.adjustmentId = btn.getAttribute("data-calc-adjustment") || "none";
      renderPricingCalculator();
    });
  }

  if (els.calcTierList) {
    els.calcTierList.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-calc-tier]");
      if (!btn) return;
      state.calc.tierId = btn.getAttribute("data-calc-tier") || "single_cash_10";
      renderPricingCalculator();
    });
  }

  if (els.calcDirectCost) {
    els.calcDirectCost.addEventListener("input", () => {
      const raw = els.calcDirectCost.value.trim();
      state.calc.customDirectCost = raw === "" ? 0 : Number(raw);
      renderPricingCalculator();
    });
  }

  if (els.calcCostReset) {
    els.calcCostReset.addEventListener("click", () => {
      state.calc.customDirectCost = null;
      renderPricingCalculator();
      showToast("已恢復此方案預設必要實支");
    });
  }

  if (els.calcClientName) {
    els.calcClientName.addEventListener("input", () => {
      state.calc.clientName = els.calcClientName.value || "";
      renderPricingCalculator();
    });
  }

  if (els.calcCopyQuote) {
    els.calcCopyQuote.addEventListener("click", () => {
      copyCalcQuote();
    });
  }

  if (els.finderCompareResults) {
    els.finderCompareResults.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-set-primary-url]");
      if (!btn) return;
      const targetUrl = btn.getAttribute("data-set-primary-url") || "";
      const targetName = btn.getAttribute("data-set-primary-name") || "";
      if (els.auditTargetUrl) els.auditTargetUrl.value = targetUrl;
      if (els.auditClientName && targetName) els.auditClientName.value = targetName.slice(0, 80);
      showToast("已設為客戶主測站，往下按即可產出完整簡報");
      els.auditForm?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // 官網貼文分頁事件（即時預覽、新增發布、列表重新整理與二次確認刪除）
  for (const inputEl of [els.postTitle, els.postSummary, els.postPrice, els.postImageUrl, els.postPublishThreads]) {
    if (inputEl) {
      inputEl.addEventListener("input", renderPostLivePreview);
      inputEl.addEventListener("change", renderPostLivePreview);
    }
  }

  if (els.postsRefreshBtn) {
    els.postsRefreshBtn.addEventListener("click", () => {
      loadAdminPosts({ silent: false });
    });
  }

  if (els.postCreateForm) {
    els.postCreateForm.addEventListener("submit", async (evt) => {
      evt.preventDefault();
      if (state.postsSubmitting) return;
      if (els.postFormError) els.postFormError.hidden = true;
      if (els.postFormStatus) els.postFormStatus.hidden = true;

      const title = (els.postTitle?.value || "").trim();
      const summary = (els.postSummary?.value || "").trim();
      const priceSummary = (els.postPrice?.value || "").trim();
      const imageUrl = (els.postImageUrl?.value || "").trim();
      const publishToThreads = Boolean(els.postPublishThreads?.checked);

      if (!title) {
        if (els.postFormError) {
          els.postFormError.textContent = "請填寫貼文標題。";
          els.postFormError.hidden = false;
        }
        return;
      }
      if (!summary) {
        if (els.postFormError) {
          els.postFormError.textContent = "請填寫貼文內容摘要。";
          els.postFormError.hidden = false;
        }
        return;
      }
      if (imageUrl && !sanitizePreviewHttpUrl(imageUrl)) {
        if (els.postFormError) {
          els.postFormError.textContent = "圖片網址請填寫有效的 https:// 或 http:// 公開連結。";
          els.postFormError.hidden = false;
        }
        return;
      }

      state.postsSubmitting = true;
      if (els.postSubmitBtn) {
        els.postSubmitBtn.disabled = true;
        els.postSubmitBtn.textContent = publishToThreads ? "發布到官網與 Threads 中…" : "發布到官網中…";
      }

      try {
        const res = await apiFetch("/api/admin/promotions", {
          method: "POST",
          body: JSON.stringify({
            title,
            summary,
            price_summary: priceSummary,
            image_url: imageUrl,
            publish_to_threads: publishToThreads,
          }),
        });
        if (res.status === 401) {
          showLoginView(true, state.partnerEnabled);
          showToast("登入階段已逾時，請重新登入");
          return;
        }
        if (!res.ok || res.data?.ok === false) {
          if (els.postFormError) {
            els.postFormError.textContent = res.data?.error || `發布失敗（HTTP ${res.status}），請稍後再試。`;
            els.postFormError.hidden = false;
          }
          return;
        }

        els.postCreateForm.reset();
        renderPostLivePreview();

        const threadsErr = res.data?.threads_error;
        const statusMsg = threadsErr
          ? `已成功發布到官網首頁！（同步 Threads 未完成：${threadsErr}）`
          : publishToThreads
            ? "已成功發布到官網首頁並同步送出至 Threads！"
            : "已成功發布到官網首頁！約 1 分鐘內首頁訪客即可看到新貼文。";
        if (els.postFormStatus) {
          els.postFormStatus.textContent = statusMsg;
          els.postFormStatus.className = threadsErr ? "notice-banner notice-warn" : "notice-banner notice-info";
          els.postFormStatus.hidden = false;
        }
        showToast("官網貼文發布成功");
        await loadAdminPosts({ silent: true });
      } catch {
        if (els.postFormError) {
          els.postFormError.textContent = "網路連線異常，發布未完成，請稍後再試。";
          els.postFormError.hidden = false;
        }
      } finally {
        state.postsSubmitting = false;
        if (els.postSubmitBtn) {
          els.postSubmitBtn.disabled = false;
          els.postSubmitBtn.textContent = "🚀 立即發布";
        }
      }
    });
  }

  if (els.postsList) {
    els.postsList.addEventListener("click", (evt) => {
      const delBtn = evt.target.closest("[data-delete-post-id]");
      if (delBtn) {
        const id = delBtn.getAttribute("data-delete-post-id") || "";
        if (!id) return;
        state.postsConfirmDeleteId = state.postsConfirmDeleteId === id ? null : id;
        renderAdminPostsList();
        return;
      }
      const cancelBtn = evt.target.closest("[data-cancel-delete-post-id]");
      if (cancelBtn) {
        state.postsConfirmDeleteId = null;
        renderAdminPostsList();
        return;
      }
      const confirmBtn = evt.target.closest("[data-confirm-delete-post-id]");
      if (confirmBtn) {
        const id = confirmBtn.getAttribute("data-confirm-delete-post-id") || "";
        if (id) deleteAdminPost(id);
      }
    });
  }

  if (els.vipClientName) {
    els.vipClientName.addEventListener("input", () => {
      state.vipClientName = els.vipClientName.value || "";
      renderVipDeliveryPreview();
    });
  }

  if (els.vipCopyLinkBtn) {
    els.vipCopyLinkBtn.addEventListener("click", async () => {
      const greetingText = buildVipDeliveryGreeting(state.vipClientName);
      const copied = await copyTextWithFallback(greetingText);
      const msg = copied
        ? "已複製 VIP 專屬學習連結與結案問候語，可直接貼進 LINE 傳給老闆！"
        : "已準備好結案問候語，請長按上方預覽框全選複製。";
      if (els.vipCopyFeedback) {
        els.vipCopyFeedback.textContent = msg;
      }
      showToast(copied ? "已複製 VIP 專屬學習連結（含結案問候語）" : "請手動複製上方問候語");
    });
  }

  // ============================================================================
  // 站長專屬：阿男靈感點／體驗券／直播密語／簽約合作夥伴／真實心得審核
  // （role === "partner" 不會載入也不會呼叫此組 API，後端亦強制回 403）
  // ============================================================================
  function getTaiwanCurrentMonth() {
    const tw = new Date(Date.now() + 8 * 3600 * 1000);
    return `${tw.getUTCFullYear()}-${String(tw.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  function formatUnixTaipei(unixSec) {
    if (!unixSec) return "—";
    const d = new Date(Number(unixSec) * 1000);
    if (Number.isNaN(d.getTime())) return "—";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // wallet-v1：靈感點總覽（只讀）
  function renderPointsTotals(totals) {
    const setText = (id, text) => {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    };
    const fmt = (n) => Number(n || 0).toLocaleString("zh-TW");
    const pair = (obj) => `回饋 ${fmt(obj?.free)} ・創作 ${fmt(obj?.paid)}`;
    const sum = (obj) => fmt(Number(obj?.free || 0) + Number(obj?.paid || 0));
    const noteEl = document.getElementById("pts-totals-note");
    if (!totals) {
      ["pts-total-issued", "pts-total-used", "pts-total-circulating", "pts-total-expiring"].forEach((id) => setText(id, "—"));
      if (noteEl) noteEl.textContent = "暫時讀不到總覽數字，請按重新整理。";
      return;
    }
    setText("pts-total-issued", sum(totals.issued));
    setText("pts-total-issued-sub", pair(totals.issued));
    setText("pts-total-used", sum(totals.used));
    setText("pts-total-used-sub", pair(totals.used));
    setText("pts-total-circulating", sum(totals.circulating));
    setText("pts-total-circulating-sub", pair(totals.circulating));
    setText("pts-total-expiring", fmt(totals.expiring_soon?.points));
    setText(
      "pts-total-expiring-sub",
      `${fmt(totals.expiring_soon?.lot_count)} 批回饋點・${Number(totals.expiring_soon?.days || 30)} 天內`
    );
    if (noteEl) {
      const reclaimed = Number(totals.reclaimed?.free || 0) + Number(totals.reclaimed?.paid || 0);
      const parts = ["這裡只看數字，不能加點或扣點。"];
      parts.push(`到期或收回共 ${fmt(reclaimed)} 點。`);
      parts.push(`會員用點數換的券：${fmt(totals.wallet_vouchers?.issued)} 張（還沒用 ${fmt(totals.wallet_vouchers?.active)} 張）。`);
      if (Number(totals.overdue_uncleared_points || 0) > 0) {
        parts.push(`另有 ${fmt(totals.overdue_uncleared_points)} 點已過期、等會員下次查詢時自動歸零。`);
      }
      if (totals.balanced === false) {
        parts.push("⚠ 發出－已用－收回 與 流通 對不起來，請找工程師查帳。");
      }
      noteEl.textContent = parts.join("");
    }
  }

  function renderAdminPointsPanel(data) {
    renderPointsTotals(data?.points_totals || null);
    const noticeEl = document.getElementById("points-hub-notice");
    const vouchersList = document.getElementById("pts-vouchers-list");
    const passphrasesList = document.getElementById("pts-passphrases-list");
    const partnersList = document.getElementById("pts-partners-list");
    const commissionsList = document.getElementById("pts-commissions-list");
    const reviewsList = document.getElementById("pts-reviews-list");
    const monthInput = document.getElementById("pts-comm-month");
    const csvLink = document.getElementById("pts-comm-csv-btn");

    const month = data?.month || state.pointsMonth || getTaiwanCurrentMonth();
    state.pointsMonth = month;
    if (monthInput) monthInput.value = month;
    if (csvLink) {
      csvLink.href = `/api/admin/points/commissions-csv?month=${encodeURIComponent(month)}`;
      csvLink.setAttribute("download", `partner-commissions-${month}.csv`);
    }
    if (noticeEl) noticeEl.hidden = true;

    const vouchers = Array.isArray(data?.vouchers) ? data.vouchers : [];
    if (vouchersList) {
      if (vouchers.length === 0) {
        vouchersList.innerHTML = `<p class="muted-text">目前尚無體驗券紀錄。</p>`;
      } else {
        vouchersList.innerHTML = vouchers
          .map((v) => {
            const statusMap = { active: "未使用", redeemed: "已核銷", revoked: "已作廢", expired: "已到期" };
            const statusText = statusMap[v.status] || v.status;
            const revokeBtn =
              v.status === "active"
                ? `<button type="button" class="ghost-mini" data-revoke-voucher="${escapeHtml(v.id)}">作廢</button>`
                : "";
            return `
              <article class="record-item">
                <div class="record-top">
                  <strong class="mono">${escapeHtml(v.code_hint || v.id)}</strong>
                  <span class="tag-mono">${escapeHtml(statusText)}</span>
                </div>
                <div class="record-meta">
                  <span>類型：${escapeHtml(({song_590_free:"免費兌換 590 客製歌",lyrics_3x:"多寫／重寫 3 次歌詞",geo_trial_14d:"GEO 14 天體驗",grant_free_points:"贈送任務回饋點",grant_paid_points:"贈送創作點",namecard_pro_30d: "名片專業版 30 天"})[v.voucher_type] || "其他體驗券")}${v.points_amount ? `（${Number(v.points_amount)} 點）` : ""}</span>
                  <span>建立：${escapeHtml(formatUnixTaipei(v.created_at))}</span>
                </div>
                ${v.recipient_note ? `<p class="muted-text" style="margin:4px 0 0;">備註：${escapeHtml(v.recipient_note)}</p>` : ""}
                ${v.redeemed_at ? `<p class="muted-text" style="margin:4px 0 0;">核銷：${escapeHtml(formatUnixTaipei(v.redeemed_at))}（${escapeHtml(v.redeemed_target_ref === "namecard_pro_30d:pending_apply" ? "已兌換，待名片端套用" : v.redeemed_target_ref === "wallet_entry" ? "在錢包頁兌換" : v.redeemed_target_ref || "—")}）</p>` : ""}
                ${revokeBtn ? `<div class="record-actions">${revokeBtn}</div>` : ""}
              </article>`;
          })
          .join("");
      }
    }

    const passphrases = Array.isArray(data?.passphrases) ? data.passphrases : [];
    if (passphrasesList) {
      if (passphrases.length === 0) {
        passphrasesList.innerHTML = `<p class="muted-text">尚未設定過直播通關密語。</p>`;
      } else {
        passphrasesList.innerHTML = passphrases
          .map((lp) => {
            const closeBtn =
              lp.status === "active"
                ? `<button type="button" class="ghost-mini" data-close-passphrase="${escapeHtml(lp.id)}">提前關閉</button>`
                : "";
            return `
              <article class="record-item">
                <div class="record-top">
                  <strong>${escapeHtml(lp.keyword_display)}</strong>
                  <span class="tag-mono">${escapeHtml(lp.status === "active" ? "啟用中" : "已關閉")}・${Number(lp.claimed_count || 0)} / ${Number(lp.max_claims || 200)} 人</span>
                </div>
                <div class="record-meta">
                  <span>+${Number(lp.points_reward || 15)} 點</span>
                  <span>截止：${escapeHtml(formatUnixTaipei(lp.valid_until))}</span>
                </div>
                ${closeBtn ? `<div class="record-actions">${closeBtn}</div>` : ""}
              </article>`;
          })
          .join("");
      }
    }

    const partners = Array.isArray(data?.partners) ? data.partners : [];
    if (partnersList) {
      if (partners.length === 0) {
        partnersList.innerHTML = `<p class="muted-text">目前尚未設定簽約合作夥伴。</p>`;
      } else {
        partnersList.innerHTML = partners
          .map((p) => {
            const pct = (Number(p.partner_rate_bps || 0) / 100).toFixed(1).replace(/\.0$/, "");
            return `
              <article class="record-item">
                <div class="record-top">
                  <strong>${escapeHtml(p.partner_display_name || p.email_norm)}</strong>
                  <span class="tag-brass">${escapeHtml(pct)}%・${escapeHtml(p.partner_status)}</span>
                </div>
                <div class="record-meta">
                  <span>${escapeHtml(p.email_norm)}</span>
                  <span class="mono">推薦碼：${escapeHtml(p.ref_code || "—")}</span>
                </div>
                ${p.partner_contact_note ? `<p class="muted-text" style="margin:4px 0 0;">備註：${escapeHtml(p.partner_contact_note)}</p>` : ""}
              </article>`;
          })
          .join("");
      }
    }

    const commissions = Array.isArray(data?.commissions) ? data.commissions : [];
    if (commissionsList) {
      if (commissions.length === 0) {
        commissionsList.innerHTML = `<p class="muted-text">${escapeHtml(month)} 尚無簽約夥伴分潤紀錄。</p>`;
      } else {
        commissionsList.innerHTML = commissions
          .map((c) => {
            const canPay = c.status === "pending" || c.status === "payable";
            const payBtn = canPay
              ? `<button type="button" class="ghost-mini" data-mark-comm-paid="${escapeHtml(c.id)}">標記已匯款</button>`
              : "";
            return `
              <article class="record-item">
                <div class="record-top">
                  <strong>${escapeHtml(c.partner_display_name || c.partner_email || c.partner_account_id)}</strong>
                  <span class="tag-mono">NT$${Number(c.commission_twd || 0).toLocaleString("zh-TW")}・${escapeHtml(c.status)}</span>
                </div>
                <div class="record-meta">
                  <span>${escapeHtml(c.order_source)}｜${escapeHtml(c.order_ref)}</span>
                  <span>實收 NT$${Number(c.gross_cash_twd || 0).toLocaleString("zh-TW")}（淨額 NT$${Number(c.commissionable_net_twd || 0).toLocaleString("zh-TW")}）</span>
                </div>
                ${c.payout_note ? `<p class="muted-text" style="margin:4px 0 0;">匯款備註：${escapeHtml(c.payout_note)}</p>` : ""}
                ${payBtn ? `<div class="record-actions">${payBtn}</div>` : ""}
              </article>`;
          })
          .join("");
      }
    }

    const reviews = Array.isArray(data?.reviews) ? data.reviews : [];
    if (reviewsList) {
      if (reviews.length === 0) {
        reviewsList.innerHTML = `<p class="muted-text">目前沒有待審核或已審核的真實心得紀錄。</p>`;
      } else {
        reviewsList.innerHTML = reviews
          .map((r) => {
            const statusText = r.status === "pending" ? "待審核" : r.status === "approved" ? "已發點" : r.status;
            const approveBtn =
              r.status === "pending"
                ? `<button type="button" class="btn-primary" data-approve-review="${escapeHtml(r.id)}">✅ 確認真實體驗並發放 +30 點</button>`
                : "";
            return `
              <article class="record-item">
                <div class="record-top">
                  <strong>訂單 ${escapeHtml(r.order_ref)}</strong>
                  <span class="tag-mono">${escapeHtml(statusText)}・${r.allow_public ? "同意公開" : "僅供內部"}</span>
                </div>
                <p style="margin:6px 0;white-space:pre-wrap;">${escapeHtml(r.content)}</p>
                <div class="record-meta">
                  <span>來源：${escapeHtml(r.order_source || "music_590")}</span>
                  <span>送審：${escapeHtml(formatUnixTaipei(r.created_at))}</span>
                </div>
                ${approveBtn ? `<div class="record-actions">${approveBtn}</div>` : ""}
              </article>`;
          })
          .join("");
      }
    }
  }

  async function loadAdminPointsOverview({ silent = false } = {}) {
    // ref-bind-1：點數分頁載入時一起載入夥伴綁定總表（各自失敗互不影響）
    loadRefBindings().catch(() => {});
    if (state.role !== "admin") return;
    if (state.pointsLoading) return;
    state.pointsLoading = true;
    const noticeEl = document.getElementById("points-hub-notice");
    const month = state.pointsMonth || document.getElementById("pts-comm-month")?.value || getTaiwanCurrentMonth();
    try {
      const res = await apiFetch(`/api/admin/points/overview?month=${encodeURIComponent(month)}`, { method: "GET" });
      if (!res.ok || !res.data?.ok) {
        if (noticeEl) {
          noticeEl.textContent = res.data?.error || "暫時無法載入共通點數帳本資料。";
          noticeEl.hidden = false;
        }
        if (!silent) showToast(res.data?.error || "點數資料載入失敗");
        return;
      }
      state.pointsLoaded = true;
      state.pointsData = res.data;
      renderAdminPointsPanel(res.data);
      if (!silent) showToast("已更新靈感點、VIP 券號與分潤資料");
    } finally {
      state.pointsLoading = false;
    }
  }

  function bindAdminPointsEvents() {
    const voucherTypeEl = document.getElementById("pts-voucher-type");
    const voucherPointsWrap = document.getElementById("pts-voucher-points-wrap");
    const voucherForm = document.getElementById("pts-voucher-form");
    const voucherCopyBtn = document.getElementById("pts-voucher-copy-btn");
    const passphraseForm = document.getElementById("pts-passphrase-form");
    const partnerForm = document.getElementById("pts-partner-form");
    const dealForm = document.getElementById("pts-deal-form");
    const commMonthEl = document.getElementById("pts-comm-month");
    const refreshBtn = document.getElementById("points-refresh-btn");
    const tabPoints = document.getElementById("tab-points");

    if (voucherTypeEl && voucherPointsWrap) {
      const syncPointsInput = () => {
        const val = voucherTypeEl.value;
        voucherPointsWrap.hidden = val !== "grant_free_points" && val !== "grant_paid_points";
      };
      voucherTypeEl.addEventListener("change", syncPointsInput);
      syncPointsInput();
    }

    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => loadAdminPointsOverview({ silent: false }));
    }

    if (commMonthEl) {
      commMonthEl.value = getTaiwanCurrentMonth();
      commMonthEl.addEventListener("change", () => {
        state.pointsMonth = commMonthEl.value || getTaiwanCurrentMonth();
        loadAdminPointsOverview({ silent: true });
      });
    }

    if (voucherForm) {
      voucherForm.addEventListener("submit", async (evt) => {
        evt.preventDefault();
        const errEl = document.getElementById("pts-voucher-err");
        const submitBtn = document.getElementById("pts-voucher-submit");
        if (errEl) errEl.hidden = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const voucherType = voucherTypeEl?.value || "song_590_free";
          const pointsAmount = Number(document.getElementById("pts-voucher-points")?.value || 0);
          const expiresDays = Number(document.getElementById("pts-voucher-days")?.value || 30);
          const recipientNote = (document.getElementById("pts-voucher-note")?.value || "").trim();
          const res = await apiFetch("/api/admin/points/vouchers/issue", {
            method: "POST",
            body: JSON.stringify({
              voucher_type: voucherType,
              points_amount: pointsAmount,
              expires_days: expiresDays,
              recipient_note: recipientNote,
            }),
          });
          if (!res.ok || !res.data?.ok) {
            if (errEl) {
              errEl.textContent = res.data?.error || "產生體驗券失敗。";
              errEl.hidden = false;
            }
            return;
          }
          state.latestIssuedVoucher = res.data;
          const outWrap = document.getElementById("pts-voucher-output");
          const codeEl = document.getElementById("pts-voucher-raw-code");
          const greetEl = document.getElementById("pts-voucher-greeting");
          if (codeEl) codeEl.textContent = res.data.raw_code || "";
          if (greetEl) greetEl.textContent = res.data.greeting_message || "";
          if (outWrap) outWrap.hidden = false;
          showToast(`已產生體驗券：${res.data.raw_code}`);
          await loadAdminPointsOverview({ silent: true });
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    if (voucherCopyBtn) {
      voucherCopyBtn.addEventListener("click", async () => {
        const text = state.latestIssuedVoucher?.greeting_message || document.getElementById("pts-voucher-greeting")?.textContent || "";
        if (!text) return;
        const ok = await copyTextWithFallback(text);
        showToast(ok ? "已複製體驗券與白話問候語！" : "請手動全選上方問候語複製");
      });
    }

    if (passphraseForm) {
      passphraseForm.addEventListener("submit", async (evt) => {
        evt.preventDefault();
        const errEl = document.getElementById("pts-lp-err");
        const submitBtn = document.getElementById("pts-lp-submit");
        if (errEl) errEl.hidden = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const keyword = (document.getElementById("pts-lp-keyword")?.value || "").trim();
          const validHours = Number(document.getElementById("pts-lp-hours")?.value || 4);
          const pointsReward = Number(document.getElementById("pts-lp-points")?.value || 15);
          const maxClaims = Number(document.getElementById("pts-lp-max")?.value || 200);
          const res = await apiFetch("/api/admin/points/passphrases", {
            method: "POST",
            body: JSON.stringify({
              keyword,
              valid_hours: validHours,
              points_reward: pointsReward,
              max_claims: maxClaims,
            }),
          });
          if (!res.ok || !res.data?.ok) {
            if (errEl) {
              errEl.textContent = res.data?.error || "設定直播密語失敗。";
              errEl.hidden = false;
            }
            return;
          }
          const kwInput = document.getElementById("pts-lp-keyword");
          if (kwInput) kwInput.value = "";
          showToast("已啟用今日直播通關密語！");
          await loadAdminPointsOverview({ silent: true });
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    if (partnerForm) {
      partnerForm.addEventListener("submit", async (evt) => {
        evt.preventDefault();
        const errEl = document.getElementById("pts-partner-err");
        const submitBtn = document.getElementById("pts-partner-submit");
        if (errEl) errEl.hidden = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const email = (document.getElementById("pts-partner-email")?.value || "").trim();
          const name = (document.getElementById("pts-partner-name")?.value || "").trim();
          const pct = Number(document.getElementById("pts-partner-pct")?.value ?? 10);
          const status = document.getElementById("pts-partner-status")?.value || "active";
          const note = (document.getElementById("pts-partner-note")?.value || "").trim();
          const res = await apiFetch("/api/admin/points/partners", {
            method: "POST",
            body: JSON.stringify({
              email,
              partner_display_name: name,
              partner_rate_bps: Math.round(pct * 100),
              partner_status: status,
              partner_contact_note: note,
            }),
          });
          if (!res.ok || !res.data?.ok) {
            if (errEl) {
              errEl.textContent = res.data?.error || "儲存合作夥伴失敗。";
              errEl.hidden = false;
            }
            return;
          }
          showToast("已儲存簽約合作夥伴設定！");
          await loadAdminPointsOverview({ silent: true });
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    if (dealForm) {
      dealForm.addEventListener("submit", async (evt) => {
        evt.preventDefault();
        const errEl = document.getElementById("pts-deal-err");
        const submitBtn = document.getElementById("pts-deal-submit");
        if (errEl) errEl.hidden = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await apiFetch("/api/admin/points/offline-deal", {
            method: "POST",
            body: JSON.stringify({
              buyer_email: (document.getElementById("pts-deal-email")?.value || "").trim(),
              ref_code_or_shop: (document.getElementById("pts-deal-ref")?.value || "").trim(),
              order_source: document.getElementById("pts-deal-source")?.value || "geo_project",
              order_ref: (document.getElementById("pts-deal-refno")?.value || "").trim(),
              gross_cash_twd: Number(document.getElementById("pts-deal-gross")?.value || 0),
              direct_cost_twd: Number(document.getElementById("pts-deal-cost")?.value || 0),
            }),
          });
          if (!res.ok || !res.data?.ok) {
            if (errEl) {
              errEl.textContent = res.data?.error || "登錄線下成交失敗。";
              errEl.hidden = false;
            }
            return;
          }
          const st = res.data.settlement || {};
          const commTwd = Number(st.commission?.commission_twd ?? st.commission_twd ?? 0);
          const msg =
            st.reward_type === "partner_commission"
              ? `已登錄成交！夥伴分潤 NT$${commTwd.toLocaleString("zh-TW")}`
              : st.points_awarded
                ? `已登錄成交！推薦人獲得 +${st.points_awarded} 點靈感點`
                : "已記錄成交（無符合條件的推薦人或已達上限）。";
          showToast(msg);
          await loadAdminPointsOverview({ silent: true });
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    if (tabPoints) {
      tabPoints.addEventListener("click", async (evt) => {
        const revokeBtn = evt.target.closest("[data-revoke-voucher]");
        if (revokeBtn) {
          const id = revokeBtn.getAttribute("data-revoke-voucher");
          revokeBtn.disabled = true;
          const res = await apiFetch("/api/admin/points/vouchers/revoke", {
            method: "POST",
            body: JSON.stringify({ voucher_id: id }),
          });
          showToast(res.ok ? "已作廢此體驗券" : res.data?.error || "作廢失敗");
          await loadAdminPointsOverview({ silent: true });
          return;
        }
        const closeBtn = evt.target.closest("[data-close-passphrase]");
        if (closeBtn) {
          const id = closeBtn.getAttribute("data-close-passphrase");
          closeBtn.disabled = true;
          const res = await apiFetch("/api/admin/points/passphrases/close", {
            method: "POST",
            body: JSON.stringify({ passphrase_id: id }),
          });
          showToast(res.ok ? "已關閉該場直播密語" : res.data?.error || "關閉失敗");
          await loadAdminPointsOverview({ silent: true });
          return;
        }
        const payBtn = evt.target.closest("[data-mark-comm-paid]");
        if (payBtn) {
          const id = payBtn.getAttribute("data-mark-comm-paid");
          const note = window.prompt("請輸入網銀轉帳後五碼或匯款備註（選填）：", "") ?? "";
          payBtn.disabled = true;
          const res = await apiFetch("/api/admin/points/commissions/mark-paid", {
            method: "POST",
            body: JSON.stringify({ commission_id: id, payout_note: note }),
          });
          showToast(res.ok ? "已標記為已匯款" : res.data?.error || "標記失敗");
          await loadAdminPointsOverview({ silent: true });
          return;
        }
        const reviewBtn = evt.target.closest("[data-approve-review]");
        if (reviewBtn) {
          const id = reviewBtn.getAttribute("data-approve-review");
          reviewBtn.disabled = true;
          const res = await apiFetch("/api/admin/points/reviews/approve", {
            method: "POST",
            body: JSON.stringify({ review_id: id }),
          });
          if (res.ok && res.data?.ok) {
            showToast(res.data.capped_monthly ? "已確認心得（該會員本月任務點已達上限）" : `已確認心得並發放 +${res.data.points_awarded || 30} 點！`);
          } else {
            showToast(res.data?.error || "審核失敗");
          }
          await loadAdminPointsOverview({ silent: true });
        }
      });
    }
  }

  /* GEO-PAY-START：線上付款（綠界）— 付款單與訂單清單（僅站長） */
  const payState = { loading: false, loaded: false, lastLink: "", lastInvoice: null, confirmVoidId: "", confirmRefundId: "" };

  const PAY_STATUS_LABELS = {
    pending: ["待付款", "score-yellow"],
    paid: ["已付款", "score-green"],
    paid_review: ["已收款・待人工處理", "score-red"],
    void: ["已作廢", "score-red"],
    expired: ["已過期", "score-red"],
  };
  const PAY_SETTLE_LABELS = {
    settled: "推薦已結算",
    failed: "推薦結算失敗",
    pending: "推薦結算中",
    skipped_no_ref: "",
    skipped_stage: "測試單不結算",
    skipped_review: "未結算（待人工）",
    cancelled_refunded: "已退款，不結算推薦",
    none: "",
  };

  function payFormatTime(sec) {
    if (!sec) return "—";
    const d = new Date(Number(sec) * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function payMoney(n) {
    return `NT$${Number(n || 0).toLocaleString("zh-TW")}`;
  }

  function renderPayMode(mode) {
    const el = document.getElementById("pay-mode-notice");
    if (!el) return;
    if (!mode || !mode.configured) {
      el.textContent = "綠界金鑰設定不完整，線上付款目前關閉。請確認 Cloudflare 的 ECPAY_MERCHANT_ID、ECPAY_HASH_KEY、ECPAY_HASH_IV 三個都有設。";
      el.hidden = false;
    } else if (mode.is_test) {
      el.textContent = mode.restricted
        ? "目前掛的是綠界「測試金鑰」：不會真的收款。一般客人看不到線上付款按鈕、拿到付款連結也不能付；只有你登入後台時可以自己走一遍測試。換上正式金鑰後會自動對客人開放。"
        : "目前掛的是綠界「測試金鑰」，而且開了測試開放模式（GEO_PAY_STAGE_PUBLIC）：不會真的收款，只適合本機測試。";
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  function renderPayOrders(orders) {
    const listEl = document.getElementById("pay-orders-list");
    if (!listEl) return;
    if (!Array.isArray(orders) || orders.length === 0) {
      listEl.innerHTML = '<p class="muted-text">還沒有任何線上付款訂單或付款單。</p>';
      return;
    }
    listEl.innerHTML = orders
      .map((o) => {
        const [label, cls] = PAY_STATUS_LABELS[o.status] || [o.status, "score-yellow"];
        const kindText = o.kind === "invoice" ? "付款單" : "方案";
        const settleText = PAY_SETTLE_LABELS[o.settle_status] ?? o.settle_status;
        const metaBits = [
          `<span>${escapeHtml(kindText)}${o.is_stage ? "・測試" : ""}</span>`,
          `<span class="mono">建立 ${escapeHtml(payFormatTime(o.created_at))}</span>`,
        ];
        if (o.plan_label) metaBits.push(`<span>方案：${escapeHtml(o.plan_label)}</span>`);
        if (o.period_months) {
          const unit = o.unit_amount_twd && Number(o.unit_amount_twd) * Number(o.period_months) === Number(o.amount_twd) && Number(o.period_months) > 1
            ? `（${payMoney(o.unit_amount_twd)} × ${Number(o.period_months)}）`
            : "";
          metaBits.push(`<span>期數：${Number(o.period_months)} 個月${escapeHtml(unit)}</span>`);
        }
        if (o.paid_at) metaBits.push(`<span class="mono">付款 ${escapeHtml(payFormatTime(o.paid_at))}</span>`);
        if (o.payment_type) metaBits.push(`<span>${escapeHtml(o.payment_type)}</span>`);
        if (o.status === "pending" && o.expires_at) metaBits.push(`<span class="mono">期限 ${escapeHtml(payFormatTime(o.expires_at))}</span>`);
        if (o.ref_code) metaBits.push(`<span>推薦碼 ${escapeHtml(o.ref_code)}</span>`);
        if (settleText) metaBits.push(`<span>${escapeHtml(settleText)}${o.settle_note ? `：${escapeHtml(o.settle_note)}` : ""}</span>`);
        if (Number(o.duplicate_count) > 0) metaBits.push(`<span style="color:var(--accent-coral)">⚠️ 重複付款 ${Number(o.duplicate_count)} 筆，請到綠界退款</span>`);
        const contactBits = [o.buyer_email, o.contact, o.site_url, o.note].filter(Boolean).map(escapeHtml).join("｜");
        const actions = [];
        if (o.kind === "invoice" && o.raw_status === "pending") {
          actions.push(`<button type="button" class="ghost-mini" data-pay-relink="${escapeHtml(o.id)}">🔗 重新產生連結</button>`);
          actions.push(
            `<button type="button" class="ghost-mini" data-pay-void="${escapeHtml(o.id)}">${payState.confirmVoidId === o.id ? "⚠️ 再按一次確認作廢" : "🚫 作廢"}</button>`
          );
        }
        if (o.raw_status === "paid" && o.settle_status === "failed" && !o.refunded_at) {
          actions.push(`<button type="button" class="ghost-mini" data-pay-settle="${escapeHtml(o.id)}">↻ 補結算推薦</button>`);
        }
        // ref-bind-1：在綠界後台退款後，回來按這顆，推薦獎勵會自動扣回
        if (o.raw_status === "paid" && o.refunded_at) {
          metaBits.push(`<span style="color:var(--accent-coral)">已標記退款${o.refund_note ? `：${escapeHtml(o.refund_note)}` : ""}</span>`);
        } else if (o.raw_status === "paid") {
          actions.push(
            `<button type="button" class="ghost-mini" data-pay-refund="${escapeHtml(o.id)}">${payState.confirmRefundId === o.id ? "⚠️ 再按一次確認已退款" : "↩︎ 已在綠界退款"}</button>`
          );
        }
        return `
          <article class="record-item">
            <div class="record-top">
              <div class="record-primary">${escapeHtml(o.customer_name)}</div>
              <div class="pay-amount mono">${escapeHtml(payMoney(o.amount_twd))}</div>
              <span class="score-pill ${cls}">${escapeHtml(label)}</span>
            </div>
            <div class="record-url">${escapeHtml(o.item_name)}</div>
            ${contactBits ? `<div class="record-url">${contactBits}</div>` : ""}
            <div class="record-meta">${metaBits.join("")}</div>
            <div class="record-meta"><span class="mono">${escapeHtml(o.id)}${o.ecpay_trade_no ? `・綠界 ${escapeHtml(o.ecpay_trade_no)}` : ""}</span></div>
            ${actions.length ? `<div class="record-actions">${actions.join("")}</div>` : ""}
          </article>`;
      })
      .join("");
  }

  // geo-plans-1：方案開關與續費付款單
  function renderPayPlans(plans) {
    payState.plans = Array.isArray(plans) ? plans : [];
    const listEl = document.getElementById("pay-plans-list");
    if (listEl) {
      listEl.innerHTML = payState.plans
        .map((p) => {
          const closed = Boolean(p.online_closed);
          return `
          <article class="record-item">
            <div class="record-top">
              <div class="record-primary">${escapeHtml(p.label)}</div>
              <div class="pay-amount mono">${escapeHtml(payMoney(p.amount_twd))}</div>
              <span class="score-pill ${closed ? "score-red" : "score-green"}">${closed ? "線上付款已關閉" : "線上付款開放中"}</span>
            </div>
            <div class="record-meta"><span>${escapeHtml(p.billing_text || "")}</span></div>
            <div class="record-actions">
              ${p.paused
                ? `<span class="muted-text">暫停中（geo-faq3-1b）：${escapeHtml(p.paused_reason || "FB、IG 接線完成後開放")}這裡開不了，要等程式拿掉暫停。</span>`
                : `<button type="button" class="ghost-mini" data-pay-plan-toggle="${escapeHtml(p.id)}" data-pay-plan-close="${closed ? "0" : "1"}">${closed ? "✅ 重新開放線上付款" : "🈵 名額已滿，關閉線上付款"}</button>`}
            </div>
          </article>`;
        })
        .join("");
    }
    const sel = document.getElementById("pay-inv-plan");
    if (sel && sel.options.length <= 1) {
      payState.plans.forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = p.renew_monthly ? `${p.label}（每月 ${payMoney(p.unit_amount_twd)}）` : `${p.label}（${payMoney(p.amount_twd)}）`;
        sel.appendChild(opt);
      });
    }
    updatePayInvoicePlanHint();
  }

  function updatePayInvoicePlanHint() {
    const sel = document.getElementById("pay-inv-plan");
    const hint = document.getElementById("pay-inv-plan-hint");
    const monthsEl = document.getElementById("pay-inv-months");
    const amountEl = document.getElementById("pay-inv-amount");
    const itemEl = document.getElementById("pay-inv-item");
    const sourceEl = document.getElementById("pay-inv-source");
    if (!sel || !hint) return;
    const plan = (payState.plans || []).find((p) => p.id === sel.value) || null;
    [amountEl, itemEl, sourceEl].forEach((el) => {
      if (!el) return;
      el.disabled = Boolean(plan);
      if (el !== sourceEl) el.required = !plan;
    });
    if (monthsEl) monthsEl.disabled = !plan || !plan.renew_monthly;
    if (!plan) {
      hint.hidden = true;
      return;
    }
    const months = plan.renew_monthly ? Math.max(1, Math.min(12, Math.floor(Number(monthsEl?.value) || 1))) : plan.months;
    const total = plan.renew_monthly ? Number(plan.unit_amount_twd) * months : Number(plan.amount_twd);
    hint.textContent = plan.renew_monthly
      ? `這張付款單：${plan.label}（續費 ${months} 個月）＝ ${payMoney(plan.unit_amount_twd)} × ${months} ＝ ${payMoney(total)}。金額由系統方案表計算。`
      : `這張付款單：${plan.label} ＝ ${payMoney(total)}。金額由系統方案表計算。`;
    hint.hidden = false;
  }

  async function loadAdminPayPlans() {
    if (state.role !== "admin") return;
    const res = await apiFetch("/api/admin/pay/plans", { method: "GET" });
    if (res.ok && res.data?.ok) renderPayPlans(res.data.plans);
  }

  async function loadAdminPayOrders({ silent = true } = {}) {
    if (state.role !== "admin" || payState.loading) return;
    payState.loading = true;
    loadAdminPayPlans();
    try {
      const res = await apiFetch("/api/admin/pay/orders", { method: "GET" });
      if (!res.ok || !res.data?.ok) {
        if (!silent) showToast(res.data?.error || "線上付款訂單載入失敗");
        return;
      }
      payState.loaded = true;
      payState.orders = res.data.orders || [];
      renderPayMode(res.data.mode);
      renderPayOrders(payState.orders);
      if (!silent) showToast("已更新線上付款訂單");
    } finally {
      payState.loading = false;
    }
  }

  function showPayLink(url, invoice) {
    payState.lastLink = url;
    payState.lastInvoice = invoice || payState.lastInvoice;
    const box = document.getElementById("pay-link-box");
    const input = document.getElementById("pay-link-url");
    if (input) input.value = url;
    if (box) {
      box.hidden = false;
      box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function buildPayLinkMessage() {
    const inv = payState.lastInvoice;
    const head = inv
      ? `${inv.customer_name} 您好，這是「${inv.item_name}」的付款連結，金額 ${payMoney(inv.amount_twd)}：`
      : "您好，這是您的專屬付款連結：";
    return `${head}\n${payState.lastLink}\n可用信用卡、ATM 轉帳或超商代碼付款（綠界科技處理）。這個連結是您專屬的，請不要轉傳。有問題直接回我訊息。——阿男`;
  }

  function bindAdminPayEvents() {
    const form = document.getElementById("pay-invoice-form");
    const listEl = document.getElementById("pay-orders-list");
    const refreshBtn = document.getElementById("pay-refresh-btn");
    if (refreshBtn) refreshBtn.addEventListener("click", () => loadAdminPayOrders({ silent: false }));

    const copyBtn = document.getElementById("pay-link-copy");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        if (!payState.lastLink) return;
        showToast((await copyTextWithFallback(payState.lastLink)) ? "已複製付款網址" : "複製失敗，請手動選取網址");
      });
    }
    const copyMsgBtn = document.getElementById("pay-link-copy-msg");
    if (copyMsgBtn) {
      copyMsgBtn.addEventListener("click", async () => {
        if (!payState.lastLink) return;
        showToast((await copyTextWithFallback(buildPayLinkMessage())) ? "已複製給客戶的訊息" : "複製失敗，請手動選取網址");
      });
    }

    if (form) {
      form.addEventListener("submit", async (evt) => {
        evt.preventDefault();
        const errEl = document.getElementById("pay-inv-err");
        const submitBtn = document.getElementById("pay-inv-submit");
        const val = (id) => (document.getElementById(id)?.value || "").trim();
        if (errEl) errEl.hidden = true;
        const planId = val("pay-inv-plan");
        const amount = planId ? 0 : Number(val("pay-inv-amount"));
        if (!planId && (!Number.isInteger(amount) || amount < 1)) {
          if (errEl) {
            errEl.textContent = "金額請填整數（新台幣）。";
            errEl.hidden = false;
          }
          return;
        }
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await apiFetch("/api/admin/pay/invoices", {
            method: "POST",
            body: JSON.stringify({
              customer_name: val("pay-inv-customer"),
              ...(planId
                ? { plan_id: planId, months: Math.floor(Number(val("pay-inv-months")) || 1) }
                : { item_name: val("pay-inv-item"), amount_twd: amount }),
              expires_days: Number(val("pay-inv-days") || 7),
              order_source: val("pay-inv-source") || "geo_project",
              buyer_email: val("pay-inv-email"),
              ref_code: val("pay-inv-ref"),
              note: val("pay-inv-note"),
            }),
          });
          if (!res.ok || !res.data?.ok) {
            if (errEl) {
              errEl.textContent = res.data?.error || "建立付款單失敗。";
              errEl.hidden = false;
            }
            return;
          }
          showPayLink(res.data.pay_url, res.data.invoice);
          showToast("付款單已建立，請複製網址給客戶");
          form.reset();
          updatePayInvoicePlanHint();
          await loadAdminPayOrders({ silent: true });
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    const planSel = document.getElementById("pay-inv-plan");
    if (planSel) planSel.addEventListener("change", updatePayInvoicePlanHint);
    const planMonths = document.getElementById("pay-inv-months");
    if (planMonths) planMonths.addEventListener("input", updatePayInvoicePlanHint);
    const plansEl = document.getElementById("pay-plans-list");
    if (plansEl) {
      plansEl.addEventListener("click", async (evt) => {
        const btn = evt.target.closest("button[data-pay-plan-toggle]");
        if (!btn) return;
        btn.disabled = true;
        const closing = btn.getAttribute("data-pay-plan-close") === "1";
        const res = await apiFetch("/api/admin/pay/plans/toggle", {
          method: "POST",
          body: JSON.stringify({ plan_id: btn.getAttribute("data-pay-plan-toggle"), closed: closing }),
        });
        if (res.ok && res.data?.ok) {
          renderPayPlans(res.data.plans);
          showToast(closing ? "已關閉這個方案的線上付款" : "已重新開放這個方案的線上付款");
        } else {
          btn.disabled = false;
          showToast(res.data?.error || "切換失敗，請再試一次");
        }
      });
    }

    if (listEl) {
      listEl.addEventListener("click", async (evt) => {
        const btn = evt.target.closest("button");
        if (!btn) return;
        const voidId = btn.getAttribute("data-pay-void");
        const relinkId = btn.getAttribute("data-pay-relink");
        const settleId = btn.getAttribute("data-pay-settle");
        const refundId = btn.getAttribute("data-pay-refund");
        if (refundId) {
          if (payState.confirmRefundId !== refundId) {
            payState.confirmRefundId = refundId;
            renderPayOrders(payState.orders);
            return;
          }
          payState.confirmRefundId = "";
          btn.disabled = true;
          const res = await apiFetch("/api/admin/pay/orders/refund-mark", { method: "POST", body: JSON.stringify({ order_id: refundId }) });
          showToast(res.data?.ok ? "已標記退款，推薦獎勵已扣回" : res.data?.error || "標記退款失敗");
          await loadAdminPayOrders({ silent: true });
          return;
        }
        if (voidId) {
          if (payState.confirmVoidId !== voidId) {
            payState.confirmVoidId = voidId;
            renderPayOrders(payState.orders);
            return;
          }
          payState.confirmVoidId = "";
          btn.disabled = true;
          const res = await apiFetch("/api/admin/pay/invoices/void", { method: "POST", body: JSON.stringify({ order_id: voidId }) });
          showToast(res.data?.ok ? "付款單已作廢，客戶的連結不能再付款" : res.data?.error || "作廢失敗");
          await loadAdminPayOrders({ silent: true });
        } else if (relinkId) {
          btn.disabled = true;
          const res = await apiFetch("/api/admin/pay/invoices/relink", { method: "POST", body: JSON.stringify({ order_id: relinkId }) });
          if (res.data?.ok) {
            const inv = (payState.orders || []).find((o) => o.id === relinkId) || null;
            showPayLink(res.data.pay_url, inv);
            showToast("已產生新連結，舊連結已失效");
          } else {
            showToast(res.data?.error || "重新產生連結失敗");
          }
          await loadAdminPayOrders({ silent: true });
        } else if (settleId) {
          btn.disabled = true;
          const res = await apiFetch("/api/admin/pay/orders/settle-retry", { method: "POST", body: JSON.stringify({ order_id: settleId }) });
          showToast(res.data?.ok ? "已補結算推薦" : res.data?.error || "補結算失敗");
          await loadAdminPayOrders({ silent: true });
        }
      });
    }
  }
  /* GEO-PAY-END */

  /* REF-BIND-START */
  // ==================== ref-bind-1：每位夥伴綁了誰、各產品成交與應付分潤 ====================
  const refBindState = { loaded: false, confirmPayoutFor: "" };

  function refBindDate(sec) {
    if (!sec) return "";
    const d = new Date((Number(sec) + 8 * 3600) * 1000);
    return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
  }

  function refBindMoney(n) {
    return `NT$${Number(n || 0).toLocaleString("en-US")}`;
  }

  function renderRefBindings(data) {
    const listEl = document.getElementById("ref-bindings-list");
    const flaggedEl = document.getElementById("ref-bindings-flagged");
    if (!listEl || !flaggedEl) return;
    const flagged = Array.isArray(data?.flagged) ? data.flagged : [];
    flaggedEl.innerHTML = flagged.length
      ? flagged
          .map(
            (f) => `
          <article class="record-item">
            <div class="record-top">
              <div class="record-primary">⚠️ 待審：${escapeHtml(f.referee_email_masked)} ← ${escapeHtml(f.referrer_partner_name || f.referrer_email_masked)}</div>
            </div>
            <div class="record-meta"><span>原因：${escapeHtml(f.review_flag || f.self_promo_flag)}</span><span>綁定日 ${escapeHtml(refBindDate(f.bound_at))}</span></div>
            <div class="record-actions">
              <button type="button" class="ghost-mini" data-ref-review="${escapeHtml(f.referee_account_id)}" data-decision="cleared">✅ 沒問題，恢復獎勵</button>
              <button type="button" class="ghost-mini" data-ref-review="${escapeHtml(f.referee_account_id)}" data-decision="confirmed">🚫 確定是自己推自己</button>
            </div>
          </article>`
          )
          .join("")
      : "";
    const partners = Array.isArray(data?.partners) ? data.partners : [];
    if (!partners.length) {
      listEl.innerHTML = '<p class="muted-text">還沒有簽約夥伴。</p>';
      return;
    }
    listEl.innerHTML = partners
      .map((p) => {
        const referees = (p.referees || [])
          .map((r) => {
            const statusText = r.status === "expired" ? "已到期" : r.status === "expiring_soon" ? "快到期" : "有效";
            const flag = r.self_promo_flag === "suspected" || r.self_promo_flag === "confirmed" ? "｜⚠️ 待審" : "";
            return `<li>${escapeHtml(r.display_name || r.email_masked)}（${escapeHtml(r.email_masked)}）｜${statusText}到 ${escapeHtml(refBindDate(r.expires_at))}${r.renew_count ? `｜續綁 ${Number(r.renew_count)} 次` : ""}${flag}</li>`;
          })
          .join("");
        const products = (p.products || [])
          .map(
            (row) =>
              `<li>${escapeHtml(row.product_label || row.order_source)}：${Number(row.order_count)} 筆、成交 ${refBindMoney(row.gross_cash_twd)}｜退款期內 ${refBindMoney(row.pending_commission_twd)}｜可付 ${refBindMoney(row.payable_commission_twd)}｜已付 ${refBindMoney(row.paid_commission_twd)}${row.clawed_back_commission_twd ? `｜已沖銷 ${refBindMoney(row.clawed_back_commission_twd)}` : ""}</li>`
          )
          .join("");
        const t = p.totals || {};
        return `
          <article class="record-item">
            <div class="record-top">
              <div class="record-primary">${escapeHtml(p.partner_display_name || p.partner_email_masked)}</div>
              <div class="pay-amount mono">可付 ${escapeHtml(refBindMoney(t.payable_commission_twd))}</div>
            </div>
            <div class="record-meta">
              <span>分潤 ${Number(p.partner_rate_bps || 0) / 100}%</span>
              <span>推薦碼 ${escapeHtml(p.ref_code)}</span>
              <span>綁定 ${(p.referees || []).length} 人</span>
              <span>退款期內 ${escapeHtml(refBindMoney(t.pending_commission_twd))}</span>
              <span>已付 ${escapeHtml(refBindMoney(t.paid_commission_twd))}</span>
              <span>${p.payout_verified ? "✅ 領款驗證已完成" : "⚠️ 尚未完成領款驗證（不能匯款）"}</span>
            </div>
            <div class="stack-sm">
              <strong>綁定的客人</strong>
              <ul>${referees || "<li>還沒有人綁定</li>"}</ul>
              <strong>各產品成交與分潤</strong>
              <ul>${products || "<li>還沒有成交</li>"}</ul>
            </div>
            <details>
              <summary>登錄領款驗證（手機＋本人銀行帳戶）</summary>
              <form class="stack-sm" data-payout-form="${escapeHtml(p.partner_account_id)}" autocomplete="off">
                <label class="field"><span class="field-label">夥伴本名</span><input name="legal_name" maxlength="60" required></label>
                <label class="field"><span class="field-label">銀行戶名（要跟本名一樣）</span><input name="bank_holder_name" maxlength="60" required></label>
                <label class="field"><span class="field-label">銀行代碼（3 碼）</span><input name="bank_code" inputmode="numeric" maxlength="3" required></label>
                <label class="field"><span class="field-label">銀行帳號</span><input name="bank_account" inputmode="numeric" maxlength="16" required></label>
                <label class="field"><span class="field-label">手機</span><input name="phone" inputmode="tel" maxlength="10" placeholder="09xxxxxxxx" required></label>
                <label><input type="checkbox" name="phone_verified"> 我已用簡訊或通話確認這支手機是本人</label>
                <button type="submit" class="btn-secondary">儲存領款驗證</button>
                <p class="muted-text">系統只存帳號末 4 碼與加密指紋，完整帳號請留在你的網銀約定帳戶。</p>
              </form>
            </details>
          </article>`;
      })
      .join("");
  }

  async function loadRefBindings() {
    const listEl = document.getElementById("ref-bindings-list");
    if (!listEl) return;
    const res = await apiFetch("/api/admin/points/bindings");
    if (res.data?.ok) {
      refBindState.loaded = true;
      renderRefBindings(res.data);
    } else {
      listEl.innerHTML = `<p class="muted-text">${escapeHtml(res.data?.error || "暫時讀不到綁定資料")}</p>`;
    }
  }

  function initRefBindings() {
    const root = document.getElementById("admin-ref-bindings");
    if (!root) return;
    const reload = document.getElementById("ref-bindings-reload");
    if (reload) reload.addEventListener("click", () => loadRefBindings());
    root.addEventListener("click", async (evt) => {
      const btn = evt.target.closest("button[data-ref-review]");
      if (!btn) return;
      btn.disabled = true;
      const res = await apiFetch("/api/admin/points/bindings/review", {
        method: "POST",
        body: JSON.stringify({ referee_account_id: btn.getAttribute("data-ref-review"), decision: btn.getAttribute("data-decision") }),
      });
      showToast(res.data?.ok ? "已更新審查結果" : res.data?.error || "更新失敗");
      await loadRefBindings();
    });
    root.addEventListener("submit", async (evt) => {
      const form = evt.target.closest("form[data-payout-form]");
      if (!form) return;
      evt.preventDefault();
      const fd = new FormData(form);
      const res = await apiFetch("/api/admin/points/payout-profile", {
        method: "POST",
        body: JSON.stringify({
          partner_account_id: form.getAttribute("data-payout-form"),
          legal_name: String(fd.get("legal_name") || ""),
          bank_holder_name: String(fd.get("bank_holder_name") || ""),
          bank_code: String(fd.get("bank_code") || ""),
          bank_account: String(fd.get("bank_account") || ""),
          phone: String(fd.get("phone") || ""),
          phone_verified: fd.get("phone_verified") === "on",
        }),
      });
      form.reset();
      showToast(res.data?.ok ? (res.data.profile?.payout_verified ? "領款驗證完成" : "已儲存，手機還沒確認") : res.data?.error || "儲存失敗");
      await loadRefBindings();
    });
  }
  initRefBindings();
  /* REF-BIND-END */

  /* GEO-ADMIN-TOUR-START */
  // ==================== 新手教學（一步一頁，對應底部 6 個分頁） ====================
  const GEO_TOUR_STORAGE_KEY = "geoAdminTourSeenV1";
  const GEO_TOUR_STEPS = [
    {
      tab: "overview",
      label: "總覽",
      title: "總覽：一眼看懂今天的成績",
      body: [
        "這頁最上面是雲端總覽戰績卡，用四個大數字看整體成績：收集到幾筆名單、跑了幾次雲端健檢、公開實測規模，以及實測基準分數。往下還有最新的 Email 名單和最新健檢紀錄。",
        "最常用的一件事：每天早上打開先看「收錄名單統計」有沒有增加。想看全部名單，按「最新 Email 名單」右上角的「查看全部」，就會跳到名單頁。",
      ],
    },
    {
      tab: "leads",
      label: "Email名單",
      title: "Email 名單：誰留了資料",
      body: [
        "這頁列出官網收集到的 Email 和網站網址，最新的排在最上面。上面的搜尋框可以輸入 Email 或網域，快速篩選要找的人。",
        "最常用的一件事：按名單上的「複製 Email」，把客人的信箱複製起來，貼到你的信箱或 LINE 聯絡。如果客人有網站，按「帶去健檢/PK」就會自動把網址帶到健檢頁。",
      ],
    },
    {
      tab: "audit",
      label: "手機健檢/PK",
      title: "手機健檢：幫客戶網站打分數",
      body: [
        "這頁分成上下兩塊：上面「關鍵字找對手」是找同業來比分數，下面「手機即時健檢與對手 PK」才是幫客戶網站打分數的地方。",
        "找同業比分數這樣做：在「關鍵字找對手」輸入地區加行業（例如：高雄 牙醫），按「搜尋對手」；勾選想比的同業後按「帶入健檢／比對」，畫面會先逐一跑出這些同業的分數。",
        "幫客戶打分數：在「客戶網站網址（必填）」填客戶的網址（對手欄位剛剛已經自動帶好），按最下面的「開始雲端健檢並產出簡報」。跑完可以按「App 內直接看報告」或「下載 HTML 傳給客戶」。",
      ],
      partnerBody: [
        "這頁是幫客戶網站打分數的地方。上面「關鍵字找對手」可以先找同業：輸入地區加行業（例如：高雄 牙醫），按「搜尋對手」，勾選後按「帶入健檢／比對」，就會先跑同業的分數。",
        "幫客戶打分數：在「客戶網站網址（必填）」填客戶網址（最多可再加四個對手網址），按最下面的「開始 10 秒健檢並產出簡報」，雲端會直接跑，不用開電腦。跑完可以按「App 內直接看報告」或「下載 HTML 傳給客戶」。",
      ],
    },
    {
      tab: "posts",
      label: "官網貼文",
      title: "官網貼文：把新消息放上首頁",
      body: [
        "這頁把新消息放上官網首頁。填好標題和內容摘要，按「立即發布」，首頁馬上出現；想同步發到 Threads，就勾選「同時發布到 Threads（脆）」。預覽卡片會出現在表單下方（電腦版在右邊）。",
        "最常用的一件事：發布前先看下面的預覽，確認標題和摘要沒寫錯再按發布。下方「目前官網貼文」可以重新整理，也可以刪除舊貼文。",
      ],
    },
    {
      tab: "points",
      label: "靈感點/VIP",
      title: "靈感點／VIP：發體驗券給客人",
      body: [
        "這頁最上面是「發體驗券」。先選體驗券種類（例如免費開通 GEO 14 天體驗），填有效天數和領用人備註，按「產生體驗券」。券號只會顯示這一次，按「一鍵複製券號＋白話問候語」，直接貼進 LINE 送給客人。",
        "要查誰用了：往下看「最近發出的體驗券」，狀態會從「未使用」變成「已核銷」，並顯示核銷時間和對象；送出去一直沒用的，可以按「作廢」。同頁還有直播通關密語、簽約夥伴分潤和心得審核。",
      ],
    },
    {
      tab: "reports",
      label: "報告設定",
      title: "報告設定：找舊報告、檢查環境",
      body: [
        "這頁放客戶看過的歷史單頁簡報，最新的在最上面。每一份都可以按「預覽簡報」再看一次，或按「下載 HTML」存下來傳給客戶。",
        "最常用的一件事：客戶回頭問「上次那份報告」，來這裡找同一份，直接再傳一次。下面還有雲端環境檢查和手機安裝成全螢幕 App 的說明。",
      ],
    },
  ];

  let geoAdminTourIndex = 0;
  let geoAdminTourAutoShown = false;
  let geoAdminTourLastFocus = null;

  function geoAdminTourStorageGet(key) {
    try {
      const storage = window.localStorage;
      if (!storage) return null;
      return storage.getItem(key);
    } catch {
      return null;
    }
  }

  function geoAdminTourStorageSet(key, value) {
    try {
      const storage = window.localStorage;
      if (!storage) return;
      storage.setItem(key, value);
    } catch {
      // 無痕模式或瀏覽器封鎖儲存時不影響教學，只是下次進來會再自動顯示。
    }
  }

  function geoAdminTourVisibleSteps() {
    const isPartner = document.body.classList.contains("role-partner");
    // 夥伴只看得到手機健檢／PK 工作區，其餘分頁不給他看。
    return isPartner ? GEO_TOUR_STEPS.filter((step) => step.tab === "audit") : GEO_TOUR_STEPS.slice();
  }

  function geoAdminTourHighlight(tab) {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("is-tour-highlight", Boolean(tab) && btn.getAttribute("data-tab") === tab);
    });
  }

  function geoAdminTourRender() {
    const steps = geoAdminTourVisibleSteps();
    if (steps.length === 0) return;
    if (geoAdminTourIndex > steps.length - 1) geoAdminTourIndex = steps.length - 1;
    if (geoAdminTourIndex < 0) geoAdminTourIndex = 0;
    const step = steps[geoAdminTourIndex];

    // 每步自動切到對應分頁，並把底部那顆按鈕框亮。
    switchTab(step.tab);
    geoAdminTourHighlight(step.tab);

    const countEl = document.getElementById("geo-tour-step-count");
    const titleEl = document.getElementById("geo-tour-title");
    const bodyEl = document.getElementById("geo-tour-body");
    const prevBtn = document.getElementById("geo-tour-prev");
    const nextBtn = document.getElementById("geo-tour-next");
    const skipBtn = document.getElementById("geo-tour-skip");
    if (!titleEl || !bodyEl) return;

    if (countEl) countEl.textContent = `第 ${geoAdminTourIndex + 1} 步／共 ${steps.length} 步`;
    titleEl.textContent = step.title;
    const paragraphs =
      document.body.classList.contains("role-partner") && Array.isArray(step.partnerBody)
        ? step.partnerBody
        : step.body;
    bodyEl.textContent = "";
    for (const paragraph of paragraphs) {
      const p = document.createElement("p");
      p.textContent = paragraph;
      bodyEl.appendChild(p);
    }
    if (prevBtn) prevBtn.disabled = geoAdminTourIndex === 0;
    if (nextBtn) nextBtn.textContent = geoAdminTourIndex === steps.length - 1 ? "開始使用" : "下一步";
    if (skipBtn) skipBtn.hidden = geoAdminTourIndex === steps.length - 1;
  }

  function geoAdminTourOpen() {
    const dialog = document.getElementById("geo-tour");
    if (!dialog) return;
    geoAdminTourIndex = 0;
    geoAdminTourLastFocus = document.activeElement;
    dialog.hidden = false;
    document.body.classList.add("tour-open");
    geoAdminTourRender();
    const nextBtn = document.getElementById("geo-tour-next");
    if (nextBtn && typeof nextBtn.focus === "function") {
      nextBtn.focus({ preventScroll: true });
    }
  }

  function geoAdminTourClose({ seen = true } = {}) {
    const dialog = document.getElementById("geo-tour");
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true;
    document.body.classList.remove("tour-open");
    geoAdminTourHighlight("");
    if (seen) geoAdminTourStorageSet(GEO_TOUR_STORAGE_KEY, "1");
    if (geoAdminTourLastFocus && typeof geoAdminTourLastFocus.focus === "function") {
      geoAdminTourLastFocus.focus({ preventScroll: true });
    }
    geoAdminTourLastFocus = null;
  }

  function geoAdminTourNext() {
    const steps = geoAdminTourVisibleSteps();
    if (geoAdminTourIndex >= steps.length - 1) {
      geoAdminTourClose();
      showToast("教學看完了，祝你使用順利！");
      return;
    }
    geoAdminTourIndex += 1;
    geoAdminTourRender();
  }

  function geoAdminTourPrev() {
    if (geoAdminTourIndex <= 0) return;
    geoAdminTourIndex -= 1;
    geoAdminTourRender();
  }

  function geoAdminTourMaybeAutoStart() {
    if (geoAdminTourAutoShown) return;
    geoAdminTourAutoShown = true;
    if (geoAdminTourStorageGet(GEO_TOUR_STORAGE_KEY) === "1") return;
    const appView = document.getElementById("app-view");
    if (appView && appView.hidden) return;
    geoAdminTourOpen();
  }

  function geoAdminTourBind() {
    const openBtn = document.getElementById("tour-open-btn");
    if (openBtn) openBtn.addEventListener("click", geoAdminTourOpen);
    const prevBtn = document.getElementById("geo-tour-prev");
    if (prevBtn) prevBtn.addEventListener("click", geoAdminTourPrev);
    const nextBtn = document.getElementById("geo-tour-next");
    if (nextBtn) nextBtn.addEventListener("click", geoAdminTourNext);
    const skipBtn = document.getElementById("geo-tour-skip");
    if (skipBtn) skipBtn.addEventListener("click", () => geoAdminTourClose());
    document.addEventListener("keydown", (evt) => {
      const dialog = document.getElementById("geo-tour");
      if (!dialog || dialog.hidden) return;
      if (evt.key === "Escape") {
        evt.preventDefault();
        geoAdminTourClose();
      }
    });
  }

  geoAdminTourBind();
  /* GEO-ADMIN-TOUR-END */

  // 啟動檢查：呼叫 /api/admin/session（固定 HTTP 200，確保未登入時 0 console error）
  async function bootstrap() {
    bindAdminPointsEvents();
    bindAdminPayEvents();
    renderPricingCalculator();
    renderPostLivePreview();
    renderVipDeliveryPreview();
    const res = await apiFetch("/api/admin/session", { method: "GET" });
    state.partnerEnabled = Boolean(res.data?.partner_enabled);
    if (res.ok && res.data?.authenticated) {
      if (res.data.role === "partner") {
        await loadPartnerWorkspace();
      } else {
        await loadOverview();
      }
    } else {
      showLoginView(res.data?.password_configured !== false, state.partnerEnabled);
    }
  }

  bootstrap();
})();
