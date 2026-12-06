/**
 * geo-share-1：後台「分享我的網頁」卡片 — 公開站主要頁面清單與分享連結產生邏輯。
 *
 * 純函式模組（無 DOM 依賴），可直接被 `node --test` 驗證，也被 admin.js 動態 import。
 * 連結規則：
 *   - 老闆（admin）→ 原網址，不加推薦碼（沒有推薦人＝阿男直客）。
 *   - 合夥人（partner）且有推薦碼 → 網址自動加 `?ref=<推薦碼>`（站上 app.js syncUrlRefAttribution 已會接 ref）。
 *
 * 命名約束：文字不得出現「AI」「人工智慧」「優惠」「折扣」「限時」。
 */

export const SHARE_ORIGIN = "https://anangeo.com";

// 與站上 app.js syncUrlRefAttribution 相同的推薦碼格式（大寫英數字，可含 - 或 _，長度 4～32）
export const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;

// 公開站主要頁面（每一項都實際存在於 sitemap.xml）
export const PUBLIC_SHARE_PAGES = [
  { id: "home", name: "首頁", desc: "認識阿男 GEO 實戰工坊，內有 10 秒免費檢測", path: "/" },
  { id: "course", name: "實戰微課", desc: "台灣老闆 5 堂實戰微課", path: "/guides/store-owner-lesson-1/" },
  { id: "line-assistant", name: "LINE 發文幫手", desc: "LINE 發文幫手 3 分鐘教學", path: "/guides/line-assistant-guide/" },
  { id: "guide-why", name: "實戰教學", desc: "一篇看懂為什麼網路搜尋找不到你的店", path: "/guides/why-ai-misses-your-site/" },
  { id: "faq", name: "常見問答", desc: "健檢、方案與做法常見問答", path: "/faq/" },
  { id: "enterprise", name: "企業專頁", desc: "企業深度健檢與資安承諾", path: "/enterprise/" },
];

/** 去空白、轉大寫，並只收合法格式；不合法的回傳空字串。 */
export function normalizeRefCode(code) {
  const c = String(code ?? "").trim().toUpperCase();
  return REF_CODE_RE.test(c) ? c : "";
}

/** 依身分產生分享網址：合夥人且有推薦碼才帶 ?ref=，否則原網址。 */
export function buildShareUrl(path, { role = "admin", refCode = "" } = {}) {
  const p = String(path ?? "").trim();
  let base;
  if (/^https?:\/\//i.test(p)) {
    base = p;
  } else {
    base = SHARE_ORIGIN + (p.startsWith("/") ? p : `/${p}`);
  }
  if (role === "partner") {
    const ref = normalizeRefCode(refCode);
    if (ref) {
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}ref=${encodeURIComponent(ref)}`;
    }
  }
  return base;
}

/** 產生 LINE 分享網址（lineit share）。 */
export function buildLineShareUrl(url) {
  return `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(String(url ?? ""))}`;
}
