// geo-desk-5（gd-05）：/desk/<tenant>/ 的存取守門。
//
// 只有帶著有效簽章、而且簽章裡的 tenant 與路徑 tenant 相同，才回該店的
// index.html；過期、竄改、別家店的簽章一律 403。頁面本身仍是靜態檔，
// 由 env.ASSETS.fetch() 讀取，不另開資料庫。
//
// 範例頁 /desk/_example/ 是明確標示的佔位資料，不含店家資料，維持可看。

import { verifyDeskToken } from "../lib/desk-link.js";

const TENANT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const EXAMPLE_TENANT = "_example";

function plain(text, status) {
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function pathSegments(path) {
  const raw = Array.isArray(path) ? path : [path];
  return raw
    .flatMap((part) => String(part ?? "").split("/"))
    .filter((part) => part.length > 0);
}

function tenantFromSegments(segments) {
  if (segments.length === 1 && TENANT_RE.test(segments[0])) return segments[0];
  if (
    segments.length === 2 &&
    TENANT_RE.test(segments[0]) &&
    segments[1] === "index.html"
  ) {
    return segments[0];
  }
  return null;
}

function htmlHeaders(asset) {
  return {
    "Content-Type": asset.headers.get("content-type") || "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
}

export async function handleDeskRequest({
  request,
  env,
  params,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const segments = pathSegments(params?.path);
  if (segments.length === 0) return plain("找不到這個工作台。", 404);

  if (segments[0] === EXAMPLE_TENANT) {
    if (segments.length > 2 || (segments.length === 2 && segments[1] !== "index.html")) {
      return plain("找不到這個工作台。", 404);
    }
    return serveAsset({ request, env, tenant: EXAMPLE_TENANT });
  }

  const tenant = tenantFromSegments(segments);
  if (!tenant) return plain("找不到這個工作台。", 404);

  const token = new URL(request.url).searchParams.get("t") || "";
  const checked = await verifyDeskToken(token, {
    secret: env?.["DESK_LINK_SECRET"],
    nowSec,
    tenant,
  });
  if (!checked.ok) return plain("這個連結無效或已過期，請重新取得工作台連結。", 403);

  return serveAsset({ request, env, tenant });
}

async function serveAsset({ request, env, tenant }) {
  const assets = env?.ASSETS;
  if (!assets || typeof assets.fetch !== "function") return plain("工作台暫時無法讀取。", 503);

  const assetUrl = new URL(`/desk/${tenant}/index.html`, request.url);
  const asset = await assets.fetch(new Request(assetUrl, { method: "GET" }));
  if (!asset || asset.status === 404) return plain("這家店還沒有工作台。", 404);
  if (!asset.ok) return plain("工作台暫時無法讀取。", 502);

  const body = request.method === "HEAD" ? null : asset.body;
  return new Response(body, { status: 200, headers: htmlHeaders(asset) });
}

export function onRequestGet(context) {
  return handleDeskRequest(context);
}

export function onRequestHead(context) {
  return handleDeskRequest(context);
}
