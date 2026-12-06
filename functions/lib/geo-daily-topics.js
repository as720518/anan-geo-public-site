/**
 * geo-daily-1：給每日內容流水線（發文幫手 relay）讀「問題雷達」新問題的內部端點。
 *
 * GET /api/internal/daily-topics  （Authorization: Bearer <DAILY_TOPICS_TOKEN>）
 * - 沒設 DAILY_TOPICS_TOKEN → 503（不開）；權杖不對 → 401
 * - 只回 30 天內、狀態 open 的問題：id、改寫後的題目與摘要、熱度；熱度高的先，最多 50 題
 * - 不回來源網址、站名、關鍵字（雷達本來就不存作者與原文）
 * - 只讀，不改雷達的資料
 */

const WINDOW_DAYS = 30;
const MAX_TOPICS = 50;

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function handleDailyTopicsRequest(request, env) {
  if (request.method.toUpperCase() !== "GET") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
  const expected = typeof env?.DAILY_TOPICS_TOKEN === "string" ? env.DAILY_TOPICS_TOKEN.trim() : "";
  if (!expected) return json({ ok: false, code: "NOT_CONFIGURED" }, 503);
  const auth = request.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token || !timingSafeEqual(token, expected)) return json({ ok: false, code: "UNAUTHORIZED" }, 401);
  const db = env?.DB && typeof env.DB.prepare === "function" ? env.DB : null;
  if (!db) return json({ ok: true, topics: [] });
  const since = new Date(Date.now() - WINDOW_DAYS * 86400000).toISOString();
  try {
    const res = await db
      .prepare(
        "SELECT id, title, summary, heat FROM geo_radar_questions WHERE status = 'open' AND last_seen >= ? ORDER BY heat DESC, last_seen DESC LIMIT ?"
      )
      .bind(since, MAX_TOPICS)
      .all();
    const topics = (res?.results || []).map((r) => ({
      id: Number(r.id),
      title: String(r.title || "").slice(0, 120),
      summary: String(r.summary || "").slice(0, 300),
      heat: Number(r.heat) || 0,
    }));
    return json({ ok: true, topics });
  } catch {
    // 雷達表還沒建（還沒用過雷達）→ 當作沒有新問題
    return json({ ok: true, topics: [] });
  }
}
