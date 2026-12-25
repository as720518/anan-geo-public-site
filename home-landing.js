// geo-home-live-1：新精簡首頁（/）與導流落地頁（/from-video/、/from-card/）共用腳本
// 1. 保留舊首頁全部錨點與報告連結（/#live-check、/#dashboard、/#services、/#guides、/#contact、?report=… 等），自動轉往 /all/ 或 /articles/
// 2. 保留合作夥伴推薦碼 ?ref= 歸因追蹤
// 3. 強化「免費 10 秒健檢」表單：自動補齊 https:// 後導向 /all/?url=...#live-check 立即執行原健檢工具
(() => {
  const REF_STORAGE_KEY = "anangeo_ref_attribution_v1";
  const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;

  const LEGACY_ALL_HASHES = new Set([
    "#live-check",
    "#self-check",
    "#starter-kit-box",
    "#industry-competitor-picker",
    "#dashboard",
    "#reality-strip",
    "#engine-tablist",
    "#audit-dim-list",
    "#five-steps-grid",
    "#services",
    "#plan-picker-widget",
    "#plan-comparison-table",
    "#agency-partner-box",
    "#contact",
    "#line-q-helper",
    "#guides",
    "#article-1",
    "#article-2",
    "#article-3",
    "#article-4",
    "#article-5",
    "#article-6",
    "#faq-preview",
    "#faq3-entry-audit-title",
    "#faq3-self-title",
    "#faq3-semi-title",
    "#faq3-full-geo-title",
    "#entry-audit",
    "#entry-rebuild",
    "#ent-audit",
    "#ent-retainer",
    "#secretary-privacy",
    "#category-hub",
    "#course-quick-entry",
  ]);

  function forwardLegacyHomeRoutes() {
    const path = window.location.pathname || "/";
    if (path !== "/" && path !== "/index.html") return false;
    try {
      const sp = new URLSearchParams(window.location.search || "");
      const hash = decodeURIComponent(window.location.hash || "");

      if (hash === "#relay-updates") {
        window.location.replace("/articles/");
        return true;
      }
      const promoMatch = hash.match(/^#(?:relay-)?(prm_[a-zA-Z0-9_-]+)$/);
      if (promoMatch) {
        window.location.replace(`/articles/${promoMatch[1]}/`);
        return true;
      }
      if (sp.get("report")) {
        window.location.replace(`/all/${window.location.search}${hash || "#live-check"}`);
        return true;
      }
      if (LEGACY_ALL_HASHES.has(hash)) {
        window.location.replace(`/all/${window.location.search}${hash}`);
        return true;
      }
    } catch {
      // 略過異常網址編碼
    }
    return false;
  }

  function syncUrlRefAttribution() {
    try {
      const sp = new URLSearchParams(window.location.search || "");
      const fromUrl = String(sp.get("ref") || "").trim().toUpperCase();
      if (fromUrl && REF_CODE_RE.test(fromUrl)) {
        window.localStorage?.setItem(
          REF_STORAGE_KEY,
          JSON.stringify({ refCode: fromUrl, savedAt: Date.now() })
        );
        document.cookie = `anangeo_ref=${encodeURIComponent(fromUrl)}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax`;
        fetch("/api/points/ref", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ref_code: fromUrl }),
        }).catch(() => {});
      }
    } catch {
      // 無痕模式略過
    }
  }

  function looksLikeSiteUrl(raw) {
    if (!raw || /\s/.test(raw)) return false;
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      return !u.username && /^[^.]+(\.[^.]+)+$/.test(u.hostname);
    } catch {
      return false;
    }
  }

  function bindQuickCheckForm() {
    const form = document.getElementById("quick-check-form");
    if (!form) return;
    // free-check-1：頁面有放提示欄（/free-check/）才先看網址寫得完不完整；首頁與導流頁沒有提示欄，行為不變
    const hint = form.querySelector("[data-quick-check-hint]");
    form.addEventListener("submit", (ev) => {
      const input = form.querySelector('input[name="url"]');
      if (!input) return;
      const raw = String(input.value || "").trim();
      if (hint) {
        const ok = looksLikeSiteUrl(raw);
        hint.hidden = ok;
        if (!ok) {
          ev.preventDefault();
          hint.textContent = raw
            ? "這個網址好像不完整。請填像 https://你的店名.com 這樣的網址，中間不要有空格。從瀏覽器上方整段複製過來最準。"
            : "先填你的網址，像 https://你的店名.com 這樣，再按一次就可以。";
          input.setAttribute("aria-invalid", "true");
          input.focus();
          return;
        }
        input.removeAttribute("aria-invalid");
      }
      if (!raw) return;
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      ev.preventDefault();
      window.location.assign(`/all/?url=${encodeURIComponent(normalized)}#live-check`);
    });
  }

  if (forwardLegacyHomeRoutes()) return;
  window.addEventListener("hashchange", forwardLegacyHomeRoutes);
  syncUrlRefAttribution();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindQuickCheckForm);
  } else {
    bindQuickCheckForm();
  }
})();
