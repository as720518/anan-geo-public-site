// geo-writer-1（2026-11-28）：官網貼文分頁「✨ 文章助手」
// 幫我出題 → 點一題帶入提詞；講一句話 → 幫我寫成貼文 → 只填進下面的發布表單讓站長修改，絕不自動發布。
// 勾「同時發布到 Threads」時，摘要即時檢查 ≤470 位元組。

export const THREADS_MAX_BYTES = 470;

export function utf8Bytes(text) {
  return new TextEncoder().encode(String(text ?? "")).byteLength;
}

export function threadsHint(summary, checked) {
  if (!checked) return { show: false, ok: true, bytes: 0, text: "" };
  const bytes = utf8Bytes(String(summary ?? "").trim());
  const ok = bytes <= THREADS_MAX_BYTES;
  const text = ok
    ? `Threads 長度 OK：摘要 ${bytes}／${THREADS_MAX_BYTES} 位元組。`
    : `⚠️ 摘要 ${bytes} 位元組，超過 Threads 建議的 ${THREADS_MAX_BYTES}（約 156 個中文字），請刪短一點，不然 Threads 可能被截斷或發不出去。`;
  return { show: true, ok, bytes, text };
}

function fireInput(el) {
  if (!el || typeof el.dispatchEvent !== "function") return;
  try {
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } catch {}
}

