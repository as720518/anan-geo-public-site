// geo-radar-1（2026-11-28）：官網貼文分頁「🔎 問題雷達」
// 列出本週熱門的真實提問（自己改寫過的摘要）→「寫成解決文章」帶進 ✨ 文章助手產生草稿（不自動發布）
// →「擬一則友善回覆」只產生草稿給站長自己去回（不自動留言）。
// 來源：手動貼網址（不去抓那個網站）＋ Threads 官方關鍵字搜尋（權限開通後）。

const SITE_LABEL = { threads: "Threads", ptt: "PTT", dcard: "Dcard", mobile01: "Mobile01", other: "網頁" };

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(u) {
  try {
    const x = new URL(String(u || ""));
    return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : "#";
  } catch {
    return "#";
  }
}

function fireInput(el) {
  if (!el || typeof el.dispatchEvent !== "function") return;
  try {
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } catch {}
}

/** 帶進文章助手的提詞（≤1000 字） */
export function buildArticleIdea(q) {
  const lines = [
    `最近有店家在網路上問：「${q.title}」`,
    q.summary ? `情況：${q.summary}` : "",
    "請寫一篇解決這個問題的官網文章：先同理老闆的心情，再給 2～3 個老闆自己今天就能做的步驟，最後溫和收尾、不催單。",
  ].filter(Boolean);
  return Array.from(lines.join("\n")).slice(0, 1000).join("");
}

function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`;
}

export function initGeoRadar({ doc = globalThis.document, fetchFn = globalThis.fetch?.bind(globalThis), autoload = true } = {}) {
  const $ = (id) => doc.getElementById(id);
  const root = $("geo-radar");
  if (!root) return null;
  const els = {
    list: $("gr-list"),
    status: $("gr-status"),
    usage: $("gr-usage"),
    searchBtn: $("gr-search-btn"),
    pasteUrl: $("gr-paste-url"),
    pasteText: $("gr-paste-text"),
    pasteHeat: $("gr-paste-heat"),
    pasteBtn: $("gr-paste-btn"),
    keywords: $("gr-keywords"),
    kwInput: $("gr-kw-input"),
    kwAdd: $("gr-kw-add"),
    replyBox: $("gr-reply-box"),
    replyText: $("gr-reply-text"),
    replyCopy: $("gr-reply-copy"),
    // 文章助手
    idea: $("gw-idea"),
    writeBtn: $("gw-write-btn"),
  };
  const st = { questions: [], keywords: [], busy: false, loaded: false };

  function setStatus(text, kind = "info") {
    if (!els.status) return;
    els.status.textContent = text;
    els.status.dataset.kind = kind;
    els.status.hidden = !text;
  }
  async function api(url, opts = {}) {
    const res = await fetchFn(url, {
      credentials: "same-origin",
      headers: { Accept: "application/json", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
      ...opts,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {}
    return { status: res.status, ok: res.ok, data };
  }
  function authMsg(status) {
    if (status === 401) return "登入後才看得到問題雷達。";
    if (status === 403) return "問題雷達只有站長能用。";
    return "";
  }

  function renderUsage(page) {
    if (!els.usage) return;
    const u = page?.usage;
    const s = page?.search_status;
    const searchText =
      s?.available === true ? "Threads 自動搜尋：正常" : s?.available === false ? "Threads 自動搜尋：未開通（先用手動貼網址）" : "Threads 自動搜尋：還沒試過";
    els.usage.textContent = u ? `${searchText}｜今天搜 ${u.used}／${u.limit} 次` : searchText;
  }

  function renderKeywords() {
    if (!els.keywords) return;
    els.keywords.innerHTML = st.keywords
      .map((k) => `<span class="gr-chip">${esc(k)}<button type="button" class="gr-chip-x" data-kw-remove="${esc(k)}" aria-label="刪除 ${esc(k)}">×</button></span>`)
      .join("");
  }

  function renderList() {
    if (!els.list) return;
    if (!st.questions.length) {
      els.list.innerHTML = `<p class="gr-empty">本週還沒有收集到問題。看到有人問「官網沒人看」「Google 搜不到」這類問題，把網址和重點貼到下面，我幫你整理。</p>`;
      return;
    }
    els.list.innerHTML = st.questions
      .map((q, i) => {
        const srcs = (q.sources || [])
          .slice(0, 5)
          .map(
            (s) =>
              `<a class="gr-src" href="${esc(safeHref(s.url))}" target="_blank" rel="noopener noreferrer nofollow">${esc(SITE_LABEL[s.site] || "網頁")}</a>`
          )
          .join("");
        return `<article class="gr-card" data-q-idx="${i}">
  <div class="gr-rank">#${i + 1}</div>
  <h4 class="gr-q-title">${esc(q.title)}</h4>
  <p class="gr-q-summary">${esc(q.summary)}</p>
  <div class="gr-meta"><span>${esc(q.industry)}</span><span>🔥 熱度 ${esc(q.heat)}</span><span>${esc(q.source_count)} 則來源</span><span>${esc(fmtDate(q.last_seen))}</span></div>
  <div class="gr-srcs">${srcs}</div>
  <div class="gr-actions">
    <button type="button" class="gr-big-btn gr-primary" data-act="article" data-q-idx="${i}">✍️ 寫成解決文章</button>
    <button type="button" class="gr-big-btn" data-act="reply" data-q-idx="${i}">💬 擬一則友善回覆</button>
    <button type="button" class="gr-small-btn" data-act="done" data-q-idx="${i}">✓ 已處理</button>
  </div>
