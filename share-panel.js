// geo-share-1：全站共用的分享元件（樣式在 /share-panel.css，由這支自己載入，頁面只要放一行 script）
// 1. 記推薦碼：網址帶 ?ref= 就記下來，規則同 home-landing.js；存進 pay.js 會讀的 anangeo_ref_code_v1
// 2. 頂欄放一顆「分享」；頁面有 <div data-share-end></div> 的地方放一塊「傳給一個開店的朋友」
// 3. 連結只用這一頁的乾淨路徑；有登入錢包且查得到碼，才加上自己的 ?ref=。別人的碼只記歸屬，不會帶進連結
// 只想記推薦碼、不放分享鍵的頁面：<script src="/share-panel.js" data-share="off" defer>
(() => {
  const ORIGIN = "https://anangeo.com";
  const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;
  const REF_STORAGE_KEY = "anangeo_ref_code_v1";
  const LOOKUP_TIMEOUT_MS = 3000;
  const LOGIN_URL = "/wallet/?from=geo#share";
  // 就算誤放了程式，這些頁面也不會出現分享鍵
  const PRIVATE_PATH_RE = /^\/(?:admin|pay|wallet|desk|api|terms|privacy|data-deletion|guides\/store-owner-vip)(?:\/|$)/i;

  const NOTE = {
    mine: "朋友從你的連結進來，會記得是你介紹的。",
    guest: "後分享，會記得是你介紹的。", // 前面接「登入」連結
    pending: "你的推薦碼還在準備中，先傳這條也可以。",
    failed: "現在查不到你的推薦碼，先傳這條也可以，朋友一樣打得開。",
  };

  /* ---------------- 網址 ---------------- */

  function normalizeRef(raw) {
    const code = String(raw == null ? "" : raw).trim().toUpperCase();
    return REF_CODE_RE.test(code) ? code : "";
  }

  /** 只留路徑：?ref、utm、url、report、權杖與 # 後面的全部不要。 */
  function cleanPageUrl(href) {
    let path = "/";
    try {
      path = new URL(String(href), ORIGIN).pathname.replace(/\/index\.html$/i, "/");
    } catch {
      path = "/";
    }
    return ORIGIN + path;
  }

  function withRef(url, code) {
    const ref = normalizeRef(code);
    return ref ? `${url}?ref=${encodeURIComponent(ref)}` : url;
  }

  function lineShareUrl(url, words) {
    return `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}${words ? `&text=${encodeURIComponent(words)}` : ""}`;
  }

  /** 一句話加連結；沒有那句話就只有連結。 */
  function shareText(words, url) {
    return words ? `${words}\n${url}` : url;
  }

  /** 畫面上把中文網址顯示成看得懂的字；複製出去的一律是原本的編碼網址。 */
  function readableUrl(url) {
    try {
      return decodeURI(url);
    } catch {
      return url;
    }
  }

  function isPrivatePath(pathname) {
    return PRIVATE_PATH_RE.test(String(pathname || ""));
  }

  /* ---------------- 記推薦碼（規則同 home-landing.js：有合格的 ?ref= 才記，最後點的為準，30 天） ---------------- */

  function rememberIncomingRef() {
    try {
      const code = normalizeRef(new URLSearchParams(window.location.search || "").get("ref"));
      if (!code) return;
      window.localStorage?.setItem(REF_STORAGE_KEY, JSON.stringify({ refCode: code, savedAt: Date.now() }));
      document.cookie = `anangeo_ref=${encodeURIComponent(code)}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax`;
      // 首頁類與 /all/ 已經有程式會通報，不重複送
      if (document.querySelector('script[src*="home-landing.js"], script[src*="app.js"]')) return;
      fetch("/api/points/ref", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref_code: code }),
      }).catch(() => {});
    } catch {
      // 無痕模式略過
    }
  }

  /* ---------------- 我的連結 ---------------- */

  let asking = null; // 只共用「正在問」的那一次；問完就丟，不留碼（別的分頁可能已經登出或換人）

  /** fresh：剛從別的分頁回來，連正在問的那一次也不算數，重新問。 */
  function lookup(fresh) {
    if (asking && !fresh) return asking;
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    let timer = 0;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        ctrl?.abort();
        resolve({ state: "failed", ref: "" });
      }, LOOKUP_TIMEOUT_MS);
    });
    const ask = Promise.resolve()
      .then(() => fetch("/api/wallet/share", { credentials: "same-origin", cache: "no-store", ...(ctrl ? { signal: ctrl.signal } : {}) }))
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) => {
        if (!data || data.ok !== true) return { state: "failed", ref: "" };
        if (data.logged_in !== true) return { state: "guest", ref: "" };
        const ref = normalizeRef(data.ref_code);
        return ref ? { state: "mine", ref } : { state: "pending", ref: "" };
      })
      .catch(() => ({ state: "failed", ref: "" }));
    const mine = Promise.race([ask, timeout]).then((res) => {
      clearTimeout(timer);
      if (asking === mine) asking = null;
      return res;
    });
    asking = mine;
    return mine;
  }

  /** 給別頁重用：{ url, ref, state }。查不到碼一樣會給乾淨連結。 */
  function getLink(fresh) {
    const base = cleanPageUrl(window.location.href);
    return lookup(fresh === true).then((res) => ({ url: withRef(base, res.ref), ref: res.ref, state: res.state }));
  }

  /* ---------------- 畫面小工具 ---------------- */

  const ICONS = {
    share: '<path d="M12 15.5V4M7.8 7.8 12 3.6l4.2 4.2M6 11.5H5.2A1.7 1.7 0 0 0 3.5 13.2v5.6a1.7 1.7 0 0 0 1.7 1.7h13.6a1.7 1.7 0 0 0 1.7-1.7v-5.6a1.7 1.7 0 0 0-1.7-1.7H18"/>',
    copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.4"/><path d="M15.5 8.5V5.9a2.4 2.4 0 0 0-2.4-2.4H5.9a2.4 2.4 0 0 0-2.4 2.4v7.2a2.4 2.4 0 0 0 2.4 2.4h2.6"/>',
    done: '<path d="m4.5 12.8 5 5 10-11"/>',
    line: '<path d="M12 3.8c-5 0-9 3.2-9 7.2 0 3.6 3.2 6.6 7.5 7.1.3.1.7.2.8.5.1.2 0 .6 0 .8l-.1.9c0 .3-.2 1 .9.5s6-3.5 8.2-6.1C20.5 13.7 21 12.3 21 11c0-4-4-7.2-9-7.2Z"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const span = el("span", `share-icon share-icon-${name}`);
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = `<svg viewBox="0 0 24 24" focusable="false">${ICONS[name]}</svg>`; // 只放上面寫死的圖示
    return span;
  }

  function action(tag, kind, iconName, label) {
    const node = el(tag, `share-action share-action-${kind}`);
    if (tag === "button") node.type = "button";
    const text = el("span", "share-action-label", label);
    node.append(icon(iconName), text);
    return node;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // LINE 內建瀏覽器等不給用剪貼簿的，改用舊方法
    }
    const area = el("textarea", "share-offscreen");
    area.value = text;
    area.setAttribute("readonly", "");
    (document.querySelector("dialog.share-panel[open]") || document.body).append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }

  function pageInfo() {
    const meta = (prop) => document.querySelector(`meta[property="${prop}"]`)?.getAttribute("content") || "";
    const title = (meta("og:title") || document.title || "").replace(/｜阿男 GEO 實戰工坊$/, "").trim();
    let image = meta("og:image");
    try {
      // 自家的圖走同一個網站，本機與預覽站也看得到
      const u = new URL(image, ORIGIN);
      image = u.origin === ORIGIN ? u.pathname : u.href;
    } catch {
      image = "";
    }
    return { title, image };
  }

  /* ---------------- 連結＋按鈕（面板與文末共用） ---------------- */

  const boxes = []; // 這一頁的面板與文末；要更新就一起更新，不會一個新一個舊

  /** getWords：頁面有放幾句話可選時（/free/），複製與傳送會帶上選到的那一句。 */
  function createLinkBox(getWords) {
    const words = () => (getWords ? getWords() : "");
    const copyLabel = getWords ? "複製文字和連結" : "複製連結";
    const root = el("div", "share-box");
    const label = el("p", "share-label", "這一頁的連結");
    const link = el("p", "share-url");
    link.tabIndex = 0;
    const note = el("p", "share-note");
    note.setAttribute("aria-live", "polite");
    const actions = el("div", "share-actions");
    const copyBtn = action("button", "copy", "copy", copyLabel);
    const lineBtn = action("a", "line", "line", "傳給 LINE 朋友");
    lineBtn.target = "_blank";
    lineBtn.rel = "noopener noreferrer";
    actions.append(copyBtn, lineBtn);
    let moreBtn = null;
    if (typeof navigator.share === "function") {
      moreBtn = action("button", "more", "share", "更多");
      actions.append(moreBtn);
    }
    root.append(label, link, note, actions);

    let current = "";
    let copyTimer = 0;
    let turn = 0; // 只收最後一次問到的結果

    /** 收掉舊連結：還沒問到現在是誰之前，看不到也複製不到上一個人的碼。 */
    function wipe() {
      link.style.minHeight = link.offsetHeight ? `${link.offsetHeight}px` : ""; // 高度先留著，面板不會跳一下
      current = "";
      link.replaceChildren();
      resetCopy();
      setBusy(true);
    }

    function resetCopy() {
      clearTimeout(copyTimer);
      copyBtn.classList.remove("is-done");
      const text = copyBtn.querySelector(".share-action-label");
      text.textContent = copyLabel;
      copyBtn.replaceChildren(icon("copy"), text);
    }

    function setBusy(busy) {
      root.classList.toggle("is-loading", busy);
      root.setAttribute("aria-busy", String(busy));
      copyBtn.disabled = busy;
      if (moreBtn) moreBtn.disabled = busy;
      if (busy) lineBtn.removeAttribute("href");
    }

    function show(res) {
      current = res.url;
      link.style.minHeight = "";
      label.textContent = res.ref ? "你的推薦連結" : "這一頁的連結";
      const cut = res.ref ? res.url.indexOf("?ref=") : res.url.length;
      link.replaceChildren(el("span", "", readableUrl(res.url.slice(0, cut))));
      if (res.ref) link.append(el("wbr"), el("strong", "", res.url.slice(cut)));
      lineBtn.href = lineShareUrl(res.url, words());
      note.replaceChildren();
      if (res.state === "guest") {
        const login = el("a", "", "登入");
        login.href = LOGIN_URL;
        note.append(login, NOTE.guest);
      } else {
        note.textContent = NOTE[res.state];
      }
      setBusy(false);
    }

    function selectLink() {
      const range = document.createRange();
      range.selectNodeContents(link);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }

    link.addEventListener("click", selectLink);
    // 自己選字複製，拿到的也是完整的編碼網址（中文網址貼到 LINE 才不會斷掉）
    link.addEventListener("copy", (ev) => {
      if (!current || !ev.clipboardData) return;
      ev.clipboardData.setData("text/plain", current);
      ev.preventDefault();
    });

    copyBtn.addEventListener("click", async () => {
      const asked = turn;
      const ok = await copyText(shareText(words(), current));
      if (asked !== turn) return; // 複製途中連結換過了，不顯示舊的「已複製」
      const text = copyBtn.querySelector(".share-action-label");
      clearTimeout(copyTimer);
      copyBtn.classList.toggle("is-done", ok);
      copyBtn.replaceChildren(icon(ok ? "done" : "copy"), text);
      text.textContent = ok ? "已複製，去貼給朋友" : "請長按上面的連結複製";
      if (!ok) selectLink();
      copyTimer = setTimeout(resetCopy, 2600);
    });

    moreBtn?.addEventListener("click", () => {
      navigator.share({ title: pageInfo().title, url: current, ...(getWords ? { text: words() } : {}) }).catch(() => {}); // 使用者自己取消也會走到這裡
    });

    const box = {
      root,
      used: false, // 問過一次才需要跟著更新
      wipe,
      /** 換一句話：LINE 的連結跟著換，「已複製」收回來 */
      reword() {
        if (!current) return;
        resetCopy();
        lineBtn.href = lineShareUrl(current, words());
      },
      load(fresh) {
        const mine = (turn += 1);
        box.used = true;
        wipe();
        return getLink(fresh).then((res) => {
          if (mine === turn) show(res);
        });
      },
    };
    setBusy(true);
    boxes.push(box);
    return box;
  }

  /** 看得到的連結一起重問；fresh 只給第一個，後面的共用同一次。 */
  function refreshBoxes(fresh) {
    boxes.filter((box) => box.used).forEach((box, i) => box.load(fresh && i === 0));
  }

  /** 離開過這個分頁（可能去錢包登出或換人）再回來：連結重問一次。 */
  function watchReturn() {
    let away = false;
    const leave = () => {
      away = true;
    };
    const back = () => {
      if (!away) return;
      away = false;
      refreshBoxes(true);
    };
    document.addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? leave : back)());
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", back);
  }

  /* ---------------- 面板 ---------------- */

  let panel = null;

  function buildPanel() {
    const dialog = el("dialog", "share-panel");
    dialog.setAttribute("aria-labelledby", "share-panel-title");
    const head = el("div", "share-head");
    const title = el("h2", "", "把這一頁傳給朋友");
    title.id = "share-panel-title";
    const close = el("button", "share-close");
    close.type = "button";
    close.setAttribute("aria-label", "關閉");
    close.append(icon("close"));
    head.append(title, close);

    const info = pageInfo();
    const page = el("div", "share-page");
    if (info.image) {
      const img = el("img");
      img.alt = "";
      img.width = 104;
      img.height = 55;
      img.decoding = "async";
      img.addEventListener("error", () => img.remove());
      img.src = info.image;
      page.append(img);
    }
    page.append(el("p", "", info.title));

    const box = createLinkBox();
    dialog.append(head, page, box.root);
    document.body.append(dialog);

    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (ev) => {
      if (ev.target === dialog) dialog.close(); // 點旁邊暗的地方也能關
    });
    dialog.addEventListener("close", () => document.documentElement.classList.remove("share-lock"));
    return { dialog, box };
  }

  function openPanel(anchor) {
    panel = panel || buildPanel();
    const { dialog, box } = panel;
    if (dialog.open) return;
    // 電腦版貼在分享鍵下面；手機版從底部上來（樣式決定）
    const rect = anchor?.getBoundingClientRect?.();
    if (rect) {
      const below = Math.max(rect.bottom, anchor.closest("header")?.getBoundingClientRect().bottom || 0);
      dialog.style.setProperty("--share-top", `${Math.round(below + 10)}px`);
      dialog.style.setProperty("--share-right", `${Math.max(16, Math.round(document.documentElement.clientWidth - rect.right))}px`);
    }
    document.documentElement.classList.add("share-lock");
    box.used = true;
    refreshBoxes(false); // 文末那一塊也一起更新
    dialog.showModal();
  }

  /* ---------------- 放到頁面上 ---------------- */

  function mountTopButton() {
    const bar = document.querySelector(".site-header .header-inner, .topbar .topbar-inner");
    if (!bar || bar.querySelector(".share-top")) return;
    const btn = el("button", "share-top");
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-label", "分享這一頁");
    btn.append(icon("share"), el("span", "", "分享"));
    btn.addEventListener("click", () => openPanel(btn));
    bar.classList.add("has-share");
    bar.insertBefore(btn, bar.querySelector(".nav-toggle, .topbar-line"));
    const nav = bar.querySelector(".site-nav");
    if (!nav || typeof window.matchMedia !== "function") return;
    const narrow = window.matchMedia(`(max-width: ${nav.children.length >= 10 ? 1190 : 960}px)`);
    const fit = () => bar.classList.toggle("is-compact", narrow.matches);
    narrow.addEventListener?.("change", fit);
    fit();
  }

  function mountEndBlock(slot) {
    const choices = document.querySelector("[data-share-words]"); // 頁面自己有標題和幾句話，這裡只放連結與按鈕
    const box = createLinkBox(choices ? () => choices.querySelector("input:checked")?.value || "" : null);
    let section = box.root;
    if (choices) {
      choices.addEventListener("change", box.reword);
    } else {
      section = el("section", "share-end");
      section.setAttribute("aria-label", "分享這一頁");
      const copy = el("div", "share-end-copy");
      copy.append(el("h2", "", "覺得有用，傳給一個開店的朋友"), el("p", "", "他可能也正在找這個答案。"));
      section.append(copy, box.root);
    }
    slot.replaceChildren(section);
    // 快看到這一塊時才查，不拖慢開頁
    if (typeof IntersectionObserver !== "function") {
      box.load();
      return;
    }
    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        seen.disconnect();
        box.load();
      },
      { rootMargin: "400px 0px" }
    );
    seen.observe(section);
  }

  /** 樣式好了才放分享鍵，不會閃一下沒樣式的按鈕；樣式載不到也照樣放，功能不受影響。 */
  function loadStyle() {
    return new Promise((resolve) => {
      const link = el("link");
      link.rel = "stylesheet";
      link.href = "/share-panel.css";
      link.onload = resolve;
      link.onerror = resolve;
      document.head.append(link);
    });
  }

  async function mount() {
    const robots = document.querySelector('meta[name="robots"]')?.getAttribute("content") || "";
    if (isPrivatePath(window.location.pathname) || /noindex/i.test(robots)) return;
    await loadStyle();
    mountTopButton();
    document.querySelectorAll("[data-share-end]").forEach(mountEndBlock);
    watchReturn();
  }

  window.AnanShare = Object.freeze({ cleanPageUrl, withRef, lineShareUrl, shareText, normalizeRef, isPrivatePath, getLink, copyText, open: openPanel });

  rememberIncomingRef();
  if (document.currentScript?.getAttribute("data-share") === "off") return;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