/** 把草稿填進發布表單（標題、摘要、空白時才填標籤），觸發 input 讓預覽更新；不送出 */
export function fillPostForm(els, draft) {
  if (!draft) return;
  if (els.title && typeof draft.title === "string") {
    els.title.value = draft.title.slice(0, 180);
    fireInput(els.title);
  }
  if (els.summary && typeof draft.summary === "string") {
    els.summary.value = draft.summary.slice(0, 1200);
    fireInput(els.summary);
  }
  const tags = Array.isArray(draft.tags) ? draft.tags.filter(Boolean) : [];
  if (els.price && tags.length && !String(els.price.value || "").trim()) {
    els.price.value = tags.slice(0, 2).join("・").slice(0, 120);
    fireInput(els.price);
  }
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ELEMENT_ICON = { 金: "🪙", 木: "🌳", 水: "💧", 火: "🔥", 土: "🌱" };

export function initGeoWriter({ doc = globalThis.document, fetchFn = globalThis.fetch?.bind(globalThis) } = {}) {
  const $ = (id) => doc.getElementById(id);
  const root = $("geo-writer");
  if (!root) return null;
  const els = {
    topicsBtn: $("gw-topics-btn"),
    topics: $("gw-topics"),
    idea: $("gw-idea"),
    writeBtn: $("gw-write-btn"),
    status: $("gw-status"),
    usage: $("gw-usage"),
    form: $("post-create-form"),
    title: $("post-title"),
    summary: $("post-summary"),
    price: $("post-price"),
    threads: $("post-publish-threads"),
    threadsBytes: $("post-threads-bytes"),
  };
  const st = { topics: [], selectedTopicId: null, offset: 0, busy: false };

  function setStatus(text, kind = "info") {
    if (!els.status) return;
    els.status.textContent = text;
    els.status.dataset.kind = kind;
    els.status.hidden = !text;
  }
  function setUsage(u) {
    if (els.usage && u && Number.isFinite(u.used)) els.usage.textContent = `今天 ${u.used}／${u.limit} 次`;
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
    if (status === 401) return "登入已逾時，請重新登入後台再試。";
    if (status === 403) return "文章助手只有站長能用。";
    return "";
  }

  function updateThreadsHint() {
    if (!els.threadsBytes) return;
    const h = threadsHint(els.summary?.value, Boolean(els.threads?.checked));
    els.threadsBytes.hidden = !h.show;
    els.threadsBytes.textContent = h.text;
    els.threadsBytes.dataset.kind = h.ok ? "ok" : "warn";
  }

  function renderTopics() {
    if (!els.topics) return;
    if (!st.topics.length) {
      els.topics.innerHTML = "";
      return;
    }
    els.topics.innerHTML =
      st.topics
        .map(
          (t, i) => `<button type="button" class="gw-topic${t.id === st.selectedTopicId ? " is-selected" : ""}" data-topic-idx="${i}">
  <span class="gw-topic-tag">${ELEMENT_ICON[t.element] || "✨"} ${esc(t.element)}・${esc(t.tag)}</span>
  <strong class="gw-topic-title">${esc(t.title)}</strong>
  <span class="gw-topic-goal">${esc(t.goal)}</span>
  <span class="gw-topic-cta">點這題，帶入提詞 →</span>
</button>`
        )
        .join("") + `<button type="button" class="gw-more" data-topic-more="1">🔄 換一批</button>`;
  }

  function selectTopic(t) {
    st.selectedTopicId = t.id;
    if (els.idea) {
      if (els.idea.dataset) els.idea.dataset.fromRadar = "";
      els.idea.value = `${t.prompts.join("\n")}\n${t.closing}`;
      fireInput(els.idea);
    }
    renderTopics();
    setStatus(`已帶入「${t.title}」的提詞。可以把例子換成今天真實發生的事，再按「幫我寫成貼文」。`);
    els.idea?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    els.idea?.focus?.();
  }

  async function loadTopics() {
    if (st.busy) return;
    st.busy = true;
    if (els.topicsBtn) els.topicsBtn.disabled = true;
    setStatus("出題中…");
    try {
      const r = await api(`/api/admin/writer/topics?offset=${st.offset}`);
      if (!r.ok || !r.data?.ok) {
        setStatus(authMsg(r.status) || r.data?.error || `出題失敗（HTTP ${r.status}）`, "error");
        return;
      }
      st.topics = r.data.topics || [];
      setUsage(r.data.usage);
      renderTopics();
      setStatus(`今天輪到「${r.data.today_element}」，挑一題點下去就會帶入提詞。`);
    } catch {
      setStatus("網路不穩，出題失敗，請再按一次。", "error");
    } finally {
      st.busy = false;
      if (els.topicsBtn) els.topicsBtn.disabled = false;
    }
  }

  async function writeDraft() {
    if (st.busy) return;
    const idea = String(els.idea?.value || "").trim();
    if (!idea) {
      setStatus("先講一句話或貼上想法，再按「幫我寫成貼文」。", "error");
      els.idea?.focus?.();
      return;
    }
    st.busy = true;
    if (els.writeBtn) {
      els.writeBtn.disabled = true;
      els.writeBtn.dataset.label = els.writeBtn.textContent;
      els.writeBtn.textContent = "寫稿中，約 5～10 秒…";
    }
    setStatus("寫稿中…");
    try {
      const r = await api("/api/admin/writer/draft", {
        method: "POST",
        // geo-radar-1：從問題雷達帶進來的題目不套用之前選的出題
        body: JSON.stringify({ idea, topic_id: els.idea?.dataset?.fromRadar === "1" ? undefined : st.selectedTopicId || undefined }),
      });
      if (r.data?.usage) setUsage(r.data.usage);
      if (!r.ok || !r.data?.ok) {
        setStatus(authMsg(r.status) || r.data?.error || `寫稿失敗（HTTP ${r.status}）`, "error");
        return;
      }
      fillPostForm(els, r.data.draft);
      updateThreadsHint();
      const parts = [
        r.data.source === "ai" ? "✅ 草稿寫好了，已填進下面的表單。" : "✅ 先用簡單版幫你排好了（AI 這次沒回應），已填進下面的表單。",
        "請看過、改成你的話，再自己按「🚀 立即發布」。",
      ];
      if (r.data.blocked_terms?.length) parts.push(`已幫你拿掉不適合官網的字：${r.data.blocked_terms.join("、")}。`);
      if (els.threads?.checked && r.data.threads_ok === false) parts.push("⚠️ 摘要超過 Threads 長度，記得刪短。");
      setStatus(parts.join(""), "ok");
      els.form?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    } catch {
      setStatus("網路不穩，寫稿失敗，請再按一次。", "error");
    } finally {
      st.busy = false;
      if (els.writeBtn) {
        els.writeBtn.disabled = false;
        els.writeBtn.textContent = els.writeBtn.dataset.label || "✍️ 幫我寫成貼文";
      }
    }
  }

  els.topicsBtn?.addEventListener("click", () => {
    st.offset = 0;
    return loadTopics();
  });
  els.topics?.addEventListener("click", (evt) => {
    const t = evt.target;
    const btn = t && typeof t.closest === "function" ? t.closest("[data-topic-idx],[data-topic-more]") : null;
    if (!btn) return;
    if (btn.getAttribute("data-topic-more")) {
      st.offset += 1;
      return loadTopics();
    }
    const topic = st.topics[Number(btn.getAttribute("data-topic-idx"))];
    if (topic) selectTopic(topic);
  });
  els.writeBtn?.addEventListener("click", writeDraft);
  els.summary?.addEventListener("input", updateThreadsHint);
  els.threads?.addEventListener("change", updateThreadsHint);
  els.form?.addEventListener("reset", () => {
    st.selectedTopicId = null;
    setTimeout(updateThreadsHint, 0);
  });
  updateThreadsHint();
  return { loadTopics, writeDraft, updateThreadsHint };
}

if (typeof document !== "undefined" && document.getElementById("geo-writer")) {
  initGeoWriter();
}