</article>`;
      })
      .join("");
  }

  async function refresh() {
    try {
      const r = await api("/api/admin/radar");
      if (!r.ok || !r.data?.ok) {
        setStatus(authMsg(r.status) || r.data?.error || `讀取失敗（HTTP ${r.status}）`, r.status === 401 ? "info" : "error");
        return;
      }
      st.loaded = true;
      st.questions = r.data.questions || [];
      st.keywords = r.data.keywords || [];
      renderUsage(r.data);
      renderKeywords();
      renderList();
      if (r.data.search_status?.available === false) setStatus(`${r.data.search_status.message} ${r.data.manual_hint}`, "info");
      else setStatus("");
    } catch {
      setStatus("網路不穩，問題雷達讀不到，請稍後再試。", "error");
    }
  }

  /** 寫成解決文章：把問題帶進文章助手，按「幫我寫成貼文」（只產生草稿、填進表單，不發布） */
  async function writeArticle(q) {
    if (!q) return;
    if (!els.idea || !els.writeBtn) {
      setStatus("找不到文章助手，請重新整理頁面。", "error");
      return;
    }
    els.idea.value = buildArticleIdea(q);
    if (els.idea.dataset) els.idea.dataset.fromRadar = "1";
    fireInput(els.idea);
    setStatus(`已把「${q.title}」帶進下面的文章助手，正在寫草稿…寫好會填進表單，不會自動發布。`, "ok");
    els.idea.scrollIntoView?.({ behavior: "smooth", block: "center" });
    await els.writeBtn.click?.();
  }

  async function draftReply(q) {
    if (!q || st.busy) return;
    st.busy = true;
    setStatus("擬回覆中…");
    try {
      const r = await api("/api/admin/radar/reply", { method: "POST", body: JSON.stringify({ question_id: q.id }) });
      if (!r.ok || !r.data?.ok) {
        setStatus(authMsg(r.status) || r.data?.error || `擬回覆失敗（HTTP ${r.status}）`, "error");
        return;
      }
      if (els.replyText) els.replyText.value = r.data.reply;
      if (els.replyBox) els.replyBox.hidden = false;
      setStatus("💬 回覆草稿好了，請看過、改成你的話，再自己到原貼文回覆。系統不會自動留言。", "ok");
      els.replyBox?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    } catch {
      setStatus("網路不穩，請再按一次。", "error");
    } finally {
      st.busy = false;
    }
  }

  async function markDone(q) {
    if (!q) return;
    const r = await api("/api/admin/radar/status", { method: "POST", body: JSON.stringify({ question_id: q.id, status: "done" }) });
    if (r.ok) {
      st.questions = st.questions.filter((x) => x.id !== q.id);
      renderList();
      setStatus("已標成處理完畢。", "ok");
    }
  }

  async function paste() {
    if (st.busy) return;
    const url = String(els.pasteUrl?.value || "").trim();
    const text = String(els.pasteText?.value || "").trim();
    if (!url || !text) {
      setStatus("請貼上網址，也把那則提問的重點貼進來。", "error");
      return;
    }
    st.busy = true;
    if (els.pasteBtn) els.pasteBtn.disabled = true;
    setStatus("整理中…");
    try {
      const r = await api("/api/admin/radar/paste", {
        method: "POST",
        body: JSON.stringify({ url, text, heat: Number(els.pasteHeat?.value) || 0 }),
      });
      if (!r.ok || !r.data?.ok) {
        setStatus(authMsg(r.status) || r.data?.error || `整理失敗（HTTP ${r.status}）`, "error");
        return;
      }
      if (els.pasteUrl) els.pasteUrl.value = "";
      if (els.pasteText) els.pasteText.value = "";
      if (els.pasteHeat) els.pasteHeat.value = "";
      setStatus(
        r.data.duplicate
          ? "這個網址之前貼過了，不重複計算。"
          : r.data.merged
            ? `跟「${r.data.question.title}」是同一類問題，已經合併、熱度加上去了。`
            : `已整理成新問題：「${r.data.question.title}」（原文不會存）。`,
        "ok"
      );
      await refresh();
    } catch {
      setStatus("網路不穩，請再按一次。", "error");
    } finally {
      st.busy = false;
      if (els.pasteBtn) els.pasteBtn.disabled = false;
    }
  }

  async function search() {
    if (st.busy) return;
    st.busy = true;
    if (els.searchBtn) els.searchBtn.disabled = true;
    setStatus("用關鍵字搜 Threads 中…");
    try {
      const r = await api("/api/admin/radar/search", { method: "POST", body: "{}" });
      if (!r.ok || !r.data?.ok) {
        setStatus(authMsg(r.status) || r.data?.error || `搜尋失敗（HTTP ${r.status}）`, "error");
        return;
      }
      await refresh();
      if (r.data.search_available === false) setStatus(`${r.data.message} ${r.data.hint}`, "info");
      else setStatus(`搜了 ${r.data.searched} 個關鍵字：新問題 ${r.data.added}、合併 ${r.data.merged}、重複 ${r.data.duplicates}${r.data.limited ? "（今天的搜尋次數用完了）" : ""}。`, "ok");
    } catch {
      setStatus("網路不穩，請再按一次。", "error");
    } finally {
      st.busy = false;
      if (els.searchBtn) els.searchBtn.disabled = false;
    }
  }

  async function keywordAction(action, keyword) {
    const r = await api("/api/admin/radar/keywords", { method: "POST", body: JSON.stringify({ action, keyword }) });
    if (!r.ok || !r.data?.ok) {
      setStatus(authMsg(r.status) || r.data?.error || "關鍵字更新失敗。", "error");
      return;
    }
    st.keywords = r.data.keywords || [];
    renderKeywords();
    if (action === "add" && els.kwInput) els.kwInput.value = "";
  }

  els.list?.addEventListener("click", (evt) => {
    const t = evt.target;
    const btn = t && typeof t.closest === "function" ? t.closest("[data-act]") : null;
    if (!btn) return;
    const q = st.questions[Number(btn.getAttribute("data-q-idx"))];
    const act = btn.getAttribute("data-act");
    if (act === "article") return writeArticle(q);
    if (act === "reply") return draftReply(q);
    if (act === "done") return markDone(q);
  });
  els.keywords?.addEventListener("click", (evt) => {
    const t = evt.target;
    const btn = t && typeof t.closest === "function" ? t.closest("[data-kw-remove]") : null;
    if (btn) return keywordAction("remove", btn.getAttribute("data-kw-remove"));
  });
  els.kwAdd?.addEventListener("click", () => {
    const k = String(els.kwInput?.value || "").trim();
    if (k) return keywordAction("add", k);
  });
  els.pasteBtn?.addEventListener("click", paste);
  els.searchBtn?.addEventListener("click", search);
  els.replyCopy?.addEventListener("click", async () => {
    const text = String(els.replyText?.value || "");
    try {
      await globalThis.navigator?.clipboard?.writeText(text);
      setStatus("已複製，記得自己到原貼文貼上、看過再送出。", "ok");
    } catch {
      els.replyText?.select?.();
      setStatus("請長按文字框手動複製。", "info");
    }
  });
  // 切到「官網貼文」分頁時重新整理
  for (const b of doc.querySelectorAll?.('[data-tab="posts"]') || []) b.addEventListener("click", () => refresh());
  if (autoload) refresh();
  return { refresh, writeArticle, draftReply, paste, search, state: st };
}

if (typeof document !== "undefined" && document.getElementById("geo-radar")) {
  initGeoRadar();
}
