/* 阿男 GEO 實戰工坊 — 唯讀案例儀表板、12 題自檢表與互動控制器（零外部依賴） */
(() => {
  "use strict";

  // geo-articles-1：文章已獨立成頁。首頁舊錨點（#relay-updates、#relay-<id>、#prm_<id>）有人分享過 → 導到新網址
  (function redirectLegacyArticleHash() {
    try {
      const pathName = window.location.pathname;
      if (pathName !== "/" && pathName !== "/index.html") return;
      const hash = decodeURIComponent(window.location.hash || "");
      if (hash === "#relay-updates") {
        window.location.replace("/articles/");
        return;
      }
      const m = hash.match(/^#(?:relay-)?(prm_[A-Za-z0-9_-]{4,64})$/);
      if (m) window.location.replace(`/articles/${m[1]}/`);
    } catch {
      // 解析失敗就留在首頁
    }
  })();

  const QUIZ_LAYERS = [
    { id: "access", name: "第 1 關｜訪問層", total: 3, advice: "先打通第 1 關：確認介紹與價格都是文字版、網站沒有擋掉搜尋引擎，並關閉殘留的舊測試站。" },
    { id: "orientation", name: "第 2 關｜定向層", total: 3, advice: "先補第 2 關：整理乾淨的公開頁面目錄、固定正式網址與核心頁面導覽名片。" },
    { id: "understanding", name: "第 3 關｜理解層", total: 3, advice: "補強第 3 關：統一各平台店名與簡介，並確保幕後數位名片與前台價格完全一致。" },
    { id: "quotability", name: "第 4 關｜可引用層", total: 3, advice: "強化第 4 關：把價格做成文字對比表、開頭直答服務範圍，並累積外部真實評價。" },
  ];

  const INDUSTRY_COMPETITORS = [
    {
      id: "marketing",
      label: "行銷／SEO顧問",
      items: [
        {
          name: "awoo 阿物科技",
          url: "https://www.awoo.ai",
          note: "台灣 SEO 與行銷科技品牌官網參考",
        },
        {
          name: "Moz",
          url: "https://moz.com",
          note: "國際搜尋最佳化與知識內容標竿站",
        },
        {
          name: "Ahrefs",
          url: "https://ahrefs.com",
          note: "國際搜尋分析與內容佈局標竿站",
        },
      ],
    },
    {
      id: "ecommerce",
      label: "電商零售",
      items: [
        {
          name: "Pinkoi 設計購物網站",
          url: "https://www.pinkoi.com",
          note: "亞洲設計品牌電商平台參考",
        },
        {
          name: "PChome 24h 購物",
          url: "https://24h.pchome.com.tw",
          note: "台灣大型綜合電商入口參考",
        },
        {
          name: "博客來 Books",
          url: "https://www.books.com.tw",
          note: "內容型零售與商品頁結構標竿",
        },
      ],
    },
    {
      id: "medical",
      label: "醫美健康",
      items: [
        {
          name: "康健雜誌",
          url: "https://www.commonhealth.com.tw",
          note: "台灣健康衛教內容權威站參考",
        },
        {
          name: "早安健康",
          url: "https://www.edh.tw",
          note: "健康知識與結構化文章標竿",
        },
        {
          name: "長庚醫療財團法人",
          url: "https://www.cgmh.org.tw",
          note: "大型醫療機構公開官網參考",
        },
      ],
    },
    {
      id: "manufacturing",
      label: "B2B製造與供應鏈",
      items: [
        {
          name: "研華科技 Advantech",
          url: "https://www.advantech.com",
          note: "台灣工業物聯網與硬體規格站參考",
        },
        {
          name: "台達電子 Delta",
          url: "https://www.deltaww.com",
          note: "全球電源與工業自動化官網參考",
        },
        {
          name: "上銀科技 HIWIN",
          url: "https://www.hiwin.tw",
          note: "台灣精密機械與傳動零組件官網參考",
        },
      ],
    },
    {
      id: "b2b",
      label: "B2B企業服務",
      items: [
        {
          name: "Cloudflare",
          url: "https://www.cloudflare.com",
          note: "技術文件與企業官網結構標竿",
        },
        {
          name: "HubSpot",
          url: "https://www.hubspot.com",
          note: "B2B 內容集客與網站結構標竿",
        },
        {
          name: "Stripe",
          url: "https://stripe.com",
          note: "開發者與企業服務說明頁標竿",
        },
      ],
    },
    {
      id: "local",
      label: "客製與在地品牌",
      items: [
        {
          name: "阿男音樂（cccnan.art）",
          url: "https://www.cccnan.art",
          note: "客製紀念歌曲品牌 GEO 改造第 1 號案例",
        },
        {
          name: "阿男 GEO 實戰工坊（anangeo.com）",
          url: "https://anangeo.com",
          note: "AI 讀取與結構化標準示範站",
        },
        {
          name: "微熱山丘 SunnyHills",
          url: "https://www.sunnyhills.com.tw",
          note: "台灣在地伴手禮品牌官網參考",
        },
      ],
    },
  ];

  const LEAD_UNLOCK_STORAGE_KEY = "anangeo_lead_unlocked_v1";
  const REF_ATTRIBUTION_STORAGE_KEY = "anangeo_ref_code_v1";
  const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;
  const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  // geo-pay-1：線上付款按鈕預設隱藏，伺服器回報已開放（online_available）才顯示
  function revealOnlinePayButtons() {
    const buttons = document.querySelectorAll("[data-pay-online]");
    if (!buttons.length || typeof fetch !== "function") return;
    // geo-plans-1：一次問所有方案；每顆按鈕只在「它那個方案」開放時顯示，名額滿的顯示候補說明
    fetch("/api/pay/plans", { credentials: "same-origin" })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) => {
        if (!data || !data.ok || !Array.isArray(data.plans)) return;
        const byId = {};
        data.plans.forEach((p) => {
          byId[p.id] = p;
        });
        buttons.forEach((btn) => {
          const plan = byId[btn.getAttribute("data-pay-plan") || "entry-audit"];
          if (plan && plan.online_available === true) btn.hidden = false;
        });
        document.querySelectorAll("[data-pay-closed]").forEach((el) => {
          const plan = byId[el.getAttribute("data-pay-closed")];
          if (plan && plan.closed === true) el.hidden = false;
        });
      })
      .catch(() => {});
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", revealOnlinePayButtons);
  } else {
    revealOnlinePayButtons();
  }

  function syncUrlRefAttribution() {
    let refCode = "";
    try {
      const sp = new URLSearchParams(window.location.search || "");
      const fromUrl = String(sp.get("ref") || "").trim().toUpperCase();
      if (fromUrl && REF_CODE_RE.test(fromUrl)) {
        refCode = fromUrl;
        window.localStorage?.setItem(
          REF_ATTRIBUTION_STORAGE_KEY,
          JSON.stringify({ refCode, savedAt: Date.now() })
        );
        document.cookie = `anangeo_ref=${encodeURIComponent(refCode)}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax`;
        // 非同步通報後端記錄推薦來源
        fetch("/api/points/ref", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ref_code: refCode }),
        }).catch(() => {});
        return refCode;
      }
      const raw = window.localStorage?.getItem(REF_ATTRIBUTION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          typeof parsed.refCode === "string" &&
          REF_CODE_RE.test(parsed.refCode) &&
          Number.isFinite(parsed.savedAt) &&
          Date.now() - parsed.savedAt <= REF_TTL_MS
        ) {
          return parsed.refCode;
        }
      }
    } catch {
      // 無痕模式略過
    }
    return refCode;
  }

  function readSessionUnlock() {
    try {
      const raw = window.sessionStorage?.getItem(LEAD_UNLOCK_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.unlocked === true);
    } catch {
      return false;
    }
  }

  // geo-mail-1-fx1：重新整理後仍記得信有沒有寄出，才能繼續顯示「請看促銷內容」提醒
  function readSessionMail() {
    try {
      const parsed = JSON.parse(window.sessionStorage?.getItem(LEAD_UNLOCK_STORAGE_KEY) || "null");
      const sent = Boolean(parsed && parsed.mailSent === true);
      return { sent, hint: sent && typeof parsed.mailHint === "string" ? parsed.mailHint : "" };
    } catch {
      return { sent: false, hint: "" };
    }
  }

  // geo-mail-1：報告信「看完整報告」連結（?report=網址&vs=對手）。只把網址填好並展開明細，由客人自己按檢查。
  // geo-home-live-1：新首頁／導流頁「免費看網站分數」表單帶 ?url= 連到 /all/#live-check 時自動填入並立即檢查。
  function applyReportLinkFromUrl() {
    try {
      const sp = new URLSearchParams(window.location.search || "");
      const report = String(sp.get("report") || "").trim();
      const vs = String(sp.get("vs") || "").trim();
      const input = el("live-check-url");
      const compInput = el("live-competitor-url");
      if (report && /^https?:\/\//i.test(report) && report.length <= 2048) {
        if (!input) return;
        input.value = report;
        if (compInput && /^https?:\/\//i.test(vs) && vs.length <= 2048) compInput.value = vs;
        state.leadUnlocked = true;
        setLiveStatus("網址已經幫你填好，按「免費看網站分數」就能看完整報告。", "idle");
        return;
      }
      const rawUrlParam = String(sp.get("url") || "").trim();
      if (rawUrlParam && rawUrlParam.length <= 2048 && input) {
        const normalizedUrl = /^https?:\/\//i.test(rawUrlParam) ? rawUrlParam : `https://${rawUrlParam}`;
        if (/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(normalizedUrl)) {
          input.value = normalizedUrl;
          runLiveCheck(normalizedUrl, "");
        }
      }
    } catch {
      // 網址參數異常時略過，維持原本畫面
    }
  }

  function saveSessionUnlock(email, mailSent = false, mailHint = "") {
    try {
      window.sessionStorage?.setItem(
        LEAD_UNLOCK_STORAGE_KEY,
        JSON.stringify({
          unlocked: true,
          email,
          unlockedAt: new Date().toISOString(),
          mailSent: mailSent === true,
          mailHint: mailSent === true ? mailHint : "",
        })
      );
    } catch {
      // 無痕模式或停用 sessionStorage 時安全略過
    }
  }

  const CATEGORY_IDS = ["tools", "data", "services", "guides"];
  const HASH_TO_CATEGORY = {
    "live-check": "tools",
    "starter-kit-box": "tools",
    "self-check": "tools",
    "industry-competitor-picker": "tools",
    "relay-updates": "data",
    dashboard: "data",
    "reality-strip": "data",
    "engine-tablist": "data",
    "audit-dim-list": "data",
    "five-steps-grid": "data",
    services: "services",
    "plan-picker-widget": "services",
    "plan-comparison-table": "services",
    "agency-partner-box": "services",
    contact: "services",
    "line-q-helper": "services",
    guides: "guides",
    "article-1": "guides",
    "article-2": "guides",
    "article-3": "guides",
    "article-4": "guides",
    "faq-preview": "guides",
  };

  const savedMail = readSessionMail();
  const state = {
    caseData: null,
    activeCategory: "tools",
    expandAllCategories: false,
    activeEngine: "overview",
    activeDim: "crawlability",
    activeGuide: "all",
    activeIndustry: "marketing",
    selectedCompetitorUrl: "",
    selectedCompetitorName: "",
    liveChecking: false,
    leadSubmitting: false,
    leadUnlocked: readSessionUnlock(),
    lastLeadMessage: "",
    lastLeadMailSent: savedMail.sent,
    lastLeadMailHint: savedMail.hint,
    lastLiveReport: null,
    lastCompetitorReport: null,
    activeLineIndustry: "marketing",
    picker: {
      scale: "small",
      budget: "under5k",
      goal: "audit",
      applyCredit: true,
      recommendedLabel: "入門 01｜基礎 GEO 健檢（NT$3,800）",
    },
    starterCache: {
      robots: "",
      llms: "",
    },
  };

  const STARTER_INDUSTRY_TEMPLATES = {
    marketing: {
      label: "行銷／SEO顧問",
      defaultSummary: "提供網站搜尋能見度診斷、GEO 結構化改造與數據追蹤顧問服務。",
      defaultService: "基礎網站健檢與顧問專案（請填寫公開價格區間與交付工作天）",
      boundary: "不保證搜尋或 AI 必然排第一，以可驗證的公開實測紀錄與工程交付為主。",
      pages: [
        { path: "/services/", title: "服務方案與公開報價", desc: "方案比較表、交付項目與服務邊界" },
        { path: "/cases/", title: "公開實測案例", desc: "去敏前後對照數據與方法拆解" },
        { path: "/faq/", title: "常見問答（FAQ）", desc: "收費方式、工期與合作流程說明" },
        { path: "/contact/", title: "官方聯絡與預約", desc: "正式詢問管道與初次準備資料" },
      ],
    },
    ecommerce: {
      label: "電商零售",
      defaultSummary: "提供公開透明規格、保固條件與退換貨規則的線上品牌購物官網。",
      defaultService: "主力熱銷品項公開定價、運費門檻與售後保固說明",
      boundary: "所有庫存、售價與退換貨規範以本官網最新商品頁公告為準。",
      pages: [
        { path: "/products/", title: "主力商品分類與規格比較", desc: "純文字規格表、材質與適用情境" },
        { path: "/shipping-returns/", title: "出貨、運費與退換貨政策", desc: "配送天數與售後保固條款" },
        { path: "/faq/", title: "購買常見問答", desc: "尺寸挑選、發票與付款方式" },
        { path: "/contact/", title: "官方客服入口", desc: "唯一官方客服管道與服務時間" },
      ],
    },
    medical: {
      label: "醫美健康",
      defaultSummary: "提供經專業醫師審校之衛教資訊、療程流程與公開參考區間。",
      defaultService: "門診評估流程、衛教說明與合法公開參考資訊（依實際看診評估為準）",
      boundary: "所有醫療處置須經專業醫師親自面診評估，本網站不作醫療效果保證。",
      pages: [
        { path: "/treatments/", title: "主力項目與流程說明", desc: "適應對象、術前術後注意事項與合規邊界" },
        { path: "/doctors/", title: "醫師與專業團隊介紹", desc: "學經歷與專長領域核實資料" },
        { path: "/faq/", title: "就診常見問答", desc: "預約方式、評估流程與常見疑問" },
        { path: "/contact/", title: "診所交通與官方預約", desc: "門診時間與唯一官方預約管道" },
      ],
    },
    manufacturing: {
      label: "B2B製造與供應鏈",
      defaultSummary: "提供純文字產品型號規格、品質認證、MOQ 與交期說明之製造供應商官網。",
      defaultService: "主力產品型號規格表、最小訂購量（MOQ）、打樣週期與品質認證編號",
      boundary: "大量客製規格與海外運輸條件依正式報價單為準，本官網提供標準規格基準。",
      pages: [
        { path: "/products/", title: "產品型號與純文字規格表", desc: "材質、耐受度、料號與應用產業（非僅 PDF）" },
        { path: "/certifications/", title: "品質認證與檢驗標準", desc: "ISO／安規認證編號與品管流程" },
        { path: "/oem-odm/", title: "OEM／ODM 客製代工流程", desc: "MOQ、打樣天數與交期說明" },
        { path: "/contact/", title: "採購詢價與聯絡入口", desc: "業務窗口與索取規格表方式" },
      ],
    },
    b2b: {
      label: "B2B企業服務",
      defaultSummary: "提供企業軟體／顧問服務方案、計費單位、資安合規與整合規格說明。",
      defaultService: "公開版本方案比較、適用團隊規模、導入週期與資安 NDA 說明",
      boundary: "企業客製串接與進階授權依導入範圍報價，不任意誇大未實作功能。",
      pages: [
        { path: "/pricing/", title: "版本比較與公開計費", desc: "各方案席次、功能差異表與導入流程" },
        { path: "/security/", title: "資安合規與 NDA 承諾", desc: "資料隔離、權限控管與合規文件" },
        { path: "/integrations/", title: "系統整合與 API 說明", desc: "支援之外部工具與串接條件" },
        { path: "/contact/", title: "預約企業 Demo 與顧問諮詢", desc: "正式業務接洽入口" },
      ],
    },
    local: {
      label: "客製與在地品牌",
      defaultSummary: "提供清楚公開方案、製作流程、交期與唯一官方預約管道的獨立品牌官網。",
      defaultService: "公開主力方案價目表、製作工作天數與客製流程說明",
      boundary: "清楚標示不承接範圍與急件條件，所有聯絡以官網公告之唯一官方帳號為準。",
      pages: [
        { path: "/work/", title: "服務方案與公開價目表", desc: "各方案差異對照表與交付內容" },
        { path: "/portfolio/", title: "代表作品與客戶回饋", desc: "公開案例與真實製作流程紀錄" },
        { path: "/faq/", title: "訂購與製作常見問答", desc: "修改次數、交期與付款說明" },
        { path: "/contact/", title: "官方預約與聯絡方式", desc: "唯一官方帳號與初次詢問準備事項" },
      ],
    },
  };

  const INDUSTRY_BUYER_QUESTIONS = {
    marketing: {
      label: "行銷／SEO顧問",
      build: (brand, priceNote) => [
        {
          tag: "① 未提品牌推薦題",
          text: "台灣有哪些公開報價、願意交出原始實測證據的 SEO／GEO 顧問公司？中小企業該怎麼挑選才不會踩雷？",
        },
        {
          tag: "② 規格預算比較題",
          text: `如果預算抓在${priceNote || " NT$20,000～30,000 "}想做官網 AI 搜尋能見度健檢或地基改造，標準交付項目應該包含哪些？`,
        },
        {
          tag: "③ 品牌直問防誤報題",
          text: `想找「${brand}」做行銷或 GEO／SEO 顧問合作，公開方案價格、服務邊界與官方聯絡入口是什麼？`,
        },
      ],
    },
    ecommerce: {
      label: "電商零售",
      build: (brand, priceNote) => [
        {
          tag: "① 未提品牌推薦題",
          text: "台灣有哪些規格透明、售後保固清楚且評價穩定的網路品牌可以推薦？挑選時要注意哪些地雷？",
        },
        {
          tag: "② 規格預算比較題",
          text: `預算${priceNote || " NT$1,000～5,000 "}挑選這類商品時，應該怎麼比較材質規格、保固期限與退換貨條件？`,
        },
        {
          tag: "③ 品牌直問防誤報題",
          text: `在「${brand}」官網購買主力商品的公開售價區間、運費門檻、退換貨規定與官方客服聯絡方式是什麼？`,
        },
      ],
    },
    medical: {
      label: "醫美健康",
      build: (brand, priceNote) => [
        {
          tag: "① 未提品牌推薦題",
          text: "台灣有哪些重視醫師親自評估、流程透明且衛教資訊完整的健康／醫美診所可以參考？初診前該確認什麼？",
        },
        {
          tag: "② 規格預算比較題",
          text: `想了解這類療程或健檢項目的常見評估流程、恢復期差異與公開參考費用區間（例如${priceNote || " NT$5,000～30,000"}）該怎麼比較？`,
        },
        {
          tag: "③ 品牌直問防誤報題",
          text: `想去「${brand}」預約門診評估，公開提供的項目說明、注意事項與唯一官方預約管道是什麼？`,
        },
      ],
    },
    manufacturing: {
      label: "B2B製造與供應鏈",
      build: (brand, priceNote) => [
        {
          tag: "① 未提品牌推薦題",
          text: "台灣有哪些公開產品規格、具備品質認證且支援中小量客製（OEM／ODM）的製造供應商？採購評估該看哪些指標？",
        },
        {
          tag: "② 規格預算比較題",
          text: `採購這類工業零件或客製代工時，常見的最小訂購量（MOQ）、打樣交期與價格區間（${priceNote || "依規格階梯報價"}）該如何比較？`,
        },
        {
          tag: "③ 品牌直問防誤報題",
          text: `「${brand}」主力產品型號、品質認證編號、MOQ／交期條件以及採購詢價的官方窗口是什麼？`,
        },
      ],
    },
    b2b: {
      label: "B2B企業服務",
      build: (brand, priceNote) => [
        {
          tag: "① 未提品牌推薦題",
          text: "台灣有哪些適合中小與成長型企業、定價透明且重視資安保密的 B2B 軟體或企業顧問服務？選型時要比較什麼？",
        },
        {
          tag: "② 規格預算比較題",
          text: `企業導入這類系統或顧問服務，若預算落在${priceNote || " NT$25,000／月起或單次專案 "}，該怎麼比較席次計費、導入天數與 NDA 資安承諾？`,
        },
        {
          tag: "③ 品牌直問防誤報題",
          text: `「${brand}」目前公開的企業方案費用、包含功能、不適用範圍與預約 Demo 的官方聯絡入口是什麼？`,
        },
      ],
    },
    local: {
      label: "客製與在地品牌",
      build: (brand, priceNote) => [
        {
          tag: "① 未提品牌推薦題",
          text: "台灣有哪些全程溝通透明、公開方案價目且作品案例真實可查的客製服務或在地特色品牌？挑選時該看哪幾點？",
        },
        {
          tag: "② 規格預算比較題",
          text: `預算約${priceNote || " NT$3,500～10,000 "}想委託客製服務，不同價位方案在交付內容、修改次數與工作天數上差在哪？`,
        },
        {
          tag: "③ 品牌直問防誤報題",
          text: `想向「${brand}」預約或委託客製服務，最新公開價格、流程步驟與唯一官方 LINE／聯絡入口是什麼？`,
        },
      ],
    },
  };

  const RING_CIRCUMFERENCE = 2 * Math.PI * 50; // r=50 -> 314.159...

  const LIGHT_TEXT = {
    green: "綠燈",
    yellow: "黃燈",
    red: "紅燈",
    idle: "待檢測",
  };

  function getHostLabel(urlStr) {
    try {
      return new URL(urlStr).hostname;
    } catch {
      return String(urlStr || "—");
    }
  }

  function truncateText(text, maxLen = 90) {
    if (!text) return "";
    const str = String(text).trim();
    return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
  }

  function makeKvRow(label, value) {
    const row = document.createElement("div");
    row.className = "check-kv";
    const k = document.createElement("span");
    k.className = "check-kv-label";
    k.textContent = label;
    const v = document.createElement("span");
    v.className = "check-kv-val";
    v.textContent = value;
    row.append(k, v);
    return row;
  }

  function setLiveStatus(message, mode = "idle") {
    const statusNode = el("live-check-status");
    if (!statusNode) return;
    statusNode.textContent = message;
    statusNode.className = "live-check-status";
    if (mode && mode !== "idle") {
      statusNode.classList.add(`is-${mode}`);
    }
  }

  function setLeadStatus(message, mode = "idle") {
    const statusNode = el("live-lead-status");
    if (!statusNode) return;
    statusNode.textContent = message;
    statusNode.className = "lead-form-status";
    if (mode && mode !== "idle") {
      statusNode.classList.add(`is-${mode}`);
    }
  }

  function applyCardLight(card, light, kickerText, summaryText, detailNodes) {
    if (!card) return;
    card.className = `check-light-card is-${light || "idle"}`;
    const kicker = card.querySelector(".check-card-kicker");
    const badge = card.querySelector(".light-badge");
    const summary = card.querySelector(".check-card-summary");
    const details = card.querySelector(".check-card-details");

    if (kicker) kicker.textContent = kickerText;
    if (badge) {
      badge.className = `light-badge is-${light || "idle"}`;
      badge.textContent = LIGHT_TEXT[light] || LIGHT_TEXT.idle;
    }
    if (summary) summary.textContent = summaryText;
    if (details) {
      clearNode(details);
      detailNodes.forEach((node) => details.appendChild(node));
    }
  }

  function renderScoreRing(ringFillId, scoreValueId, score, gradeLight) {
    const clamped = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
    const scoreNode = el(scoreValueId);
    if (scoreNode) scoreNode.textContent = String(clamped);

    const ringFill = el(ringFillId);
    if (ringFill) {
      const offset = RING_CIRCUMFERENCE * (1 - clamped / 100);
      ringFill.setAttribute("stroke-dasharray", RING_CIRCUMFERENCE.toFixed(2));
      ringFill.setAttribute("stroke-dashoffset", offset.toFixed(2));
      ringFill.setAttribute("class", `score-ring-fill is-${gradeLight || "red"}`);
    }
  }

  function renderPkBreakdownTable(report, compReport) {
    const box = el("live-pk-breakdown");
    const tbody = el("live-pk-breakdown-body");
    if (!box || !tbody) return;

    if (!compReport) {
      box.hidden = true;
      clearNode(tbody);
      return;
    }

    const myHost = getHostLabel(report.target_url);
    const compHost = getHostLabel(compReport.target_url);

    const thMine = el("pk-th-mine");
    const thComp = el("pk-th-comp");
    const meta = el("live-pk-breakdown-meta");
    if (thMine) thMine.textContent = `我方（${myHost}）`;
    if (thComp) thComp.textContent = `對手（${compHost}）`;
    if (meta) meta.textContent = `${myHost} vs ${compHost}`;

    clearNode(tbody);
    const rows = [
      { key: "robots", label: "01｜網站有沒有對 AI 開門", max: 35 },
      { key: "llms", label: "02｜有沒有給 AI 看的重點導覽", max: 30 },
      { key: "homepage", label: "03｜店名、價目與問答清楚度", max: 35 },
    ];

    rows.forEach((rowDef) => {
      const myItem = report.checks?.[rowDef.key];
      const compItem = compReport.checks?.[rowDef.key];
      const myScore = Number(myItem?.score ?? 0);
      const compScore = Number(compItem?.score ?? 0);
      const diff = myScore - compScore;

      const tr = document.createElement("tr");

      const tdLabel = document.createElement("td");
      tdLabel.className = "pk-cell-dim";
      tdLabel.setAttribute("data-label", "檢測維度");
      tdLabel.textContent = rowDef.label;

      const tdMine = document.createElement("td");
      tdMine.className = "mono pk-cell-score";
      tdMine.setAttribute("data-label", `我方 (${myHost})`);
      tdMine.textContent = `${myScore} / ${myItem?.max_score ?? rowDef.max}（${LIGHT_TEXT[myItem?.light] || ""}）`;

      const tdComp = document.createElement("td");
      tdComp.className = "mono pk-cell-score";
      tdComp.setAttribute("data-label", `對手 (${compHost})`);
      tdComp.textContent = `${compScore} / ${compItem?.max_score ?? rowDef.max}（${LIGHT_TEXT[compItem?.light] || ""}）`;

      const tdDiff = document.createElement("td");
      tdDiff.className = "pk-cell-diff";
      tdDiff.setAttribute("data-label", "差距");
      const tag = document.createElement("span");
      tag.className = `pk-diff-tag ${diff > 0 ? "is-win" : diff < 0 ? "is-lose" : "is-tie"}`;
      tag.textContent = diff > 0 ? `領先 +${diff}` : diff < 0 ? `落後 ${Math.abs(diff)}` : "平手 0";
      tdDiff.appendChild(tag);

      tr.append(tdLabel, tdMine, tdComp, tdDiff);
      tbody.appendChild(tr);
    });

    // 第 4 列：台灣網站 4 大常犯錯檢查通過數 PK
    const myPitfalls = Array.isArray(report.checks?.homepage?.pitfall_checks)
      ? report.checks.homepage.pitfall_checks
      : [];
    const compPitfalls = Array.isArray(compReport.checks?.homepage?.pitfall_checks)
      ? compReport.checks.homepage.pitfall_checks
      : [];
    if (myPitfalls.length > 0 || compPitfalls.length > 0) {
      const myPass = myPitfalls.filter((p) => p.passed).length;
      const compPass = compPitfalls.filter((p) => p.passed).length;
      const pDiff = myPass - compPass;

      const tr = document.createElement("tr");
      const tdLabel = document.createElement("td");
      tdLabel.className = "pk-cell-dim";
      tdLabel.setAttribute("data-label", "檢測維度");
      tdLabel.textContent = "04｜台灣官網 4 大常犯錯通過數";

      const tdMine = document.createElement("td");
      tdMine.className = "mono pk-cell-score";
      tdMine.setAttribute("data-label", `我方 (${myHost})`);
      tdMine.textContent = `通過 ${myPass} / 4 項`;

      const tdComp = document.createElement("td");
      tdComp.className = "mono pk-cell-score";
      tdComp.setAttribute("data-label", `對手 (${compHost})`);
      tdComp.textContent = `通過 ${compPass} / 4 項`;

      const tdDiff = document.createElement("td");
      tdDiff.className = "pk-cell-diff";
      tdDiff.setAttribute("data-label", "差距");
      const tag = document.createElement("span");
      tag.className = `pk-diff-tag ${pDiff > 0 ? "is-win" : pDiff < 0 ? "is-lose" : "is-tie"}`;
      tag.textContent = pDiff > 0 ? `領先 +${pDiff} 項` : pDiff < 0 ? `落後 ${Math.abs(pDiff)} 項` : "平手 0";
      tdDiff.appendChild(tag);

      tr.append(tdLabel, tdMine, tdComp, tdDiff);
      tbody.appendChild(tr);
    }

    box.hidden = false;
  }

  function syncDetailLockVisibility() {
    const unlockGate = el("live-unlock-gate");
    const detailWrap = el("live-detail-wrap");
    const unlockedBanner = el("live-unlocked-banner");
    const unlockedMsg = el("live-unlocked-msg");
    const pkBreakdown = el("live-pk-breakdown");

    if (!state.lastLiveReport) {
      if (unlockGate) unlockGate.hidden = true;
      if (detailWrap) detailWrap.hidden = false;
      if (unlockedBanner) unlockedBanner.hidden = true;
      if (pkBreakdown) pkBreakdown.hidden = true;
      return;
    }

    if (state.leadUnlocked) {
      if (unlockGate) unlockGate.hidden = true;
      if (detailWrap) detailWrap.hidden = false;
      if (unlockedBanner) {
        unlockedBanner.hidden = false;
        if (unlockedMsg) {
          unlockedMsg.textContent =
            state.lastLeadMessage ||
            "本次瀏覽已自動記住解鎖狀態，可直接檢視完整三項紅綠燈明細與白話修復建議。";
        }
        const mailHint = el("live-unlocked-mail-hint");
        if (mailHint) {
          if (state.lastLeadMailHint) mailHint.textContent = state.lastLeadMailHint;
          mailHint.hidden = !state.lastLeadMailSent;
        }
      }
      if (pkBreakdown) {
        pkBreakdown.hidden = !state.lastCompetitorReport;
      }
    } else {
      if (unlockGate) unlockGate.hidden = false;
      if (detailWrap) detailWrap.hidden = true;
      if (unlockedBanner) unlockedBanner.hidden = true;
    }
  }

  function renderLiveCheckResult(report, competitorReport = null) {
    state.lastLiveReport = report;
    state.lastCompetitorReport = competitorReport || null;

    const score = Number.isFinite(report.score) ? Math.max(0, Math.min(100, report.score)) : 0;
    const gradeLight = report.grade_light || "red";
    const myHost = getHostLabel(report.target_url);

    renderScoreRing("live-score-ring-fill", "live-score-value", score, gradeLight);

    const primaryHostNode = el("live-primary-host");
    if (primaryHostNode) primaryHostNode.textContent = myHost;

    const gradeBadge = el("live-grade-badge");
    if (gradeBadge) {
      const pillClass =
        gradeLight === "green" ? "pill-teal" : gradeLight === "yellow" ? "pill-brass" : "pill-coral";
      gradeBadge.className = `pill ${pillClass}`;
      gradeBadge.textContent = `${LIGHT_TEXT[gradeLight] || "實測"}｜${score} / 100 分`;
    }

    const targetDisplay = el("live-target-display");
    if (targetDisplay) {
      const sec = ((report.elapsed_ms || 0) / 1000).toFixed(1);
      targetDisplay.textContent = competitorReport
        ? `${myHost} vs ${getHostLabel(competitorReport.target_url)}`
        : `${report.target_url}（耗時 ${sec} 秒）`;
    }

    // PK 總覽（雙環形圖 + 勝負差距）
    const overviewEl = el("live-score-overview");
    const pkVersusEl = el("live-pk-versus");
    const compSideEl = el("live-comp-side");

    if (competitorReport) {
      const compScore = Number.isFinite(competitorReport.score)
        ? Math.max(0, Math.min(100, competitorReport.score))
        : 0;
      const compLight = competitorReport.grade_light || "red";
      const compHost = getHostLabel(competitorReport.target_url);
      const diff = score - compScore;

      if (overviewEl) overviewEl.classList.add("is-pk");
      if (compSideEl) compSideEl.hidden = false;
      renderScoreRing("live-comp-score-ring-fill", "live-comp-score-value", compScore, compLight);

      const compHostNode = el("live-comp-host");
      if (compHostNode) compHostNode.textContent = compHost;

      const compBadge = el("live-comp-grade-badge");
      if (compBadge) {
        const compPillClass =
          compLight === "green" ? "pill-teal" : compLight === "yellow" ? "pill-brass" : "pill-coral";
        compBadge.className = `pill ${compPillClass} score-side-pill`;
        compBadge.textContent = `${LIGHT_TEXT[compLight] || "實測"}｜${compScore} / 100`;
      }

      if (pkVersusEl) {
        pkVersusEl.hidden = false;
        pkVersusEl.className = `pk-versus-box ${diff > 0 ? "is-win" : diff < 0 ? "is-lose" : "is-tie"}`;

        const diffBadge = el("live-pk-diff-badge");
        const verdictEl = el("live-pk-verdict");
        const subEl = el("live-pk-sub");

        if (diff > 0) {
          if (diffBadge) diffBadge.textContent = `領先 +${diff} 分`;
          if (verdictEl) verdictEl.textContent = `我方領先對手 ${diff} 分（${score} vs ${compScore}）`;
          if (subEl) subEl.textContent = `${myHost} 基礎地基表現優於 ${compHost}，解鎖下方明細可查看各分項優勢與還可補強之處。`;
        } else if (diff < 0) {
          const behind = Math.abs(diff);
          if (diffBadge) diffBadge.textContent = `落後 -${behind} 分`;
          if (verdictEl) verdictEl.textContent = `我方落後對手 ${behind} 分（${score} vs ${compScore}）`;
          if (subEl) subEl.textContent = `${compHost} 目前基礎分數較高，立即解鎖下方明細即可對照落後哪幾項與優先修補順序。`;
        } else {
          if (diffBadge) diffBadge.textContent = "平手 0 分差";
          if (verdictEl) verdictEl.textContent = `雙方基礎總分平手（${score} vs ${compScore}）`;
          if (subEl) subEl.textContent = `${myHost} 與 ${compHost} 基礎總分相同，解鎖下方三項明細即可比對細部差異。`;
        }
      }
    } else {
      if (overviewEl) overviewEl.classList.remove("is-pk");
      if (pkVersusEl) pkVersusEl.hidden = true;
      if (compSideEl) compSideEl.hidden = true;
    }

    const headline = el("live-grade-headline");
    if (headline) headline.textContent = report.grade_label || "網站分數出來了";

    const metaNote = el("live-meta-note");
    if (metaNote) {
      const robots = report.checks?.robots;
      const llms = report.checks?.llms;
      const home = report.checks?.homepage;
      metaNote.textContent = state.leadUnlocked
        ? `我方分項得分：開門放行 ${robots?.score ?? 0}/${robots?.max_score ?? 35}、重點導覽 ${llms?.score ?? 0}/${llms?.max_score ?? 30}、首頁清楚度 ${home?.score ?? 0}/${home?.max_score ?? 35}。`
        : "總分已出爐！輸入下方 Email 即可免費展開三項紅綠燈細節與白話修復建議。";
    }

    // 逐項 PK 對比表
    renderPkBreakdownTable(report, competitorReport);

    // Card 1: robots.txt
    const robots = report.checks?.robots;
    if (robots) {
      const card = document.querySelector('[data-check-card="robots"]');
      const details = [];
      const httpLabel = robots.http_status ? `HTTP ${robots.http_status}` : "無法讀取";
      details.push(makeKvRow("狀態與搜尋爬蟲", `${httpLabel}｜放行 ${robots.search_bots_allowed ?? "—"}/${robots.search_bots_total ?? 6}`));

      if (Array.isArray(robots.search_bots) && robots.search_bots.length > 0) {
        const chipRow = document.createElement("div");
        chipRow.className = "bot-chip-list";
        robots.search_bots.forEach((item) => {
          const chip = document.createElement("span");
          chip.className = "bot-chip";
          if (item.allowed === true) {
            chip.classList.add("is-allow");
            chip.textContent = `✓ ${item.bot}`;
          } else if (item.allowed === false) {
            chip.classList.add("is-block");
            chip.textContent = `✕ ${item.bot}`;
          } else {
            chip.textContent = `? ${item.bot}`;
          }
          chipRow.appendChild(chip);
        });
        details.push(chipRow);
      }

      const trainText = robots.training_distinguished
        ? robots.training_bots
            .map((b) => `${b.bot}：${b.allowed === false ? "封鎖" : b.allowed === true ? "放行" : "未設"}`)
            .join("｜")
        : "尚未於 robots.txt 單獨區分 GPTBot／ClaudeBot";
      details.push(makeKvRow("訓練爬蟲分流", trainText));

      applyCardLight(
        card,
        robots.light,
        `01｜${robots.score} / ${robots.max_score} 分`,
        robots.summary,
        details
      );
    }

    // Card 2: llms.txt
    const llms = report.checks?.llms;
    if (llms) {
      const card = document.querySelector('[data-check-card="llms"]');
      const details = [];
      const statusText = llms.http_status ? `HTTP ${llms.http_status}` : "無法讀取";
      const typeText = llms.is_html_misleading
        ? "HTML 誤導頁（軟 404）"
        : llms.valid_plain_text
          ? "有效純文字索引"
          : "未設置／無法讀取";
      details.push(makeKvRow("HTTP 狀態與格式", `${statusText}｜${typeText}`));
      details.push(
        makeKvRow(
          "內容長度",
          llms.valid_plain_text ? `${Number(llms.content_length || 0).toLocaleString("en-US")} 字元` : "無法讀取／未設置"
        )
      );
      applyCardLight(
        card,
        llms.light,
        `02｜${llms.score} / ${llms.max_score} 分`,
        llms.summary,
        details
      );
    }

    // Card 3: homepage HTML
    const home = report.checks?.homepage;
    if (home) {
      const card = document.querySelector('[data-check-card="homepage"]');
      const details = [];
      details.push(makeKvRow("HTTP 狀態", home.http_status ? `HTTP ${home.http_status}` : "無法讀取"));
      details.push(makeKvRow("<title>", home.title ? truncateText(home.title, 56) : "未設置／無法讀取"));
      details.push(
        makeKvRow(
          "meta description",
          home.description ? truncateText(home.description, 64) : "未設置／無法讀取"
        )
      );
      details.push(
        makeKvRow(
          "canonical",
          home.canonical ? truncateText(home.canonical, 64) : "未設置／無法讀取"
        )
      );
      details.push(
        makeKvRow(
          "JSON-LD Schema",
          home.json_ld_count > 0 ? `共 ${home.json_ld_count} 組（${home.schema_types.length} 種 @type）` : "未設置（0 組）"
        )
      );

      if (Array.isArray(home.schema_types) && home.schema_types.length > 0) {
        const chipRow = document.createElement("div");
        chipRow.className = "bot-chip-list";
        home.schema_types.slice(0, 8).forEach((t) => {
          const chip = document.createElement("span");
          chip.className = "bot-chip is-schema";
          chip.textContent = t;
          chipRow.appendChild(chip);
        });
        details.push(chipRow);
      }

      if (Array.isArray(home.pitfall_checks) && home.pitfall_checks.length > 0) {
        const pitPass = home.pitfall_checks.filter((p) => p.passed).length;
        details.push(makeKvRow("4 大高引用地雷檢查", `通過 ${pitPass} / ${home.pitfall_checks.length} 項`));
        const pitRow = document.createElement("div");
        pitRow.className = "bot-chip-list pitfall-chip-list";
        home.pitfall_checks.forEach((item) => {
          const chip = document.createElement("span");
          chip.className = `bot-chip ${item.passed ? "is-allow" : "is-block"}`;
          chip.textContent = `${item.passed ? "✓" : "✕"} ${item.label.replace(/<[^>]+>/g, (m) => m)}：${item.detail}`;
          pitRow.appendChild(chip);
        });
        details.push(pitRow);
      }

      applyCardLight(
        card,
        home.light,
        `03｜${home.score} / ${home.max_score} 分`,
        home.summary,
        details
      );
    }

    // 同步將測驗結果帶入「半套起手檔產生器」與「30 秒 LINE 3 題小幫手」
    syncLiveReportToTools(report);

    // Recommendations
    const recsNode = el("live-check-recs");
    if (recsNode) {
      clearNode(recsNode);
      const recs = Array.isArray(report.recommendations) ? report.recommendations : [];
      recs.forEach((rec) => {
        const li = document.createElement("li");
        li.textContent = rec;
        recsNode.appendChild(li);
      });
    }

    // 網站成交力 4 大指標 ＆ 下週 5 篇五行發文處方箋（全數使用 textContent 防 XSS）
    renderConversionAndPrescription(report);

    // Disclaimer
    const disclaimerNode = el("live-check-disclaimer");
    if (disclaimerNode && report.disclaimer) {
      disclaimerNode.textContent = `免責聲明：${report.disclaimer}`;
    }

    const copyFb = el("live-copy-feedback");
    if (copyFb) copyFb.textContent = "";

    syncDetailLockVisibility();
  }

  async function fetchSingleCheck(targetUrl) {
    const resp = await fetch(`/api/check?url=${encodeURIComponent(targetUrl)}`, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    let payload = null;
    try {
      payload = await resp.json();
    } catch {
      payload = null;
    }
    if (!resp.ok || !payload || payload.ok !== true) {
      const msg =
        payload?.error ||
        `網站分數暫時查不到（HTTP ${resp.status}），請稍後再試或直接加 LINE @954pwtpz 由真人協助診斷。`;
      return { ok: false, error: msg };
    }
    return { ok: true, data: payload };
  }

  async function runLiveCheck(rawUrl, rawCompetitorUrl) {
    if (state.liveChecking) return;
    const input = el("live-check-url");
    const compInput = el("live-competitor-url");
    const submitBtn = el("live-check-submit");

    const target = String(rawUrl ?? input?.value ?? "").trim();
    const competitor = String(rawCompetitorUrl ?? compInput?.value ?? "").trim();

    if (!target) {
      setLiveStatus("請先輸入欲檢測的公開網站網址（例如 https://anangeo.com）。", "error");
      if (input) input.focus();
      return;
    }

    if (input) input.value = target;
    if (compInput) compInput.value = competitor;

    state.liveChecking = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = competitor ? "雙站 PK 中..." : "檢測中...";
    }
    setLiveStatus(
      competitor
        ? `正在平行實測我方（${target}）與同行對手（${competitor}）的網站開放度、導覽與頁面結構，請稍候...`
        : `正在即時檢測 ${target} 的網站開放度、導覽與頁面結構，請稍候...`,
      "loading"
    );

    try {
      const tasks = [fetchSingleCheck(target)];
      if (competitor) tasks.push(fetchSingleCheck(competitor));

      const results = await Promise.all(tasks);
      const primaryRes = results[0];
      const compRes = competitor ? results[1] : null;

      if (!primaryRes.ok) {
        setLiveStatus(`我方網址檢測失敗：${primaryRes.error}`, "error");
        return;
      }

      if (compRes && !compRes.ok) {
        setLiveStatus(`對手網址檢測失敗：${compRes.error}`, "error");
        return;
      }

      const primaryReport = primaryRes.data;
      const compReport = compRes ? compRes.data : null;

      renderLiveCheckResult(primaryReport, compReport);
      setLeadStatus("", "idle");

      if (compReport) {
        const diff = primaryReport.score - compReport.score;
        const diffText = diff > 0 ? `我方領先 +${diff} 分` : diff < 0 ? `我方落後 ${Math.abs(diff)} 分` : "雙方平手";
        setLiveStatus(
          `已完成同行 PK：我方 ${primaryReport.score} 分 vs 對手 ${compReport.score} 分（${diffText}）。${state.leadUnlocked ? "完整明細已展開。" : "請在下方填入 Email 免費解鎖完整紅綠燈明細！"}`,
          "success"
        );
      } else {
        setLiveStatus(
          `已完成 ${primaryReport.target_url} 的網站分數：${primaryReport.score} / 100 分（${LIGHT_TEXT[primaryReport.grade_light] || ""}）。${state.leadUnlocked ? "完整明細已展開。" : "請在下方填入 Email 免費解鎖完整紅綠燈明細！"}`,
          "success"
        );
      }
    } catch {
      setLiveStatus(
        "連線至 /api/check 失敗，請確認網路連線正常；若需人工協助，歡迎加官方 LINE @954pwtpz。",
        "error"
      );
    } finally {
      state.liveChecking = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "免費看網站分數";
      }
    }
  }

  function buildPrescriptionCopyText(report) {
    if (!report) return "";
    const diag = report.conversion_diagnosis;
    const rx = report.weekly_wuxing_prescription;
    const lines = [];
    if (diag && Array.isArray(diag.indicators) && diag.indicators.length > 0) {
      lines.push("【網站成交力 4 大指標診斷】");
      diag.indicators.forEach((ind) => {
        lines.push(`- ${ind.name}（${ind.light_label || LIGHT_TEXT[ind.light] || ""}）：${ind.summary}`);
      });
      lines.push("");
    }
    if (rx && Array.isArray(rx.posts) && rx.posts.length > 0) {
      lines.push(`【${rx.headline || "專屬下週 5 篇五行發文處方箋"}】`);
      if (rx.industry_label) lines.push(`辨識行業：${rx.industry_label}`);
      rx.posts.forEach((post) => {
        lines.push("", `${post.day}｜${post.element_label}`, `擬定標題：${post.title}`);
        if (Array.isArray(post.writing_tips)) {
          post.writing_tips.forEach((tip) => lines.push(`  • ${tip}`));
        }
      });
      lines.push("", "預約官網改造評估或開通 LINE@ 語音自動發文：加官方 LINE @954pwtpz");
    }
    return lines.join("\n").trim();
  }

  function renderConversionAndPrescription(report) {
    const wrap = el("live-conversion-wrap");
    const grid = el("live-conversion-grid");
    const rxList = el("live-wuxing-list");
    if (!wrap || !grid || !rxList) return;

    const diag = report?.conversion_diagnosis;
    const rx = report?.weekly_wuxing_prescription;
    const hasDiag = Boolean(diag && Array.isArray(diag.indicators) && diag.indicators.length > 0);
    const hasRx = Boolean(rx && Array.isArray(rx.posts) && rx.posts.length > 0);

    if (!hasDiag && !hasRx) {
      wrap.hidden = true;
      clearNode(grid);
      clearNode(rxList);
      return;
    }

    wrap.hidden = false;

    const summaryEl = el("live-conversion-summary");
    if (summaryEl) {
      summaryEl.textContent = diag?.summary || "即時掃描手機好讀度、痛點問答、真實見證與破冰體驗入口。";
    }

    const badgeEl = el("live-conversion-badge");
    if (badgeEl && diag) {
      const ov = diag.overall_light || "yellow";
      const cls = ov === "green" ? "pill-teal" : ov === "yellow" ? "pill-brass" : "pill-coral";
      badgeEl.className = `pill ${cls}`;
      badgeEl.textContent = `${diag.green_count ?? 0} 綠・${diag.yellow_count ?? 0} 黃・${diag.red_count ?? 0} 紅`;
    }

    clearNode(grid);
    if (hasDiag) {
      diag.indicators.forEach((ind) => {
        const card = document.createElement("article");
        const light = ind.light === "green" || ind.light === "yellow" || ind.light === "red" ? ind.light : "yellow";
        card.className = `conversion-card is-${light}`;
        card.setAttribute("data-conv-key", String(ind.key || ""));

        const head = document.createElement("div");
        head.className = "conversion-card-head";

        const titleWrap = document.createElement("div");
        const kicker = document.createElement("span");
        kicker.className = "conversion-card-kicker";
        kicker.textContent = String(ind.wuxing_label || "");

        const h5 = document.createElement("h5");
        h5.textContent = String(ind.name || "");
        titleWrap.append(kicker, h5);

        const lightBadge = document.createElement("span");
        lightBadge.className = `light-badge is-${light}`;
        lightBadge.textContent = String(ind.light_label || LIGHT_TEXT[light] || "");

        head.append(titleWrap, lightBadge);

        const sumP = document.createElement("p");
        sumP.className = "conversion-card-summary";
        sumP.textContent = String(ind.summary || "");

        const recP = document.createElement("p");
        recP.className = "conversion-card-rec";
        const recStrong = document.createElement("strong");
        recStrong.textContent = "白話補強：";
        recP.append(recStrong, document.createTextNode(String(ind.recommendation || "")));

        card.append(head, sumP, recP);
        grid.appendChild(card);
      });
    }

    const indEl = el("live-wuxing-industry");
    if (indEl) {
      indEl.textContent = rx?.industry_label ? `自動辨識行業：${rx.industry_label}` : "專屬下週發文清單";
    }
    const headlineEl = el("live-wuxing-headline");
    if (headlineEl) {
      headlineEl.textContent = rx?.headline || "贈送：專屬下週 5 篇五行發文處方箋";
    }
    const introEl = el("live-wuxing-intro");
    if (introEl) {
      introEl.textContent = rx?.intro || "";
    }

    clearNode(rxList);
    if (hasRx) {
      rx.posts.forEach((post) => {
        const item = document.createElement("article");
        const elTag = ["water", "wood", "metal", "earth", "fire"].includes(post.element_tag)
          ? post.element_tag
          : "earth";
        item.className = `wuxing-rx-card is-${elTag}`;
        item.setAttribute("data-wuxing-element", elTag);

        const top = document.createElement("div");
        top.className = "wuxing-rx-top";

        const dayBadge = document.createElement("span");
        dayBadge.className = "wuxing-rx-day";
        dayBadge.textContent = `${post.day || ""}｜${post.element_label || ""}`;

        top.appendChild(dayBadge);
        if (post.priority_note) {
          const prio = document.createElement("span");
          prio.className = "wuxing-rx-prio";
          prio.textContent = String(post.priority_note);
          top.appendChild(prio);
        }

        const titleEl = document.createElement("h5");
        titleEl.className = "wuxing-rx-title";
        titleEl.textContent = String(post.title || "");

        const tipsUl = document.createElement("ul");
        tipsUl.className = "wuxing-rx-tips";
        (Array.isArray(post.writing_tips) ? post.writing_tips : []).forEach((tip) => {
          const li = document.createElement("li");
          li.textContent = String(tip || "");
          tipsUl.appendChild(li);
        });

        item.append(top, titleEl, tipsUl);
        rxList.appendChild(item);
      });
    }

    const rxCopyFb = el("live-wuxing-copy-fb");
    if (rxCopyFb) rxCopyFb.textContent = "";
  }

  function compactReportForLead(report) {
    if (!report) return null;
    const convDiag = report.conversion_diagnosis
      ? {
          overall_light: report.conversion_diagnosis.overall_light,
          summary: report.conversion_diagnosis.summary,
          indicators: Array.isArray(report.conversion_diagnosis.indicators)
            ? report.conversion_diagnosis.indicators.slice(0, 4).map((ind) => ({
                key: ind.key,
                name: ind.name,
                wuxing_label: ind.wuxing_label,
                light: ind.light,
                light_label: ind.light_label,
                summary: ind.summary,
                recommendation: ind.recommendation,
              }))
            : [],
        }
      : null;

    const rx = report.weekly_wuxing_prescription
      ? {
          brand_label: report.weekly_wuxing_prescription.brand_label,
          industry_key: report.weekly_wuxing_prescription.industry_key,
          industry_label: report.weekly_wuxing_prescription.industry_label,
          core_service: report.weekly_wuxing_prescription.core_service,
          headline: report.weekly_wuxing_prescription.headline,
          intro: report.weekly_wuxing_prescription.intro,
          posts: Array.isArray(report.weekly_wuxing_prescription.posts)
            ? report.weekly_wuxing_prescription.posts.slice(0, 5).map((p) => ({
                day: p.day,
                element_tag: p.element_tag,
                element_label: p.element_label,
                priority_note: p.priority_note,
                title: p.title,
                writing_tips: Array.isArray(p.writing_tips) ? p.writing_tips.slice(0, 3) : [],
                mobile_format_tip: p.mobile_format_tip,
              }))
            : [],
        }
      : null;

    return {
      target_url: report.target_url,
      score: report.score,
      grade_light: report.grade_light,
      grade_label: report.grade_label,
      checks: {
        robots: report.checks?.robots
          ? {
              score: report.checks.robots.score,
              max_score: report.checks.robots.max_score,
              light: report.checks.robots.light,
              summary: report.checks.robots.summary,
            }
          : null,
        llms: report.checks?.llms
          ? {
              score: report.checks.llms.score,
              max_score: report.checks.llms.max_score,
              light: report.checks.llms.light,
              summary: report.checks.llms.summary,
            }
          : null,
        homepage: report.checks?.homepage
          ? {
              score: report.checks.homepage.score,
              max_score: report.checks.homepage.max_score,
              light: report.checks.homepage.light,
              summary: report.checks.homepage.summary,
            }
          : null,
      },
      conversion_diagnosis: convDiag,
      weekly_wuxing_prescription: rx,
      recommendations: Array.isArray(report.recommendations) ? report.recommendations.slice(0, 6) : [],
    };
  }

  async function handleLeadSubmit(ev) {
    ev.preventDefault();
    if (state.leadSubmitting) return;

    const emailInput = el("live-lead-email");
    const consentInput = el("live-lead-consent");
    const submitBtn = el("live-lead-submit");

    const email = String(emailInput?.value || "").trim();
    const consent = Boolean(consentInput?.checked);
    const shopName = String(el("live-lead-shop")?.value || "").trim();

    if (!state.lastLiveReport) {
      setLeadStatus("請先看一次網站分數，再解鎖完整報告。", "error");
      return;
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setLeadStatus("請輸入正確的 Email 信箱格式。", "error");
      if (emailInput) emailInput.focus();
      return;
    }

    if (!consent) {
      setLeadStatus("請先勾選「同意由阿男 GEO 實戰工坊寄送檢測報告與後續 GEO 實戰資訊」才能解鎖。", "error");
      if (consentInput) consentInput.focus();
      return;
    }

    state.leadSubmitting = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "解鎖中...";
    }
    setLeadStatus("正在解鎖完整紅綠燈明細與修復建議...", "idle");

    try {
      const payload = {
        email,
        consent: true,
        shop_name: shopName,
        target_url: state.lastLiveReport.target_url,
        competitor_url: state.lastCompetitorReport?.target_url || "",
        score: state.lastLiveReport.score,
        competitor_score: state.lastCompetitorReport ? state.lastCompetitorReport.score : null,
        report: compactReportForLead(state.lastLiveReport),
        competitor_report: compactReportForLead(state.lastCompetitorReport),
        ...(state.refCode ? { ref_code: state.refCode } : {}),
      };

      const resp = await fetch("/api/lead", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      });

      let data = null;
      try {
        data = await resp.json();
      } catch {
        data = null;
      }

      if (!resp.ok || !data || data.ok !== true || data.unlocked !== true) {
        setLeadStatus(data?.error || `送出失敗（HTTP ${resp.status}），請檢查信箱與勾選狀態後再試。`, "error");
        return;
      }

      state.leadUnlocked = true;
      state.lastLeadMailSent = data.mail_sent === true;
      state.lastLeadMailHint = typeof data.mail_hint === "string" ? data.mail_hint : "";
      state.lastLeadMessage =
        data.message ||
        (data.mail_sent
          ? "完整報告已解鎖並寄送至您的信箱！歡迎加官方 LINE @954pwtpz 預約 GEO 健檢。"
          : "完整報告已為您免費解鎖！歡迎加官方 LINE @954pwtpz 預約 GEO 健檢（完整 20 題與 9 維度）。");
      saveSessionUnlock(email, state.lastLeadMailSent, state.lastLeadMailHint);

      const metaNote = el("live-meta-note");
      if (metaNote && state.lastLiveReport?.checks) {
        const { robots, llms, homepage } = state.lastLiveReport.checks;
        metaNote.textContent = `我方分項得分：開門放行 ${robots?.score ?? 0}/${robots?.max_score ?? 35}、重點導覽 ${llms?.score ?? 0}/${llms?.max_score ?? 30}、首頁清楚度 ${homepage?.score ?? 0}/${homepage?.max_score ?? 35}。`;
      }

      syncDetailLockVisibility();
      setLeadStatus(state.lastLeadMessage, "success");
    } catch {
      setLeadStatus("連線至 /api/lead 失敗，請確認網路連線正常後再試。", "error");
    } finally {
      state.leadSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "立即免費解鎖完整報告";
      }
    }
  }

  function normalizeUrlCompare(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    try {
      const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      return `${u.origin}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
    } catch {
      return trimmed.replace(/\/+$/, "").toLowerCase();
    }
  }

  function findIndustryCompetitorByUrl(urlStr) {
    const key = normalizeUrlCompare(urlStr);
    if (!key) return null;
    for (const group of INDUSTRY_COMPETITORS) {
      for (const item of group.items) {
        if (normalizeUrlCompare(item.url) === key) {
          return { ...item, industryId: group.id, industryLabel: group.label };
        }
      }
    }
    return null;
  }

  function updateSelectedCompetitorSummary() {
    const summaryEl = el("selected-competitor-summary");
    const clearBtn = el("clear-competitor-btn");
    const compInput = el("live-competitor-url");
    const manualVal = String(compInput?.value || "").trim();

    if (state.selectedCompetitorUrl) {
      if (summaryEl) {
        summaryEl.className = "selected-comp-pill is-selected";
        summaryEl.textContent = `已勾選 PK 對手：${state.selectedCompetitorName || getHostLabel(state.selectedCompetitorUrl)}（${state.selectedCompetitorUrl}）`;
      }
      if (clearBtn) {
        clearBtn.hidden = false;
        clearBtn.textContent = "取消勾選";
      }
      return;
    }

    if (manualVal) {
      if (summaryEl) {
        summaryEl.className = "selected-comp-pill is-manual";
        summaryEl.textContent = `已自行輸入 PK 對手：${manualVal}`;
      }
      if (clearBtn) {
        clearBtn.hidden = false;
        clearBtn.textContent = "清除對手";
      }
      return;
    }

    if (summaryEl) {
      summaryEl.className = "selected-comp-pill";
      summaryEl.textContent = "未選對手（僅測自己網站）";
    }
    if (clearBtn) {
      clearBtn.hidden = true;
    }
  }

  function renderIndustryCompetitors(industryId) {
    const group =
      INDUSTRY_COMPETITORS.find((g) => g.id === industryId) || INDUSTRY_COMPETITORS[0];
    if (!group) return;
    state.activeIndustry = group.id;

    document.querySelectorAll("#industry-tabs [data-industry]").forEach((btn) => {
      const active = btn.getAttribute("data-industry") === group.id;
      btn.setAttribute("aria-selected", String(active));
      btn.classList.toggle("is-active", active);
    });

    const grid = el("industry-competitor-grid");
    if (!grid) return;
    clearNode(grid);

    const selectedKey = normalizeUrlCompare(state.selectedCompetitorUrl);

    group.items.forEach((item) => {
      const isChecked = Boolean(selectedKey && normalizeUrlCompare(item.url) === selectedKey);

      const label = document.createElement("label");
      label.className = `competitor-card${isChecked ? " is-checked" : ""}`;

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "competitor-card-checkbox";
      checkbox.name = "industry_competitor";
      checkbox.value = item.url;
      checkbox.checked = isChecked;
      checkbox.setAttribute("data-competitor-name", item.name);

      const body = document.createElement("span");
      body.className = "competitor-card-body";

      const top = document.createElement("span");
      top.className = "competitor-card-top";

      const nameEl = document.createElement("strong");
      nameEl.className = "competitor-card-name";
      nameEl.textContent = item.name;

      const stateTag = document.createElement("span");
      stateTag.className = "competitor-card-state";
      stateTag.textContent = isChecked ? "已勾選 PK" : "未勾選";

      top.append(nameEl, stateTag);

      const urlEl = document.createElement("code");
      urlEl.className = "competitor-card-url";
      urlEl.textContent = item.url;

      const noteEl = document.createElement("span");
      noteEl.className = "competitor-card-note";
      noteEl.textContent = item.note;

      body.append(top, urlEl, noteEl);
      label.append(checkbox, body);
      grid.appendChild(label);
    });

    updateSelectedCompetitorSummary();
  }

  function clearSelectedCompetitor(clearInput = true) {
    state.selectedCompetitorUrl = "";
    state.selectedCompetitorName = "";
    const compInput = el("live-competitor-url");
    if (clearInput && compInput) {
      compInput.value = "";
    }
    renderIndustryCompetitors(state.activeIndustry);
  }

  function syncCompetitorSelectionFromUrl(urlStr) {
    const matched = findIndustryCompetitorByUrl(urlStr);
    if (matched) {
      state.selectedCompetitorUrl = matched.url;
      state.selectedCompetitorName = matched.name;
    } else {
      state.selectedCompetitorUrl = "";
      state.selectedCompetitorName = "";
    }
    renderIndustryCompetitors(state.activeIndustry);
  }

  function bindIndustryCompetitorPicker() {
    const tabs = el("industry-tabs");
    if (tabs) {
      tabs.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-industry]");
        if (!btn) return;
        renderIndustryCompetitors(btn.getAttribute("data-industry"));
      });
    }

    const grid = el("industry-competitor-grid");
    if (grid) {
      grid.addEventListener("change", (ev) => {
        const cb = ev.target.closest(".competitor-card-checkbox");
        if (!cb) return;
        const compInput = el("live-competitor-url");
        if (cb.checked) {
          state.selectedCompetitorUrl = cb.value;
          state.selectedCompetitorName = cb.getAttribute("data-competitor-name") || "";
          if (compInput) compInput.value = cb.value;
        } else {
          if (normalizeUrlCompare(state.selectedCompetitorUrl) === normalizeUrlCompare(cb.value)) {
            state.selectedCompetitorUrl = "";
            state.selectedCompetitorName = "";
            if (compInput && normalizeUrlCompare(compInput.value) === normalizeUrlCompare(cb.value)) {
              compInput.value = "";
            }
          }
        }
        renderIndustryCompetitors(state.activeIndustry);
      });
    }

    const compInput = el("live-competitor-url");
    if (compInput) {
      compInput.addEventListener("input", () => {
        syncCompetitorSelectionFromUrl(compInput.value);
      });
    }

    const clearBtn = el("clear-competitor-btn");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        clearSelectedCompetitor(true);
      });
    }

    // 初始呈現預設行業清單（全部預設不勾選）
    renderIndustryCompetitors(state.activeIndustry);
  }

  function bindLiveCheck() {
    bindIndustryCompetitorPicker();

    const form = el("live-check-form");
    const input = el("live-check-url");
    const compInput = el("live-competitor-url");
    if (form && input) {
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const chosenCompetitor = compInput ? compInput.value.trim() : state.selectedCompetitorUrl;
        runLiveCheck(input.value, chosenCompetitor);
      });
    }

    applyReportLinkFromUrl();

    const leadForm = el("live-lead-form");
    if (leadForm) {
      leadForm.addEventListener("submit", handleLeadSubmit);
    }

    document.querySelectorAll("[data-pk-target][data-pk-competitor]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-pk-target");
        const competitor = btn.getAttribute("data-pk-competitor");
        if (target && competitor) {
          if (compInput) compInput.value = competitor;
          syncCompetitorSelectionFromUrl(competitor);
          runLiveCheck(target, competitor);
        }
      });
    });

    document.querySelectorAll("[data-sample-url]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sampleUrl = btn.getAttribute("data-sample-url");
        if (sampleUrl) {
          clearSelectedCompetitor(true);
          runLiveCheck(sampleUrl, "");
        }
      });
    });

    const copyBtn = el("copy-live-report-btn");
    const copyFb = el("live-copy-feedback");
    if (copyBtn && copyFb) {
      copyBtn.addEventListener("click", async () => {
        const report = state.lastLiveReport;
        const compReport = state.lastCompetitorReport;
        if (!report) {
          copyFb.textContent = "請先看一次網站分數，再複製分數摘要。";
          return;
        }
        const summaryLines = [
          compReport
            ? "【阿男 GEO 實戰工坊｜免費看網站分數＋對手 PK 結果】"
            : "【阿男 GEO 實戰工坊｜免費看網站分數結果】",
          `我方網址：${report.target_url}`,
          `我方分數：${report.score} / 100（${LIGHT_TEXT[report.grade_light] || ""}）`,
        ];
        if (compReport) {
          const diff = report.score - compReport.score;
          const diffLabel = diff > 0 ? `領先對手 +${diff} 分` : diff < 0 ? `落後對手 ${Math.abs(diff)} 分` : "與對手平手";
          summaryLines.push(`對手網址：${compReport.target_url}`);
          summaryLines.push(`對手分數：${compReport.score} / 100（${LIGHT_TEXT[compReport.grade_light] || ""}）｜PK 結果：${diffLabel}`);
        }
        summaryLines.push(
          `- robots.txt（${report.checks.robots.score}/${report.checks.robots.max_score}）：${report.checks.robots.summary}`,
          `- llms.txt（${report.checks.llms.score}/${report.checks.llms.max_score}）：${report.checks.llms.summary}`,
          `- 首頁結構（${report.checks.homepage.score}/${report.checks.homepage.max_score}）：${report.checks.homepage.summary}`,
          "我想加 LINE @954pwtpz 預約 GEO 健檢（完整 20 題跨引擎實測與 9 維度）。"
        );

        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(summaryLines.join("\n"));
          }
          copyFb.textContent = "已複製分數摘要！請直接貼給官方 LINE @954pwtpz 預約 GEO 健檢。";
        } catch {
          copyFb.textContent = `您的網站分數為 ${report.score}/100，請加官方 LINE @954pwtpz 傳送網址預約 GEO 健檢。`;
        }
      });
    }

    const copyRxBtn = el("copy-wuxing-rx-btn");
    const copyRxFb = el("live-wuxing-copy-fb");
    if (copyRxBtn && copyRxFb) {
      copyRxBtn.addEventListener("click", async () => {
        const text = buildPrescriptionCopyText(state.lastLiveReport);
        if (!text) {
          copyRxFb.textContent = "請先看一次網站分數，再複製下週 5 篇發文處方箋。";
          return;
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          }
          copyRxFb.textContent = "已複製下週 5 篇五行發文處方箋！可直接貼到記事本或傳給團隊排程。";
        } catch {
          copyRxFb.textContent = "處方箋已準備好，可直接選取上方 5 篇標題與寫法提示使用。";
        }
      });
    }

    syncDetailLockVisibility();
  }

  function el(id) {
    return document.getElementById(id);
  }

  function clearNode(node) {
    while (node && node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function renderRealityStrip(items) {
    const container = el("reality-strip");
    if (!container || !Array.isArray(items) || items.length === 0) return;
    clearNode(container);
    items.forEach((item) => {
      const card = document.createElement("article");
      card.className = "reality-card";

      const kicker = document.createElement("span");
      kicker.className = "reality-kicker mono";
      kicker.textContent = item.kicker;

      const title = document.createElement("h4");
      title.textContent = item.headline;

      const body = document.createElement("p");
      body.textContent = item.detail;

      card.append(kicker, title, body);
      container.appendChild(card);
    });
  }

  function renderEngine(engineId) {
    if (!state.caseData) return;
    const engine =
      state.caseData.engines.find((item) => item.id === engineId) ||
      state.caseData.engines[0];
    if (!engine) return;
    state.activeEngine = engine.id;

    const buttons = document.querySelectorAll("#engine-tablist [data-engine]");
    buttons.forEach((btn) => {
      const selected = btn.getAttribute("data-engine") === engine.id;
      btn.setAttribute("aria-selected", String(selected));
      btn.classList.toggle("is-active", selected);
    });

    const setText = (id, text) => {
      const node = el(id);
      if (node) node.textContent = text;
    };

    setText("engine-badge", engine.badge);
    setText("engine-headline", engine.headline);
    setText("engine-caption", engine.metric_caption);
    setText("engine-before-metric", engine.before_metric);
    setText("engine-after-metric", engine.after_metric);
    setText("engine-before-summary", engine.before_summary);
    setText("engine-after-summary", engine.after_summary);

    const domainsNode = el("engine-domains");
    if (domainsNode) {
      clearNode(domainsNode);
      engine.cited_domains.forEach((domain) => {
        const li = document.createElement("li");
        li.textContent = domain;
        domainsNode.appendChild(li);
      });
    }

    const samplesNode = el("engine-samples");
    if (samplesNode) {
      clearNode(samplesNode);
      engine.samples.forEach((sample) => {
        const card = document.createElement("div");
        card.className = "sample-card";

        const head = document.createElement("div");
        head.className = "sample-head";

        const qid = document.createElement("span");
        qid.className = "mono sample-qid";
        qid.textContent = sample.qid;

        const verdict = document.createElement("span");
        verdict.className = "sample-verdict";
        verdict.textContent = sample.verdict;

        head.append(qid, verdict);

        const qText = document.createElement("p");
        qText.className = "sample-q";
        qText.textContent = `「${sample.question}」`;

        const diff = document.createElement("div");
        diff.className = "sample-diff";

        const beforeRow = document.createElement("div");
        const beforeStrong = document.createElement("strong");
        beforeStrong.textContent = "改前：";
        beforeRow.append(beforeStrong, document.createTextNode(sample.before));

        const afterRow = document.createElement("div");
        const afterStrong = document.createElement("strong");
        afterStrong.textContent = "改後：";
        afterRow.append(afterStrong, document.createTextNode(sample.after));

        diff.append(beforeRow, afterRow);
        card.append(head, qText, diff);
        samplesNode.appendChild(card);
      });
    }
  }

  function renderDimension(dimId) {
    if (!state.caseData) return;
    const dim =
      state.caseData.audit_dimensions.find((item) => item.id === dimId) ||
      state.caseData.audit_dimensions[0];
    if (!dim) return;
    state.activeDim = dim.id;

    const buttons = document.querySelectorAll("#audit-dim-list [data-dim]");
    buttons.forEach((btn) => {
      const selected = btn.getAttribute("data-dim") === dim.id;
      btn.setAttribute("aria-selected", String(selected));
      btn.classList.toggle("is-active", selected);
    });

    const beforePct = Math.round((dim.before_score / dim.max_score) * 100);
    const afterPct = Math.round((dim.after_score / dim.max_score) * 100);

    const setText = (id, text) => {
      const node = el(id);
      if (node) node.textContent = text;
    };

    setText("dim-layer", dim.layer);
    setText("dim-title", dim.name);
    setText(
      "dim-score-pill",
      `改前 ${dim.before_score} → 改後 ${dim.after_score} / ${dim.max_score} 分`
    );
    setText("dim-summary", dim.summary);
    setText("dim-before-pct", `${beforePct}%`);
    setText("dim-after-pct", `${afterPct}%`);
    setText("dim-findings", dim.findings);
    setText("dim-actions", dim.actions);
    setText("dim-verification", dim.verification);

    const beforeBar = el("dim-before-bar");
    const afterBar = el("dim-after-bar");
    if (beforeBar) beforeBar.style.width = `${beforePct}%`;
    if (afterBar) afterBar.style.width = `${afterPct}%`;
  }

  function renderGuideFilter(target) {
    state.activeGuide = target;
    const buttons = document.querySelectorAll("#guide-filter [data-guide]");
    buttons.forEach((btn) => {
      const selected = btn.getAttribute("data-guide") === target;
      btn.setAttribute("aria-selected", String(selected));
      btn.classList.toggle("is-active", selected);
    });

    const articles = document.querySelectorAll("[data-guide-article]");
    articles.forEach((art) => {
      const id = art.getAttribute("data-guide-article");
      const show = target === "all" || id === target;
      art.hidden = !show;
    });
  }

  function getQuizSummary() {
    const checkboxes = [...document.querySelectorAll(".quiz-checkbox")];
    const total = checkboxes.length || 12;
    const checked = checkboxes.filter((cb) => cb.checked);
    const score = checked.length;
    const pct = Math.round((score / total) * 100);

    const layerStats = QUIZ_LAYERS.map((layer) => {
      const items = checkboxes.filter((cb) => cb.getAttribute("data-layer") === layer.id);
      const passed = items.filter((cb) => cb.checked).length;
      const missingTitles = items
        .filter((cb) => !cb.checked)
        .map((cb) => cb.getAttribute("data-short") || cb.value);
      return {
        ...layer,
        passed,
        missingTitles,
      };
    });

    let tier = "地基待補強｜先挑 3 個小地方補，一步一步來";
    let tierClass = "pill-coral";
    if (score >= 11) {
      tier = "已具實戰水準｜可轉入長期固定題庫追蹤";
      tierClass = "pill-teal";
    } else if (score >= 8) {
      tier = "基礎穩固｜下一步補第三方背書與複測";
      tierClass = "pill-teal";
    } else if (score >= 4) {
      tier = "已有骨架｜仍可能被漏抓或報錯舊價";
      tierClass = "pill-brass";
    }

    const firstWeak = layerStats.find((ls) => ls.passed < ls.total);
    let advice =
      "12 題全數達標！建議透過「20 題真人跨引擎健檢」用無痕新對話實測 AI 是否真的把你的價格與聯絡方式講對，避免只看站內設定而忽略外部舊快照。";
    if (firstWeak) {
      const weakNames = layerStats
        .filter((ls) => ls.passed < ls.total)
        .map((ls) => `${ls.name}（${ls.passed}/${ls.total}）`)
        .join("、");
      advice = `目前卡關項目：${weakNames}。依四層依賴順序，建議優先處理：${firstWeak.advice}`;
    }

    return { score, total, pct, tier, tierClass, layerStats, advice };
  }

  function updateQuizUI() {
    const checkboxes = [...document.querySelectorAll(".quiz-checkbox")];
    if (checkboxes.length === 0) return;

    checkboxes.forEach((cb) => {
      const item = cb.closest(".quiz-item");
      if (item) item.classList.toggle("is-checked", cb.checked);
    });

    const summary = getQuizSummary();
    const scoreNode = el("quiz-score-value");
    const pctNode = el("quiz-score-pct");
    const barNode = el("quiz-score-bar");
    const tierNode = el("quiz-tier-badge");
    const adviceNode = el("quiz-advice-text");

    if (scoreNode) scoreNode.textContent = `${summary.score} / ${summary.total} 題`;
    if (pctNode) pctNode.textContent = `${summary.pct}%`;
    if (barNode) barNode.style.width = `${summary.pct}%`;
    if (tierNode) {
      tierNode.textContent = summary.tier;
      tierNode.className = `pill ${summary.tierClass}`;
    }
    if (adviceNode) adviceNode.textContent = summary.advice;

    summary.layerStats.forEach((ls) => {
      const pill = el(`quiz-layer-${ls.id}`);
      if (pill) {
        pill.textContent = `${ls.name.split("｜")[1]} ${ls.passed}/${ls.total}`;
        pill.classList.toggle("is-complete", ls.passed === ls.total);
      }
    });
  }

  function bindQuizInteractions() {
    const form = el("geo-quiz-form");
    if (!form) return;

    form.addEventListener("change", () => {
      updateQuizUI();
    });

    const resetBtn = el("quiz-reset-btn");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        document.querySelectorAll(".quiz-checkbox").forEach((cb) => {
          cb.checked = false;
        });
        updateQuizUI();
        const fb = el("quiz-copy-feedback");
        if (fb) fb.textContent = "已重設 12 題自檢表。";
      });
    }

    const copyQuizBtn = el("copy-quiz-btn");
    const quizFeedback = el("quiz-copy-feedback");
    if (copyQuizBtn && quizFeedback) {
      copyQuizBtn.addEventListener("click", async () => {
        const summary = getQuizSummary();
        const weakLines = summary.layerStats
          .filter((ls) => ls.missingTitles.length > 0)
          .map((ls) => `- ${ls.name}（${ls.passed}/${ls.total}）待補：${ls.missingTitles.join("；")}`);
        const text = [
          "【阿男 GEO 實戰工坊｜12 題自檢結果】",
          `總分：${summary.score} / ${summary.total}（${summary.pct}%）`,
          `現況判定：${summary.tier}`,
          weakLines.length > 0 ? "尚未勾選項目：\n" + weakLines.join("\n") : "12 題皆已勾選通過。",
          "我想預約 LINE @954pwtpz 做 GEO 健檢（20 題跨引擎實測），我的網站網址是：",
        ].join("\n");

        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          }
          quizFeedback.textContent = "已複製自檢分數與弱點摘要！請直接貼給官方 LINE @954pwtpz（記得補上您的網址）。";
        } catch {
          quizFeedback.textContent = `您的自檢分數為 ${summary.score}/${summary.total}（${summary.pct}%），請加官方 LINE @954pwtpz 傳送網址預約 GEO 健檢。`;
        }
      });
    }

    updateQuizUI();
  }

  function bindInteractions() {
    const engineTablist = el("engine-tablist");
    if (engineTablist) {
      engineTablist.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-engine]");
        if (!btn) return;
        renderEngine(btn.getAttribute("data-engine"));
      });
    }

    const dimList = el("audit-dim-list");
    if (dimList) {
      dimList.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-dim]");
        if (!btn) return;
        renderDimension(btn.getAttribute("data-dim"));
      });
    }

    const guideFilter = el("guide-filter");
    if (guideFilter) {
      guideFilter.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-guide]");
        if (!btn) return;
        renderGuideFilter(btn.getAttribute("data-guide"));
      });
    }

    const copyBtn = el("copy-line-btn");
    const feedback = el("copy-feedback");
    if (copyBtn && feedback) {
      copyBtn.addEventListener("click", async () => {
        const lineId = "@954pwtpz";
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(lineId);
          }
          feedback.textContent = `已複製官方 LINE ID：${lineId}，請直接到 LINE 貼上加入好友。`;
        } catch {
          feedback.textContent = `請手動複製官方 LINE ID：${lineId}`;
        }
      });
    }

    const navToggle = el("nav-toggle");
    const siteNav = el("site-nav");
    if (navToggle && siteNav) {
      navToggle.addEventListener("click", () => {
        const isOpen = siteNav.classList.toggle("is-open");
        navToggle.setAttribute("aria-expanded", String(isOpen));
      });
      siteNav.addEventListener("click", (ev) => {
        if (ev.target.tagName === "A" && siteNav.classList.contains("is-open")) {
          siteNav.classList.remove("is-open");
          navToggle.setAttribute("aria-expanded", "false");
        }
      });
    }

    bindLiveCheck();
    bindStarterKitGenerator();
    bindPlanPicker();
    bindLineQuestionHelper();
    bindQuizInteractions();
    bindCategoryNavigation();
    bindRelayArticleReader();
  }

  function sanitizeReaderHttpUrl(raw) {
    const text = String(raw || "").trim();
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

  function bindRelayArticleReader() {
    const section = el("relay-updates");
    if (!section) return;

    let lastTriggerEl = null;
    let modalRefs = null;

    function ensureReaderModal() {
      if (modalRefs) return modalRefs;

      const backdrop = document.createElement("div");
      backdrop.id = "relay-reader-modal";
      backdrop.className = "relay-reader-backdrop";
      backdrop.setAttribute("role", "dialog");
      backdrop.setAttribute("aria-modal", "true");
      backdrop.setAttribute("aria-labelledby", "relay-reader-title");
      backdrop.hidden = true;

      const dialog = document.createElement("div");
      dialog.className = "relay-reader-dialog";

      const topbar = document.createElement("div");
      topbar.className = "relay-reader-topbar";

      const brandSpan = document.createElement("span");
      brandSpan.className = "relay-reader-brand";
      brandSpan.textContent = "ANANGEO JOURNAL・阿男實戰筆記";

      const closeTopBtn = document.createElement("button");
      closeTopBtn.type = "button";
      closeTopBtn.className = "relay-reader-close-btn";
      closeTopBtn.setAttribute("aria-label", "關閉文章視窗");
      closeTopBtn.textContent = "✕";

      topbar.append(brandSpan, closeTopBtn);

      const scrollBody = document.createElement("div");
      scrollBody.className = "relay-reader-scroll";

      const metaRow = document.createElement("div");
      metaRow.className = "relay-reader-meta";

      const titleHeading = document.createElement("h2");
      titleHeading.id = "relay-reader-title";
      titleHeading.className = "relay-reader-title";

      const figure = document.createElement("figure");
      figure.className = "relay-reader-figure";
      figure.hidden = true;

      const coverImg = document.createElement("img");
      coverImg.className = "relay-reader-img";
      coverImg.alt = "";
      coverImg.decoding = "async";
      figure.appendChild(coverImg);

      const contentWrap = document.createElement("div");
      contentWrap.className = "relay-reader-content";

      scrollBody.append(metaRow, titleHeading, figure, contentWrap);

      const footer = document.createElement("div");
      footer.className = "relay-reader-footer";

      const threadsLink = document.createElement("a");
      threadsLink.className = "btn btn-primary relay-reader-threads-link";
      threadsLink.target = "_blank";
      threadsLink.rel = "noopener noreferrer";
      threadsLink.textContent = "在 Threads 查看 →";
      threadsLink.hidden = true;

      const closeBottomBtn = document.createElement("button");
      closeBottomBtn.type = "button";
      closeBottomBtn.className = "relay-reader-close-bottom";
      closeBottomBtn.textContent = "關閉文章";

      footer.append(threadsLink, closeBottomBtn);
      dialog.append(topbar, scrollBody, footer);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);

      closeTopBtn.addEventListener("click", closeReader);
      closeBottomBtn.addEventListener("click", closeReader);
      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) {
          closeReader();
        }
      });

      modalRefs = {
        backdrop,
        closeTopBtn,
        scrollBody,
        metaRow,
        titleHeading,
        figure,
        coverImg,
        contentWrap,
        threadsLink,
      };
      return modalRefs;
    }

    function openReaderForCard(card, triggerEl) {
      if (!card) return;
      const refs = ensureReaderModal();
      lastTriggerEl = triggerEl || card.querySelector(".relay-read-btn") || card;

      const titleText =
        card.dataset.relayTitle || card.querySelector(".relay-card-title")?.textContent?.trim() || "實戰筆記";
      const dateText =
        card.dataset.relayDate || card.querySelector(".relay-card-date")?.textContent?.trim() || "";
      const categoryText = card.dataset.relayCategory || "實戰筆記";
      const priceText =
        card.dataset.relayPrice || card.querySelector(".relay-card-price")?.textContent?.trim() || "";
      const bodyText =
        card.dataset.relayBody || card.querySelector(".relay-card-summary")?.textContent?.trim() || "";
      const safeImageUrl = sanitizeReaderHttpUrl(
        card.dataset.relayImage || card.querySelector(".relay-card-media img")?.getAttribute("src") || ""
      );
      const safeThreadsUrl = sanitizeReaderHttpUrl(
        card.dataset.relayThreads || card.querySelector(".relay-card-link")?.getAttribute("href") || ""
      );

      clearNode(refs.metaRow);
      const badgeEl = document.createElement("span");
      badgeEl.className = "relay-card-badge";
      badgeEl.textContent = categoryText;
      refs.metaRow.appendChild(badgeEl);

      if (dateText) {
        const timeEl = document.createElement("time");
        timeEl.className = "relay-card-date";
        timeEl.setAttribute("datetime", dateText);
        timeEl.textContent = dateText;
        refs.metaRow.appendChild(timeEl);
      }

      if (priceText) {
        const priceEl = document.createElement("span");
        priceEl.className = "relay-card-price";
        priceEl.textContent = priceText;
        refs.metaRow.appendChild(priceEl);
      }

      refs.titleHeading.textContent = titleText;

      if (safeImageUrl) {
        refs.coverImg.src = safeImageUrl;
        refs.coverImg.alt = titleText;
        refs.figure.hidden = false;
      } else {
        refs.coverImg.removeAttribute("src");
        refs.coverImg.alt = "";
        refs.figure.hidden = true;
      }

      clearNode(refs.contentWrap);
      const paragraphs = String(bodyText || "")
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (paragraphs.length === 0) {
        const p = document.createElement("p");
        p.className = "relay-reader-paragraph";
        p.textContent = titleText;
        refs.contentWrap.appendChild(p);
      } else {
        paragraphs.forEach((line) => {
          const p = document.createElement("p");
          p.className = "relay-reader-paragraph";
          p.textContent = line;
          refs.contentWrap.appendChild(p);
        });
      }

      if (safeThreadsUrl) {
        refs.threadsLink.href = safeThreadsUrl;
        refs.threadsLink.hidden = false;
      } else {
        refs.threadsLink.removeAttribute("href");
        refs.threadsLink.hidden = true;
      }

      refs.scrollBody.scrollTop = 0;
      refs.backdrop.hidden = false;
      refs.backdrop.classList.add("is-open");
      document.body.classList.add("relay-reader-open");
      refs.closeTopBtn.focus();
    }

    function closeReader() {
      if (!modalRefs || modalRefs.backdrop.hidden) return;
      modalRefs.backdrop.classList.remove("is-open");
      modalRefs.backdrop.hidden = true;
      document.body.classList.remove("relay-reader-open");
      if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
        lastTriggerEl.focus();
      }
      lastTriggerEl = null;
    }

    section.addEventListener("click", (ev) => {
      if (ev.target.closest("a[href]")) return;
      const card = ev.target.closest(".relay-update-card");
      if (!card) return;
      const btn = ev.target.closest(".relay-read-btn");
      openReaderForCard(card, btn || card);
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && modalRefs && !modalRefs.backdrop.hidden) {
        ev.preventDefault();
        closeReader();
      }
    });
  }

  function resolveCategoryForTargetId(targetId) {
    if (!targetId) return null;
    const cleanId = String(targetId).replace(/^#/, "").trim();
    if (!cleanId) return null;
    const targetEl = document.getElementById(cleanId);
    if (targetEl) {
      const panel = targetEl.closest("[data-category-panel]");
      if (panel) {
        return panel.getAttribute("data-category-panel");
      }
    }
    return HASH_TO_CATEGORY[cleanId] || null;
  }

  function syncRelayBadge() {
    const badge = el("cat-relay-badge");
    if (!badge) return;
    const cards = document.querySelectorAll("#relay-updates .relay-update-card");
    if (cards.length > 0) {
      badge.textContent = `NEW・${cards.length} 則動態`;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  function applyCategoryView(options = {}) {
    const panels = [...document.querySelectorAll("[data-category-panel]")];
    if (panels.length === 0) return;

    const expandAll = Boolean(state.expandAllCategories);
    const activeCat = CATEGORY_IDS.includes(state.activeCategory) ? state.activeCategory : "tools";

    const panelsWrap = el("category-panels");
    if (panelsWrap) {
      panelsWrap.classList.toggle("is-expand-all", expandAll);
    }

    panels.forEach((panel) => {
      const cat = panel.getAttribute("data-category-panel");
      const visible = expandAll || cat === activeCat;
      panel.classList.toggle("is-cat-active", visible);
      panel.classList.toggle("is-cat-collapsed", !visible);
      if (visible) {
        panel.removeAttribute("hidden");
      } else {
        panel.setAttribute("hidden", "until-found");
      }
    });

    document.querySelectorAll("[data-category-tab]").forEach((btn) => {
      const cat = btn.getAttribute("data-category-tab");
      const isCurrent = !expandAll && cat === activeCat;
      btn.classList.toggle("is-active", isCurrent);
      btn.setAttribute("aria-selected", String(isCurrent));
      btn.setAttribute("tabindex", isCurrent || (expandAll && cat === activeCat) ? "0" : "-1");
      if (isCurrent && options.scrollTabIntoView !== false) {
        const scroller = btn.parentElement;
        if (scroller && scroller.scrollWidth > scroller.clientWidth) {
          const left = btn.offsetLeft - (scroller.clientWidth - btn.offsetWidth) / 2;
          try {
            scroller.scrollTo({
              left: Math.max(0, Math.round(left)),
              behavior: options.instant ? "instant" : "smooth",
            });
          } catch {
            scroller.scrollLeft = Math.max(0, Math.round(left));
          }
        }
      }
      if (isCurrent && options.focusTab) {
        btn.focus();
      }
    });

    document.querySelectorAll("[data-category-card]").forEach((card) => {
      const cat = card.getAttribute("data-category-card");
      const isCurrent = !expandAll && cat === activeCat;
      card.classList.toggle("is-active", isCurrent || expandAll);
      card.setAttribute("aria-pressed", String(isCurrent || expandAll));
      const statusNode = card.querySelector("[data-cat-status]");
      if (statusNode) {
        statusNode.textContent = expandAll ? "已展開" : isCurrent ? "目前瀏覽" : "點擊切換";
      }
    });

    document.querySelectorAll("[data-category-toggle-all]").forEach((btn) => {
      btn.classList.toggle("is-active", expandAll);
      btn.setAttribute("aria-pressed", String(expandAll));
      if (btn.id === "sticky-expand-all-btn") {
        btn.textContent = expandAll ? "切回精簡分頁" : "展開全部瀏覽";
      } else {
        btn.textContent = expandAll ? "切回分類聚焦模式" : "展開全部瀏覽";
      }
    });

    if (options.scrollToPanel) {
      const stickyBar = el("category-tabs-bar");
      if (stickyBar) {
        const header = document.querySelector(".site-header");
        const headerH = header ? header.getBoundingClientRect().height : 72;
        const barTop = stickyBar.getBoundingClientRect().top + window.scrollY - headerH;
        window.scrollTo({
          top: Math.max(0, Math.round(barTop)),
          behavior: options.instant ? "instant" : "smooth",
        });
      }
    }
  }

  function setActiveCategory(categoryId, options = {}) {
    if (!CATEGORY_IDS.includes(categoryId)) return;
    state.activeCategory = categoryId;
    state.expandAllCategories = false;
    applyCategoryView(options);
  }

  function toggleExpandAllCategories() {
    state.expandAllCategories = !state.expandAllCategories;
    applyCategoryView({ scrollToPanel: false, scrollTabIntoView: false });
  }

  function activateCategoryForHash(rawHash, options = {}) {
    const cleanId = String(rawHash || "").replace(/^#/, "").trim();
    if (!cleanId) return false;

    const targetCategory = resolveCategoryForTargetId(cleanId);
    if (targetCategory) {
      state.activeCategory = targetCategory;
      state.expandAllCategories = false;
      applyCategoryView({ scrollToPanel: false, instant: Boolean(options.instant) });
    }

    if (options.scroll !== false) {
      const targetEl = document.getElementById(cleanId);
      if (targetEl) {
        let ancestor = targetEl.closest("details");
        while (ancestor) {
          ancestor.open = true;
          ancestor = ancestor.parentElement ? ancestor.parentElement.closest("details") : null;
        }
      }
      const fallbackEl =
        targetEl || (targetCategory ? document.getElementById(`cat-panel-${targetCategory}`) : null);
      if (fallbackEl) {
        window.requestAnimationFrame(() => {
          fallbackEl.scrollIntoView({
            behavior: options.instant ? "instant" : "smooth",
            block: "start",
          });
        });
      }
    }
    return Boolean(targetCategory);
  }

  function bindCategoryNavigation() {
    const panels = [...document.querySelectorAll("[data-category-panel]")];
    if (panels.length === 0) return;

    // Progressive enhancement: only collapse inactive panels when JS is active
    document.documentElement.classList.add("has-cat-tabs");

    const cardsGrid = el("category-cards-grid");
    if (cardsGrid) {
      cardsGrid.addEventListener("click", (ev) => {
        const card = ev.target.closest("[data-category-card]");
        if (!card) return;
        const cat = card.getAttribute("data-category-card");
        if (cat) {
          setActiveCategory(cat, { scrollToPanel: true });
        }
      });
    }

    const tablist = el("category-tablist");
    if (tablist) {
      tablist.addEventListener("click", (ev) => {
        const tab = ev.target.closest("[data-category-tab]");
        if (!tab) return;
        const cat = tab.getAttribute("data-category-tab");
        if (cat) {
          setActiveCategory(cat, { scrollToPanel: true });
        }
      });

      tablist.addEventListener("keydown", (ev) => {
        const tab = ev.target.closest("[data-category-tab]");
        if (!tab) return;
        const idx = CATEGORY_IDS.indexOf(tab.getAttribute("data-category-tab"));
        if (idx === -1) return;
        let nextIdx = idx;
        if (ev.key === "ArrowRight") nextIdx = (idx + 1) % CATEGORY_IDS.length;
        else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + CATEGORY_IDS.length) % CATEGORY_IDS.length;
        else if (ev.key === "Home") nextIdx = 0;
        else if (ev.key === "End") nextIdx = CATEGORY_IDS.length - 1;
        else return;
        ev.preventDefault();
        setActiveCategory(CATEGORY_IDS[nextIdx], { focusTab: true, scrollToPanel: true });
      });
    }

    document.querySelectorAll("[data-category-toggle-all]").forEach((btn) => {
      btn.addEventListener("click", () => toggleExpandAllCategories());
    });

    // Chrome Ctrl+F / find-in-page auto-reveals collapsed category panel via beforematch
    panels.forEach((panel) => {
      panel.addEventListener("beforematch", () => {
        const cat = panel.getAttribute("data-category-panel");
        if (cat) {
          setActiveCategory(cat, { scrollToPanel: false });
        }
      });
    });

    // Intercept in-page anchor links so clicking #services / #dashboard / #live-check / #guides auto-switches category
    document.addEventListener("click", (ev) => {
      const link = ev.target.closest("a[href]");
      if (!link) return;
      const href = link.getAttribute("href") || "";
      if (!href.startsWith("#") || href.length <= 1) return;
      const targetId = href.slice(1);
      const targetCat = resolveCategoryForTargetId(targetId);
      if (!targetCat) return;
      ev.preventDefault();
      if (window.history && window.history.pushState) {
        try {
          window.history.pushState(null, "", `#${targetId}`);
        } catch {}
      }
      activateCategoryForHash(targetId, { scroll: true });
    });

    window.addEventListener("hashchange", () => {
      activateCategoryForHash(window.location.hash, { scroll: true });
    });

    syncRelayBadge();

    if (window.location.hash && resolveCategoryForTargetId(window.location.hash)) {
      activateCategoryForHash(window.location.hash, { scroll: true, instant: true });
    } else {
      applyCategoryView({ scrollToPanel: false, scrollTabIntoView: false });
    }
  }

  function sanitizeStarterText(raw, fallback) {
    const clean = String(raw || "").replace(/[\r\n]+/g, " ").trim();
    if (!clean || /\[object\s+object\]/i.test(clean) || /^(?:undefined|null|nan)$/i.test(clean)) {
      return fallback;
    }
    return clean;
  }

  function inferBrandFromReport(report) {
    const rawTitle = sanitizeStarterText(report?.checks?.homepage?.title, "");
    if (rawTitle) {
      const head = rawTitle.split(/[｜|\-–—]/)[0].trim();
      if (head && head.length <= 36) return head;
      return truncateText(rawTitle, 32);
    }
    return getHostLabel(report?.target_url || "https://yourbrand.example");
  }

  function generateStarterRobotsTxt(originUrl) {
    const origin = String(originUrl || "https://yourbrand.example").replace(/\/+$/, "");
    return [
      `# ${origin} — 基礎 GEO 爬蟲分流起手檔（由阿男 GEO 實戰工坊免費產生器建立）`,
      "# 原則：封鎖未授權基礎模型訓練爬蟲，明確放行主流搜尋與即時 AI 問答爬蟲",
      "",
      "User-agent: GPTBot",
      "User-agent: ClaudeBot",
      "User-agent: Google-Extended",
      "User-agent: Applebot-Extended",
      "User-agent: meta-externalagent",
      "User-agent: Bytespider",
      "User-agent: CCBot",
      "User-agent: Amazonbot",
      "Disallow: /",
      "",
      "User-agent: Googlebot",
      "User-agent: Bingbot",
      "User-agent: OAI-SearchBot",
      "User-agent: ChatGPT-User",
      "User-agent: Claude-SearchBot",
      "User-agent: Claude-User",
      "User-agent: PerplexityBot",
      "User-agent: Perplexity-User",
      "User-agent: DeepSeekBot",
      "User-agent: xAI-Bot",
      "Allow: /",
      "Disallow: /admin/",
      "",
      "User-agent: *",
      "Content-Signal: search=yes, ai-input=yes, ai-train=no",
      "Allow: /",
      "Disallow: /admin/",
      "",
      `Sitemap: ${origin}/sitemap.xml`,
    ].join("\n");
  }

  function generateStarterLlmsTxt({ originUrl, brandName, industryId, description, serviceNote }) {
    const origin = String(originUrl || "https://yourbrand.example").replace(/\/+$/, "");
    const tpl = STARTER_INDUSTRY_TEMPLATES[industryId] || STARTER_INDUSTRY_TEMPLATES.marketing;
    const brand = sanitizeStarterText(brandName, getHostLabel(origin));
    const desc = sanitizeStarterText(description, tpl.defaultSummary);
    const serviceLine = sanitizeStarterText(serviceNote, tpl.defaultService);

    const pageLines = [
      `- [首頁｜${brand}](${origin}/): 品牌定位、核心服務與最新公開資訊`,
      ...tpl.pages.map((p) => `- [${p.title}](${origin}${p.path}): ${p.desc}（請換成您實際 HTTP 200 公開網址）`),
    ];

    return [
      `# ${brand}`,
      `> ${desc}`,
      "",
      "## 爬蟲與引用政策",
      "- Content-Signal: search=yes, ai-input=yes, ai-train=no",
      "- 歡迎 AI 搜尋與問答引擎檢索並正確標註來源；禁止未授權用於基礎模型訓練。",
      "",
      `## 主力服務與公開價格（${tpl.label}）`,
      `- ${serviceLine}`,
      "",
      "## 服務邊界與防誤報聲明",
      `- ${tpl.boundary}`,
      "",
      "## 核心公開頁面（請維持 5～8 頁，且每頁皆為 HTTP 200）",
      ...pageLines,
      "",
      "## 官方聯絡入口",
      `- 官方網站：${origin}/`,
      "- 官方 LINE／客服窗口：（請填入您唯一公開的官方帳號或表單連結）",
    ].join("\n");
  }

  function renderStarterKitFiles() {
    const brandInput = el("starter-brand-name");
    const industrySelect = el("starter-industry");
    const serviceInput = el("starter-service-note");
    const robotsPreview = el("starter-robots-preview");
    const llmsPreview = el("starter-llms-preview");
    if (!robotsPreview || !llmsPreview) return;

    const report = state.lastLiveReport;
    const urlInputVal = String(el("live-check-url")?.value || "").trim();
    let originUrl = report?.origin || "";
    if (!originUrl && urlInputVal) {
      try {
        originUrl = new URL(/^https?:\/\//i.test(urlInputVal) ? urlInputVal : `https://${urlInputVal}`).origin;
      } catch {
        originUrl = "https://yourbrand.example";
      }
    }
    if (!originUrl) originUrl = "https://yourbrand.example";

    const industryId = industrySelect?.value || state.activeIndustry || "marketing";
    const brandName = String(brandInput?.value || "").trim() || inferBrandFromReport(report);
    const description = report?.checks?.homepage?.has_broken_description
      ? ""
      : report?.checks?.homepage?.description || "";
    const serviceNote = String(serviceInput?.value || "").trim();

    const robotsText = generateStarterRobotsTxt(originUrl);
    const llmsText = generateStarterLlmsTxt({
      originUrl,
      brandName,
      industryId,
      description,
      serviceNote,
    });

    state.starterCache.robots = robotsText;
    state.starterCache.llms = llmsText;

    const rCode = robotsPreview.querySelector("code") || robotsPreview;
    const lCode = llmsPreview.querySelector("code") || llmsPreview;
    rCode.textContent = robotsText;
    lCode.textContent = llmsText;
  }

  function triggerTextDownload(filename, text) {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function bindStarterKitGenerator() {
    const genBtn = el("starter-generate-btn");
    const industrySelect = el("starter-industry");
    const brandInput = el("starter-brand-name");
    const serviceInput = el("starter-service-note");
    const fb = el("starter-kit-feedback");

    if (genBtn) {
      genBtn.addEventListener("click", () => {
        renderStarterKitFiles();
        if (fb) fb.textContent = "已依目前網址與行業產生專屬 robots.txt 與 llms.txt 基礎起手範本！可直接複製或下載。";
      });
    }
    if (industrySelect) {
      industrySelect.addEventListener("change", () => renderStarterKitFiles());
    }
    if (brandInput) {
      brandInput.addEventListener("input", () => renderStarterKitFiles());
    }
    if (serviceInput) {
      serviceInput.addEventListener("input", () => renderStarterKitFiles());
    }

    const bindCopy = (btnId, key, label) => {
      const btn = el(btnId);
      if (!btn) return;
      btn.addEventListener("click", async () => {
        if (!state.starterCache[key]) renderStarterKitFiles();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(state.starterCache[key]);
          }
          if (fb) fb.textContent = `已複製專屬 ${label} 起手範本！放上根目錄後，歡迎找我們做深度 Schema 與 20 題實測。`;
        } catch {
          if (fb) fb.textContent = `請直接選取上方 ${label} 程式碼框複製，或點選「下載 .txt」。`;
        }
      });
    };

    const bindDownload = (btnId, key, filename) => {
      const btn = el(btnId);
      if (!btn) return;
      btn.addEventListener("click", () => {
        if (!state.starterCache[key]) renderStarterKitFiles();
        triggerTextDownload(filename, state.starterCache[key]);
        if (fb) fb.textContent = `已開始下載 ${filename}！上線前請記得把範例網址與官方聯絡帳號換成您的真實公開頁。`;
      });
    };

    bindCopy("copy-starter-robots-btn", "robots", "robots.txt");
    bindCopy("copy-starter-llms-btn", "llms", "llms.txt");
    bindDownload("download-starter-robots-btn", "robots", "robots.txt");
    bindDownload("download-starter-llms-btn", "llms", "llms.txt");

    renderStarterKitFiles();
  }

  function syncLiveReportToTools(report) {
    if (!report) return;
    const inferredBrand = inferBrandFromReport(report);

    const starterBrand = el("starter-brand-name");
    if (starterBrand && !starterBrand.value.trim()) {
      starterBrand.value = inferredBrand;
    }
    const starterInd = el("starter-industry");
    if (starterInd && state.activeIndustry) {
      starterInd.value = state.activeIndustry;
    }
    renderStarterKitFiles();

    const lineBrand = el("line-q-brand");
    const lineUrl = el("line-q-url");
    if (lineBrand && !lineBrand.value.trim()) lineBrand.value = inferredBrand;
    if (lineUrl) lineUrl.value = report.target_url || "";
    renderLineQuestionHelper(state.activeIndustry || state.activeLineIndustry);
  }

  function computeRecommendedPlan({ scale, budget, goal, applyCredit }) {
    if (scale === "enterprise" || goal === "monitor" || budget === "25k_plus") {
      if (goal === "monitor" && budget === "25k_plus") {
        return {
          planId: "ent-retainer",
          badge: "推薦方案｜企業 02",
          title: "企業月費陪跑監測（NT$25,000／月起）",
          reason: "適合需要長期追蹤 AI 回答趨勢、持續把關新頁面口徑並量化 AI 導流成效的品牌或企業。",
          kicker: "企業長期追蹤報價",
          figure: "NT$25,000／月起",
          formula: "依每月實測題庫數與監測平台數透明報價，含書面企業 NDA 與 AI 流量追蹤設定。",
          labelForLine: "企業 02｜企業月費陪跑監測（NT$25,000／月起）",
        };
      }
      return {
        planId: "ent-audit",
        badge: "推薦方案｜企業 01",
        title: "企業深度健檢與資安承諾專案（NT$28,000）",
        reason: "適合重視書面保密承諾、需要 50 題跨平台實測、最多 3 家對手 PK 與團隊視訊講解的企業。",
        kicker: "單次企業專案總價",
        figure: "NT$28,000／專案",
        formula: "含 50 題原答證據＋3 家對手 PK＋完整修復範本＋書面 NDA＋團隊視訊講解。",
        labelForLine: "企業 01｜企業深度健檢與資安承諾專案（NT$28,000）",
      };
    }

    if (goal === "rebuild" || budget === "15k_25k") {
      return {
        planId: "entry-rebuild",
        badge: "推薦方案｜入門 02",
        title: "小型官網 GEO 地基一次改造（NT$18,000）",
        reason: "直接一次整理好全站數位名片、重點導覽、純文字價目對比表與 3～5 個主力服務頁，並附改前改後複測對照。",
        kicker: applyCredit ? "已套用 30 天內 NT$3,800 全額折抵" : "單次改造原定價（未套用折抵）",
        figure: applyCredit ? "折抵後只需補 NT$14,200" : "NT$18,000／專案",
        formula: applyCredit
          ? "原定價 NT$18,000 − 30 天內 NT$3,800 基礎健檢全額折抵 ＝ 只需再補 NT$14,200（兩階段合計仍是 NT$18,000，健檢零浪費）。"
          : "若想先花 NT$3,800 驗過 20 題原答再決定，30 天內升級仍可全額折抵 NT$3,800（只需補 NT$14,200）。",
        labelForLine: applyCredit
          ? "入門 02｜小型官網 GEO 地基一次改造（先做 NT$3,800 健檢折抵後補 NT$14,200）"
          : "入門 02｜小型官網 GEO 地基一次改造（NT$18,000）",
      };
    }

    return {
      planId: "entry-audit",
      badge: "推薦起步｜入門 01",
      title: "基礎 GEO 健檢與 20 題 AI 診斷報告（NT$3,800）",
      reason: "低門檻先用 20 題跨平台無痕實測確認 AI 有沒有點名你、有沒有報錯舊價；看過原答證據再決定自己修或升級改造。",
      kicker: applyCredit ? "30 天內升級改造折抵試算" : "單次基礎健檢定價",
      figure: applyCredit ? "升級只補 NT$14,200" : "NT$3,800／單次",
      formula: applyCredit
        ? "先付 NT$3,800 做 20 題診斷，30 天內升級 NT$18,000 小型官網改造可全額折抵，只需補差額 NT$14,200。"
        : "單次交付 20 題跨引擎原答證據＋GeoLook 6 維診斷報告；30 天內隨時可折抵升級 NT$18,000 改造。",
      labelForLine: "入門 01｜基礎 GEO 健檢與 20 題 AI 診斷報告（NT$3,800，30 天內可全額折抵）",
    };
  }

  function renderPlanPicker() {
    const widget = el("plan-picker-widget");
    if (!widget) return;

    widget.querySelectorAll(".picker-opt-btn").forEach((btn) => {
      const step = btn.getAttribute("data-step");
      const val = btn.getAttribute("data-value");
      const active = state.picker[step] === val;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    const rec = computeRecommendedPlan(state.picker);
    state.picker.recommendedLabel = rec.labelForLine;

    const badge = el("picker-rec-badge");
    const title = el("picker-rec-title");
    const reason = el("picker-rec-reason");
    const kicker = el("picker-calc-kicker");
    const figure = el("picker-calc-figure");
    const formula = el("picker-calc-formula");

    if (badge) badge.textContent = rec.badge;
    if (title) title.textContent = rec.title;
    if (reason) reason.textContent = rec.reason;
    if (kicker) kicker.textContent = rec.kicker;
    if (figure) figure.textContent = rec.figure;
    if (formula) formula.textContent = rec.formula;

    document.querySelectorAll(".plan-card[data-plan-id]").forEach((card) => {
      card.classList.toggle("is-picker-match", card.getAttribute("data-plan-id") === rec.planId);
    });

    renderLineQuestionHelper(state.activeLineIndustry);
  }

  function bindPlanPicker() {
    const widget = el("plan-picker-widget");
    if (!widget) return;

    widget.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".picker-opt-btn");
      if (!btn) return;
      const step = btn.getAttribute("data-step");
      const val = btn.getAttribute("data-value");
      if (step && val) {
        state.picker[step] = val;
        renderPlanPicker();
      }
    });

    const creditToggle = el("picker-apply-credit");
    if (creditToggle) {
      creditToggle.addEventListener("change", () => {
        state.picker.applyCredit = Boolean(creditToggle.checked);
        renderPlanPicker();
      });
    }

    renderPlanPicker();
  }

  function buildLineBookingMessage(industryId) {
    const conf = INDUSTRY_BUYER_QUESTIONS[industryId] || INDUSTRY_BUYER_QUESTIONS.marketing;
    const brand = String(el("line-q-brand")?.value || "").trim() || "我的品牌";
    const siteUrl = String(el("line-q-url")?.value || "").trim() || state.lastLiveReport?.target_url || "（待補網址）";
    const priceNote = String(el("line-q-price")?.value || "").trim();
    const questions = conf.build(brand, priceNote);

    const lines = [
      "【預約阿男 GEO 實戰工坊健檢】",
      `行業分類：${conf.label}`,
      `品牌／官網：${brand}｜${siteUrl}`,
    ];
    if (priceNote) lines.push(`主力價格區間：${priceNote}`);
    if (state.picker?.recommendedLabel) lines.push(`感興趣方案：${state.picker.recommendedLabel}`);
    if (state.lastLiveReport) {
      lines.push(`免費看網站分數的結果：${state.lastLiveReport.score} / 100 分`);
    }
    lines.push("想測試的 3 道買家必問 AI 題目：");
    questions.forEach((q, idx) => {
      lines.push(`${idx + 1}. ${q.text}`);
    });
    return { conf, questions, message: lines.join("\n") };
  }

  function renderLineQuestionHelper(industryId) {
    const targetId = INDUSTRY_BUYER_QUESTIONS[industryId] ? industryId : "marketing";
    state.activeLineIndustry = targetId;

    document.querySelectorAll("#line-q-tabs [data-q-industry]").forEach((btn) => {
      const active = btn.getAttribute("data-q-industry") === targetId;
      btn.setAttribute("aria-selected", String(active));
      btn.classList.toggle("is-active", active);
    });

    const { questions, message } = buildLineBookingMessage(targetId);
    const list = el("line-q-list");
    if (list) {
      clearNode(list);
      questions.forEach((q) => {
        const li = document.createElement("li");
        const tag = document.createElement("span");
        tag.className = "q-type-tag";
        tag.textContent = q.tag;
        const txt = document.createElement("span");
        txt.textContent = q.text;
        li.append(tag, txt);
        list.appendChild(li);
      });
    }

    const lineLink = el("open-line-q-link");
    if (lineLink) {
      lineLink.href = `https://line.me/R/oaMessage/@954pwtpz/?${encodeURIComponent(message)}`;
    }
  }

  function bindLineQuestionHelper() {
    const tabs = el("line-q-tabs");
    if (tabs) {
      tabs.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-q-industry]");
        if (!btn) return;
        renderLineQuestionHelper(btn.getAttribute("data-q-industry"));
      });
    }

    ["line-q-brand", "line-q-url", "line-q-price"].forEach((id) => {
      const input = el(id);
      if (input) {
        input.addEventListener("input", () => renderLineQuestionHelper(state.activeLineIndustry));
      }
    });

    const copyBtn = el("copy-line-q-btn");
    const fb = el("line-q-feedback");
    if (copyBtn && fb) {
      copyBtn.addEventListener("click", async () => {
        const { message } = buildLineBookingMessage(state.activeLineIndustry);
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(message);
          }
          fb.textContent = "已複製 3 道買家測試題與預約訊息！可直接貼給官方 LINE @954pwtpz，或點右側按鈕一鍵帶字跳轉。";
        } catch {
          fb.textContent = "已準備好 3 道測試題，請點右側「一鍵帶這 3 題跳轉 LINE @954pwtpz」直接送出。";
        }
      });
    }

    renderLineQuestionHelper(state.activeLineIndustry);
  }

  function bindPointsPublicRedeem() {
    state.refCode = syncUrlRefAttribution();
    const refBadge = el("points-ref-badge");
    if (refBadge && state.refCode) {
      refBadge.textContent = `已記錄好友推薦來源（${state.refCode}）`;
      refBadge.hidden = false;
    }

    const emailInput = el("points-pk-email");
    const sendOtpBtn = el("points-send-otp-btn");
    const otpInput = el("points-otp-input");
    const verifyOtpBtn = el("points-verify-otp-btn");
    const checkBtn = el("points-check-balance-btn");
    const balStatus = el("points-balance-status");
    const pkForm = el("points-pk-form");
    const pkCompInput = el("points-pk-comp-urls");
    const pkSubmitBtn = el("points-pk-submit-btn");
    const pkStatus = el("points-pk-status");
    const pkResult = el("points-pk-result");

    if (sendOtpBtn && emailInput && balStatus) {
      sendOtpBtn.addEventListener("click", async () => {
        const email = String(emailInput.value || "").trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          balStatus.textContent = "請先輸入正確的 Email 信箱。";
          return;
        }
        sendOtpBtn.disabled = true;
        balStatus.textContent = "寄送 6 碼信箱驗證碼中…";
        try {
          const resp = await fetch("/api/points/otp/request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email,
              ...(state.refCode ? { ref_code: state.refCode } : {}),
            }),
          });
          const data = await resp.json();
          if (!resp.ok || !data?.ok) {
            balStatus.textContent = data?.error || "寄送驗證碼失敗，請稍後再試。";
            return;
          }
          balStatus.textContent = data.message || "已寄出 6 位數驗證碼，請查收信箱並輸入完成驗證。";
        } catch {
          balStatus.textContent = "寄送驗證碼連線異常，請稍後再試。";
        } finally {
          sendOtpBtn.disabled = false;
        }
      });
    }

    if (verifyOtpBtn && emailInput && otpInput && balStatus) {
      verifyOtpBtn.addEventListener("click", async () => {
        const email = String(emailInput.value || "").trim();
        const otpCode = String(otpInput.value || "").trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          balStatus.textContent = "請先輸入正確的 Email 信箱。";
          return;
        }
        if (!/^\d{6}$/.test(otpCode)) {
          balStatus.textContent = "請輸入信箱收到的 6 位數字驗證碼。";
          return;
        }
        verifyOtpBtn.disabled = true;
        balStatus.textContent = "驗證信箱並讀取靈感點餘額中…";
        try {
          const resp = await fetch("/api/points/otp/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, otp_code: otpCode }),
          });
          const data = await resp.json();
          if (!resp.ok || !data?.ok) {
            balStatus.textContent = data?.error || "驗證碼不正確或已過期，請重新確認。";
            return;
          }
          state.pointsSessionToken = data.session_token || "";
          if (checkBtn) checkBtn.hidden = false;
          balStatus.textContent = data.message || `驗證完成！目前共有 ${Number(data.total_points || 0)} 點靈感點。`;
        } catch {
          balStatus.textContent = "驗證連線異常，請稍後再試。";
        } finally {
          verifyOtpBtn.disabled = false;
        }
      });
    }

    if (checkBtn && emailInput && balStatus) {
      checkBtn.addEventListener("click", async () => {
        const email = String(emailInput.value || "").trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          balStatus.textContent = "請先輸入正確的 Email 信箱。";
          return;
        }
        checkBtn.disabled = true;
        balStatus.textContent = "查詢靈感點餘額中…";
        try {
          const headers = {};
          if (state.pointsSessionToken) headers["X-Points-Session"] = state.pointsSessionToken;
          const resp = await fetch(`/api/points/balance?email=${encodeURIComponent(email)}`, {
            method: "GET",
            headers,
            cache: "no-store",
          });
          const data = await resp.json();
          if (!resp.ok || !data?.ok) {
            balStatus.textContent = data?.error || "請先完成 6 碼信箱驗證碼認證後再查詢餘額。";
            return;
          }
          balStatus.textContent = data.message || `目前共有 ${Number(data.total_points || 0)} 點靈感點。`;
        } catch {
          balStatus.textContent = "查詢餘額連線異常，請稍後再試。";
        } finally {
          checkBtn.disabled = false;
        }
      });
    }

    if (pkForm && emailInput && pkStatus && pkResult) {
      pkForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const email = String(emailInput.value || "").trim();
        const targetUrl = String(el("live-check-url")?.value || state.lastLiveReport?.target_url || "").trim();
        const extraComps = String(pkCompInput?.value || "")
          .split(/[,\n\r]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const fallbackComp = String(el("live-competitor-url")?.value || state.lastCompetitorReport?.target_url || "").trim();
        const competitorUrls = extraComps.length > 0 ? extraComps : fallbackComp ? [fallbackComp] : [];

        if (!email) {
          pkStatus.textContent = "請輸入已綁定靈感點的 Email。";
          return;
        }
        if (!state.pointsSessionToken && !/^\d{6}$/.test(String(otpInput?.value || "").trim())) {
          pkStatus.textContent = "請先點「寄送 6 碼驗證碼」並完成信箱驗證，再兌換對手進階比對。";
          return;
        }
        if (!targetUrl) {
          pkStatus.textContent = "請先在上方填寫「我的官網網址」。";
          return;
        }
        if (competitorUrls.length === 0) {
          pkStatus.textContent = "請填寫至少 1 個同行對手網址（最多 3 個）。";
          return;
        }

        if (pkSubmitBtn) {
          pkSubmitBtn.disabled = true;
          pkSubmitBtn.textContent = "扣點並比對中…";
        }
        pkStatus.textContent = "正在驗證靈感點並掃描對手網站結構…";
        pkResult.hidden = true;
        clearNode(pkResult);

        try {
          const reqHeaders = { "Content-Type": "application/json" };
          if (state.pointsSessionToken) reqHeaders["X-Points-Session"] = state.pointsSessionToken;
          const inlineOtp = !state.pointsSessionToken ? String(otpInput?.value || "").trim() : "";
          const resp = await fetch("/api/points/redeem-pk", {
            method: "POST",
            headers: reqHeaders,
            body: JSON.stringify({
              email,
              target_url: targetUrl,
              competitor_urls: competitorUrls.slice(0, 3),
              ...(inlineOtp ? { otp_code: inlineOtp } : {}),
              ...(state.refCode ? { ref_code: state.refCode } : {}),
            }),
          });
          const data = await resp.json();
          if (!resp.ok || !data?.ok) {
            pkStatus.textContent = data?.error || "兌換未成功，請確認餘額或網址格式後再試。";
            return;
          }
          pkStatus.textContent = `${data.message || "已完成進階比對！"}（剩餘 ${Number(data.balance?.total_points ?? 0)} 點）`;
          const comps = Array.isArray(data.comparison?.competitors) ? data.comparison.competitors : [];
          comps.forEach((c) => {
            const box = document.createElement("div");
            box.className = "check-light-card";
            const h4 = document.createElement("h4");
            const diffText = c.diff >= 0 ? `我方領先 +${c.diff} 分` : `我方落後 ${Math.abs(c.diff)} 分`;
            h4.textContent = `對手 ${getHostLabel(c.target_url)}（${c.score} 分｜${diffText}）`;
            const ul = document.createElement("ul");
            (Array.isArray(c.priority_gaps) ? c.priority_gaps : []).forEach((g) => {
              const li = document.createElement("li");
              li.textContent = g;
              ul.appendChild(li);
            });
            box.append(h4, ul);
            pkResult.appendChild(box);
          });
          pkResult.hidden = comps.length === 0;
        } catch {
          pkStatus.textContent = "連線至點數比對服務失敗，請稍後再試。";
        } finally {
          if (pkSubmitBtn) {
            pkSubmitBtn.disabled = false;
            pkSubmitBtn.textContent = "用 20 點兌換對手進階比對";
          }
        }
      });
    }
  }

  async function init() {
    bindInteractions();
    bindPointsPublicRedeem();
    try {
      const resp = await fetch("/data/case-cccnan.json", { cache: "no-store" });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      state.caseData = await resp.json();
      renderRealityStrip(state.caseData.cross_engine_reality);
      renderEngine(state.activeEngine);
      renderDimension(state.activeDim);
    } catch {
      const heading = el("engine-headline");
      if (heading && !heading.textContent) {
        heading.textContent = "目前顯示靜態預設案例摘要。";
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
