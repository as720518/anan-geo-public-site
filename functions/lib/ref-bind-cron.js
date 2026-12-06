// ref-bind-1（2026-11-28）：推薦帳號綁定的每日例行工作。
//
// 帳本（anan-points-hub）自己也有排程程式，但 Cloudflare 帳號的排程名額已滿，掛不上去；
// 所以借用 GEO 站原本就有的每日排程（台北 09:00）去呼叫帳本的三個管理端點：
// 1. 放行過了退款期（7 天）的獎勵：夥伴分潤變「可付」、一般推薦人 120 回饋點入帳
// 2. 清掉已到期的回饋點
// 3. 寄到期提醒（綁定到期前 30 天；回饋點到期前 30 天與 7 天），LINE 的部分留到對方下次互動時附帶
// 三步各自獨立、可重跑（帳本那邊都有防重複）。本檔不印任何個資。

import { createPointsHubClientFromEnv } from "./points-hub-client.js";

export const REF_BIND_DAILY_STEPS = Object.freeze([
  ["release_matured", "/v1/admin/referrals/release-matured"],
  ["expire_sweep", "/v1/admin/points/expire-sweep"],
  ["reminders", "/v1/admin/reminders/run"],
]);

export async function runRefBindDailyJobs({ env, pointsHub, fetchFn } = {}) {
  const hub =
    pointsHub !== undefined
      ? pointsHub
      : createPointsHubClientFromEnv(env, {
          ...(fetchFn ? { fetcher: fetchFn } : {}),
          clock: () => Number(env?.TEST_NOW_SEC) || Math.floor(Date.now() / 1000),
        });
  if (!hub) return { ok: false, code: "POINTS_HUB_NOT_CONFIGURED", steps: {} };
  const steps = {};
  let allOk = true;
  for (const [name, path] of REF_BIND_DAILY_STEPS) {
    try {
      const res = await hub.requestJson("POST", path, {});
      steps[name] = res?.ok
        ? {
            ok: true,
            ...(name === "release_matured"
              ? {
                  commissions_payable: Number(res.commissions_payable || 0),
                  points_grants: Array.isArray(res.points_grants) ? res.points_grants.length : 0,
                }
              : {}),
            ...(name === "reminders"
              ? { created: res.created || {}, emails_sent: Number(res.emails_sent || 0), emails_failed: Number(res.emails_failed || 0) }
              : {}),
          }
        : { ok: false, code: String(res?.error || res?.code || "HUB_ERROR").slice(0, 60) };
    } catch {
      steps[name] = { ok: false, code: "HUB_UNREACHABLE" };
    }
    if (!steps[name].ok) allOk = false;
  }
  return { ok: allOk, steps };
}
