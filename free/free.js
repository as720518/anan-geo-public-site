// geo-free-land-1：/free/ 的檢查與複製。分數只來自現有的 /api/check，這裡不算分。
// 推薦碼與分享都在 /share-panel.js。
(() => {
  const TIMEOUT_MS = 40000;
  const LINE_URL = "https://line.me/R/ti/p/@954pwtpz";
  const LIGHTS = {
    green: ["綠燈", "大致讀得到，也寫得清楚。"],
    yellow: ["黃燈", "讀得到一部分，還有幾個地方可以補。"],
    red: ["紅燈", "現在比較難讀懂。先別擔心，一次改一件就好。"],
  };
  // 這些網址測到的是平台，不是店家自己的網站
  const PLATFORMS = [
    ["臉書", /(^|\.)(facebook\.com|fb\.com|fb\.me|fb\.watch|m\.me|messenger\.com)$/],
    ["IG", /(^|\.)(instagram\.com|instagr\.am|ig\.me)$/],
    ["Threads", /(^|\.)threads\.(com|net)$/],
    ["Google 地圖", /^(maps\.app\.goo\.gl|g\.page|share\.google|maps\.google\.[a-z.]+)$/],
    ["LINE", /(^|\.)(line\.me|lin\.ee)$/],
    ["YouTube", /(^|\.)(youtube\.com|youtu\.be)$/],
    ["TikTok", /(^|\.)tiktok\.com$/],
    ["蝦皮", /(^|\.)(shopee\.tw|shp\.ee)$/],
  ];

  /* ---------------- 判斷（不碰畫面） ---------------- */

  function platformOf(href) {
    let u;
    try {
      u = new URL(href);
    } catch {
      return "";
    }
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    if (/^((www\.)?google\.[a-z.]+|goo\.gl)$/.test(host) && /^\/maps(\/|$)/.test(u.pathname)) return "Google 地圖";
    return PLATFORMS.find(([, re]) => re.test(host))?.[0] || "";
  }

  function parseInput(raw) {
    let s = String(raw == null ? "" : raw).trim();
    if (!s) return { kind: "empty" };
    // 從 App 按分享複製來的，前後常常夾著文字，只取網址
    if (/\s/.test(s)) s = s.match(/https?:\/\/\S+/i)?.[0] || s;
    const url = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    if (/\s/.test(s)) return { kind: "bad" };
    try {
      const u = new URL(url);
      if (u.username || !/^[^.]+(\.[^.]+)+\.?$/.test(u.hostname)) return { kind: "bad" };
    } catch {
      return { kind: "bad" };
    }
    const name = platformOf(url);
    return name ? { kind: "platform", name } : { kind: "ok", url };
  }

  function readReport(report) {
    if (!report || report.ok !== true || !Number.isFinite(report.score)) return { kind: "failed" };
    const home = report.checks?.homepage || {};
    const name = platformOf(home.final_url || "");
    if (name) return { kind: "platform", name };
    // 首頁打不開時，檢查仍可能給大門與導覽的分數，單看數字會誤會，所以不顯示
    if (!(home.http_status >= 200 && home.http_status < 300)) return { kind: "unreadable" };
    let host = "";
    try {
      host = new URL(report.target_url).hostname.replace(/^www\./, "");
    } catch {
      host = "";
    }
    return { kind: "score", score: Math.max(0, Math.min(100, Math.round(report.score))), light: LIGHTS[report.grade_light] ? report.grade_light : "red", host };
  }

  function questions(shop, place) {
    const a = String(shop || "").trim() || "○○";
    const b = String(place || "").trim() || "○○";
    return [`我想找${b}，有推薦的店嗎？`, `你知道「${a}」這家店嗎？在哪裡、做什麼、價格大概多少？`, `你剛剛講的「${a}」，是從哪些網頁看到的？`];
  }

  window.AnanFree = Object.freeze({ parseInput, readReport, questions });

  /* ---------------- 畫面 ---------------- */

  const $ = (id) => document.getElementById(id);
  const form = $("free-form");
  if (!form) return;
  const input = $("free-url");
  const submit = $("free-submit");
  const hint = $("free-hint");
  const result = $("free-result");
  const panel = form.closest(".panel");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scrollTo = (node, block) => node.scrollIntoView({ behavior: calm ? "auto" : "smooth", block });

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function link(className, text, href, outside) {
    const a = el("a", className, text);
    a.href = href;
    if (outside) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    return a;
  }

  function say(message) {
    hint.textContent = message;
    hint.hidden = !message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  function goNoSite(name) {
    const notice = $("no-site-notice");
    notice.textContent = `你剛剛填的是${/^[A-Z]/.test(name) ? " " : ""}${name}的網址，沒有拿去打分數。`;
    notice.hidden = false;
    scrollTo($("no-site"), "start");
    $("no-site-title").focus({ preventScroll: true });
  }

  function clearResult() {
    result.hidden = true;
    panel.classList.remove("has-score");
    submit.textContent = "免費看看";
  }

  function showMessage(title, text, actions) {
    const box = el("div", "result-note");
    box.append(el("h2", "", title), el("p", "", text), ...actions);
    result.replaceChildren(box);
    result.hidden = false;
  }

  function showScore(res, url) {
    const [label, line] = LIGHTS[res.light];
    const num = el("p", "score-num");
    const strong = el("strong", "", String(res.score));
    num.append(strong, el("span", "", "／100"));
    const bar = el("div", "score-bar");
    bar.setAttribute("aria-hidden", "true");
    const fill = el("i", `is-${res.light}`);
    bar.append(fill);
    const light = el("p", "score-light");
    light.append(el("b", `is-${res.light}`, label), line);
    const actions = el("div", "result-actions");
    actions.append(link("btn", "傳給開店的朋友", "#share"), link("btn btn-line", "看要改哪裡", `/all/?url=${encodeURIComponent(url)}#live-check`));
    const card = el("div", "score-live");
    card.append(el("p", "score-host", res.host), num, bar, light, actions, el("p", "small", "「看要改哪裡」會到檢查頁再跑一次。每一項的明細要留 Email 才打開，一樣免費。"));
    result.replaceChildren(card);
    result.hidden = false;
    panel.classList.add("has-score");
    submit.textContent = "換一個網址";
    requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${res.score}%`; }));
  }

  function busy(on) {
    submit.disabled = on;
    submit.textContent = on ? "正在看…" : "免費看看";
    form.setAttribute("aria-busy", String(on));
    form.classList.toggle("is-busy", on);
  }

  async function check(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const resp = await fetch(`/api/check?url=${encodeURIComponent(url)}`, { cache: "no-store", headers: { Accept: "application/json" }, signal: ctrl.signal });
      const data = await resp.json().catch(() => null);
      if (resp.status === 400) return { kind: "bad" };
      return readReport(data);
    } catch {
      return { kind: "failed" };
    } finally {
      clearTimeout(timer);
    }
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (submit.disabled) return;
    const got = parseInput(input.value);
    clearResult();
    say("");
    const incomplete = "這個網址好像不完整。請從瀏覽器上方整段複製過來，像 https://你的店名.com 這樣。";
    if (got.kind === "platform") return goNoSite(got.name);
    if (got.kind !== "ok") {
      say(got.kind === "empty" ? "先填你的網址，像 https://你的店名.com 這樣。" : incomplete);
      input.focus();
      return;
    }
    busy(true);
    const res = await check(got.url);
    busy(false);
    if (res.kind === "platform") return goNoSite(res.name);
    if (res.kind === "bad") {
      say(incomplete);
      input.focus();
      return;
    }
    const ask = () => link("quiet-link", "把網址傳給阿男，請他本人看", LINE_URL, true);
    if (res.kind === "score") showScore(res, got.url);
    else if (res.kind === "unreadable") showMessage("這次打不開這個網址", "所以先不給分數。看一下有沒有打錯字；用手機打得開的話，可能是網站擋住了這個檢查。", [ask()]);
    else showMessage("這次沒有跑完", "不是你的網站有問題。等一下再按一次就好。", [ask()]);
    scrollTo(panel, window.innerWidth < 761 ? "start" : "center");
  });

  /* ---------------- 三個問題 ---------------- */

  const shop = $("shop-name");
  const place = $("shop-place");
  const bubbles = [...document.querySelectorAll("[data-question]")];

  function refill() {
    questions(shop.value, place.value).forEach((q, i) => { bubbles[i].textContent = q; });
  }
  shop.addEventListener("input", refill);
  place.addEventListener("input", refill);
  refill(); // 按上一頁回來時，瀏覽器會留著填過的字

  document.querySelectorAll("[data-copy]").forEach((btn, i) => {
    let timer = 0;
    btn.setAttribute("aria-label", `複製第 ${i + 1} 個問題`);
    btn.addEventListener("click", async () => {
      const ok = await window.AnanShare?.copyText(bubbles[i].textContent);
      clearTimeout(timer);
      btn.classList.toggle("is-done", ok === true);
      btn.textContent = ok ? "已複製" : "請長按上面的字";
      timer = setTimeout(() => {
        btn.classList.remove("is-done");
        btn.textContent = "複製";
      }, 2400);
    });
  });
})();
