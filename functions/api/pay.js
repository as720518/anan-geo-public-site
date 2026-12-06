// geo-pay-1：/api/pay/* 公開端點（固定方案建單、付款單、付款狀態、綠界付款結果通知）。
// 金額一律由伺服器決定；本檔不讀任何前端送來的金額欄位，也不印任何東西。

import { isAdminAuthorized } from "./admin.js";
import {
  handleEcpayPaymentInfo,
  handleEcpayReturn,
  handleInvoiceCheckout,
  handleInvoiceView,
  handleOrderStatus,
  handlePlanCheckout,
  handlePlanInfo,
  handlePlansList,
  jsonResponse,
} from "../lib/geo-pay.js";

const ROUTES = {
  "/api/pay/plan": { GET: handlePlanInfo },
  "/api/pay/plans": { GET: handlePlansList },
  "/api/pay/checkout": { POST: handlePlanCheckout },
  "/api/pay/invoice": { GET: handleInvoiceView },
  "/api/pay/invoice-checkout": { POST: handleInvoiceCheckout },
  "/api/pay/status": { GET: handleOrderStatus },
  "/api/pay/ecpay-return": { POST: handleEcpayReturn },
  "/api/pay/ecpay-payment-info": { POST: handleEcpayPaymentInfo },
};

export async function onRequest(context) {
  const { request, env = {} } = context || {};
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
  const route = ROUTES[pathname];
  if (!route) return jsonResponse({ ok: false, code: "NOT_FOUND", error: "沒有這個端點。" }, 404);
  const handler = route[request.method];
  if (!handler) {
    if (pathname.startsWith("/api/pay/ecpay-")) {
      return new Response("0|Method Not Allowed", { status: 405, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", error: "不支援這個請求方法。" }, 405);
  }
  const nowMs = Number.isFinite(context?.now) ? context.now : Date.now();
  try {
    return await handler({
      ...context,
      env,
      // 掛測試金鑰的受限模式下，用來判斷是不是站長本人在測試
      isAdmin: (req) => isAdminAuthorized(req, env, Math.floor(nowMs / 1000)),
    });
  } catch {
    if (pathname.startsWith("/api/pay/ecpay-")) {
      // 回非 1|OK 讓綠界稍後重送
      return new Response("0|Server Error", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return jsonResponse({ ok: false, code: "SERVER_ERROR", error: "系統忙碌中，請稍後再試，或加 LINE @954pwtpz。" }, 500);
  }
}
