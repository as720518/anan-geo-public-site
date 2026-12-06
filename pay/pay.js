// geo-pay-1：付款頁。金額、品項一律由伺服器回傳；這裡只負責顯示與把伺服器給的表單送去綠界。
(() => {
  "use strict";

  const ECPAY_HOSTS = ["payment.ecpay.com.tw", "payment-stage.ecpay.com.tw"];
  const REF_STORAGE_KEY = "anangeo_ref_code_v1";
  const REF_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{3,31}$/;
  const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const NOT_OPEN = "線上付款即將開放，目前請先加 LINE @954pwtpz，由阿男提供付款方式。";

  const $ = (id) => document.getElementById(id);
  const views = ["view-loading", "view-plan", "view-invoice", "view-state"];
  const show = (id) => views.forEach((v) => { $(v).hidden = v !== id; });
  const money = (n) => `NT$${Number(n).toLocaleString("en-US")}`;

  function showState(icon, title, text, detail) {
    $("state-icon").textContent = icon;
    $("state-title").textContent = title;
    $("state-text").textContent = text || "";
    $("state-detail").textContent = detail || "";
    show("view-state");
  }

  function showError(el, msg) {
    el.textContent = msg;
    el.hidden = false;
  }

  async function api(url, body) {
    try {
      const resp = await fetch(url, {
        method: body ? "POST" : "GET",
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      let data = null;
      try { data = await resp.json(); } catch { data = null; }
      return { status: resp.status, data: data || { ok: false, error: "系統忙碌中，請稍後再試。" } };
    } catch {
      return { status: 0, data: { ok: false, error: "網路連線不穩，請確認後再試一次。" } };
    }
  }

  function readRefCode() {
    try {
      const raw = window.localStorage.getItem(REF_STORAGE_KEY);
      if (!raw) return "";
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.refCode === "string" && REF_CODE_RE.test(parsed.refCode)
        && Number.isFinite(parsed.savedAt) && Date.now() - parsed.savedAt <= REF_TTL_MS) {
        return parsed.refCode;
      }
    } catch { /* 沒有就算了 */ }
    return "";
  }

  /** 把伺服器回傳的綠界表單原樣送出（只允許送往綠界網域）。 */
  function submitToEcpay(checkout) {
    let target;
    try { target = new URL(checkout.action_url); } catch { return false; }
    if (target.protocol !== "https:" || !ECPAY_HOSTS.includes(target.hostname)) return false;
    const form = document.createElement("form");
    form.method = "POST";
    form.action = target.toString();
    form.acceptCharset = "UTF-8";
    Object.keys(checkout.params || {}).forEach((key) => {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = key;
      input.value = String(checkout.params[key]);
      form.appendChild(input);
    });
    document.body.appendChild(form);
    form.submit();
    return true;
  }

  function formatDeadline(sec) {
    if (!sec) return "—";
    const d = new Date(sec * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} 前`;
  }

  // ── 固定方案 ──
  async function initPlan(planId) {
    const { data } = await api(`/api/pay/plan?id=${encodeURIComponent(planId)}`);
    if (!data.ok) return showState("🔍", "找不到這個方案", "請回首頁重新選擇方案，或加 LINE 詢問。");
    if (data.closed) {
      // geo-faq3-1b：關閉原因由伺服器給（名額滿或 FB、IG 尚未接線暫停），不一律寫名額已滿
      if (data.paused) {
        return showState("⏳", "這個方案目前暫停線上付款", data.closed_message || "FB、IG 接線完成後開放，目前暫停線上付款。", `${data.plan.label || data.plan.name}`);
      }
      return showState("🈵", "這個方案本月名額已滿", data.closed_message || "線上付款先關閉。想排下一個名額，請加 LINE 告訴阿男。", `${data.plan.label || data.plan.name}`);
    }
    if (!data.online_available) return showState("⏳", "線上付款即將開放", NOT_OPEN);
    $("test-banner").hidden = !data.is_test;
    $("plan-billing").textContent = data.plan.billing_text || "單次付款";
    $("plan-pay-note").textContent = data.plan.pay_note || "";
    $("plan-name").textContent = data.plan.name;
    $("plan-summary").textContent = data.plan.summary || "";
    $("plan-amount").textContent = money(data.plan.amount_twd);
    show("view-plan");

    const form = $("plan-form");
    const errEl = $("plan-error");
    const btn = $("plan-submit");
    form.addEventListener("submit", async (evt) => {
      evt.preventDefault();
      errEl.hidden = true;
      const name = $("f-name").value.trim();
      const email = $("f-email").value.trim();
      if (!name) { showError(errEl, "請填寫稱呼或店名。"); $("f-name").focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { showError(errEl, "請填寫正確的 Email。"); $("f-email").focus(); return; }
      btn.disabled = true;
      btn.textContent = "正在前往綠界…";
      const ref = readRefCode();
      const res = await api("/api/pay/checkout", {
        plan_id: planId,
        customer_name: name,
        buyer_email: email,
        contact: $("f-contact").value.trim(),
        site_url: $("f-site").value.trim(),
        ...(ref ? { ref_code: ref } : {}),
      });
      if (res.data.ok && submitToEcpay(res.data)) return;
      showError(errEl, res.data.error || "暫時無法前往付款，請稍後再試，或加 LINE @954pwtpz。");
      btn.disabled = false;
      btn.textContent = "前往綠界付款";
    });
  }

  // ── 客製付款單 ──
  async function initInvoice(token) {
    const { data } = await api(`/api/pay/invoice?t=${encodeURIComponent(token)}`);
    if (!data.ok) return showState("🔍", "找不到這張付款單", data.error || "連結可能已更新，請向阿男索取新的付款連結。");
    const inv = data.invoice;
    if (inv.status === "paid") return showState("✅", "這張付款單已付款完成", "已收到款項，不需要再付一次。阿男會主動與你聯絡後續安排。", `${inv.item_name}｜${money(inv.amount_twd)}`);
    if (inv.status === "void") return showState("🚫", "這張付款單已作廢", "請向阿男索取新的付款連結。");
    if (inv.status === "expired") return showState("⌛", "這張付款單已過期", "請向阿男索取新的付款連結。");
    if (!data.online_available) return showState("⏳", "線上付款即將開放", NOT_OPEN);
    $("test-banner").hidden = !data.is_test;
    $("inv-customer").textContent = inv.customer_name;
    $("inv-item").textContent = inv.item_name;
    $("inv-amount").textContent = money(inv.amount_twd);
    $("inv-expires").textContent = formatDeadline(inv.expires_at);
    show("view-invoice");

    const btn = $("inv-submit");
    const errEl = $("inv-error");
    btn.addEventListener("click", async () => {
      errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = "正在前往綠界…";
      const res = await api("/api/pay/invoice-checkout", { token });
      if (res.data.ok && submitToEcpay(res.data)) return;
      showError(errEl, res.data.error || "暫時無法前往付款，請稍後再試，或加 LINE @954pwtpz。");
      btn.disabled = false;
      btn.textContent = "前往綠界付款";
    });
  }

  // ── 從綠界回來：查付款狀態 ──
  async function initStatus(orderId) {
    let tries = 0;
    const tick = async () => {
      tries += 1;
      const { data } = await api(`/api/pay/status?o=${encodeURIComponent(orderId)}`);
      if (!data.ok) return showState("🔍", "找不到這筆訂單", "如果你已經付款，請加 LINE 告訴阿男，我們馬上幫你查。");
      $("test-banner").hidden = !data.is_test;
      const detail = `${data.item_name}｜${money(data.amount_twd)}｜訂單 ${data.order_id}`;
      if (data.status === "paid") {
        return showState("✅", "付款成功，謝謝你", "已收到款項。阿男會盡快用你留的 Email 或 LINE 聯絡你，確認後續安排。", detail);
      }
      if (data.status === "void" || data.status === "expired") {
        return showState("ℹ️", "這筆訂單目前不能付款", "如果你已經付款，請加 LINE 告訴阿男。", detail);
      }
      showState("⏳", "還沒收到付款結果", "信用卡通常幾分鐘內會更新。如果你選的是 ATM 轉帳或超商代碼，請在綠界頁面顯示的期限內完成繳費；入帳後這一頁會顯示付款成功，阿男也會主動聯絡你。", detail);
      if (tries < 30) window.setTimeout(tick, 4000);
    };
    showState("⏳", "確認付款結果中…", "", "");
    await tick();
  }

  const sp = new URLSearchParams(window.location.search);
  const token = (sp.get("t") || "").trim();
  const orderId = (sp.get("o") || "").trim();
  const planId = (sp.get("plan") || "").trim();
  if (token) initInvoice(token);
  else if (orderId) initStatus(orderId);
  else if (planId) initPlan(planId);
  else showState("🔍", "沒有指定要付款的項目", "請從首頁的方案區按「線上付款」，或使用阿男給你的專屬付款連結。");
})();
