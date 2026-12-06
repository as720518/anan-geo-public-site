/**
 * geo-relay-fix-1：GEO 後台「官網貼文」立即發布 → 轉送貼文中繼（relay）
 *
 * 事故（11-28 04:34）：勾 Threads 發布超過 15 秒，GEO Worker 中斷後又對備援網址重送同一個 POST，
 * relay 建了兩筆、畫面卻顯示「無法連線至貼文中繼服務」。
 *
 * 守門：
 * - 寫入（POST）已送出後逾時：不重送備援網址；回白話「可能已發布，請重新整理清單確認」
 * - 寫入收到 5xx 回應：也不重送（對方已收到）
 * - 只有連線前就失敗（丟出非逾時錯誤）才換備援，且兩次帶同一個 Idempotency-Key
 * - 寫入逾時預設 ≥ 60 秒（涵蓋 Threads 兩步驟發布）
 * - 讀取（GET）維持原本：逾時或 5xx 可換備援
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handleAdminApi } from "../functions/api/admin.js";
import geoWorker from "../worker.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TEST_ADMIN_PW = "geo-admin-test-pass-grfix";
const ORIGIN = "https://anangeo.com";
const PRIMARY = "https://relay.anangeo.com";
const FALLBACK_HOST = "anan-social-relay.as720518.workers.dev";

function createSqliteD1() {
  const db = new DatabaseSync(":memory:");
  const norm = (args) => args.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
  function makeStatement(query, bindings = []) {
    return {
      bind(...args) {
        return makeStatement(query, norm(args));
      },
      async first(colName) {
        const row = db.prepare(query).get(...bindings);
        if (!row) return null;
        if (colName) return row[colName] ?? null;
        return { ...row };
      },
      async all() {
        return { success: true, results: db.prepare(query).all(...bindings).map((r) => ({ ...r })) };
      },
      async run() {
        const info = db.prepare(query).run(...bindings);
        return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
      },
    };
  }
  return {
    prepare: (q) => makeStatement(q),
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
    async exec(sql) {
      db.exec(sql);
      return { count: 1 };
    },
  };
}

function makeEnv(extra = {}) {
  return {
    GEO_ADMIN_PASSWORD: TEST_ADMIN_PW,
    DB: createSqliteD1(),
    RELAY_ADMIN_TOKEN: "relay-admin-token-test-only",
    // 測試用：把寫入逾時縮短，正式環境不設，用程式預設值
    RELAY_ADMIN_WRITE_TIMEOUT_MS: "80",
    RELAY_ADMIN_READ_TIMEOUT_MS: "80",
    ...extra,
  };
}

async function login(env) {
  const resp = await handleAdminApi({
    request: new Request(`${ORIGIN}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: TEST_ADMIN_PW, mode: "admin" }),
    }),
    env,
  });
  assert.equal(resp.status, 200);
  return (resp.headers.get("set-cookie") || "").split(";")[0];
}

/** 以假的 fetch 取代全域 fetch，記錄每一次往 relay 的呼叫 */
function installFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const headers = new Headers(init.headers || {});
    calls.push({ url, method: (init.method || "GET").toUpperCase(), headers, body: init.body });
    return handler({ url, init, n: calls.length });
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

function hangUntilAbort(init) {
  return new Promise((_, reject) => {
    const signal = init.signal;
    const fail = () => {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      reject(err);
    };
    if (signal?.aborted) return fail();
    signal?.addEventListener("abort", fail);
  });
}

async function postPromo(env, cookie, extraHeaders = {}) {
  const resp = await geoWorker.fetch(
    new Request(`${ORIGIN}/api/admin/promotions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Cookie: cookie, ...extraHeaders },
      body: JSON.stringify({
        title: "花錢做官網卻零詢問？補上這結構，舊站也能活過來",
        summary: "舊站補上問答結構與聯絡入口，AI 搜尋也讀得懂。",
        publish_to_threads: true,
      }),
    }),
    env
  );
  let data = null;
  try {
    data = await resp.json();
  } catch {}
  return { status: resp.status, data };
}

test("grfix-G1. 寫入已送出後逾時：不重送備援網址，回『可能已發布，請重新整理清單確認』", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const fx = installFetch(({ init }) => hangUntilAbort(init));
  try {
    const r = await postPromo(env, cookie);
    assert.equal(fx.calls.length, 1, `只能送一次，實際送了 ${fx.calls.length} 次：${fx.calls.map((c) => c.url).join(" , ")}`);
    assert.ok(fx.calls[0].url.startsWith(PRIMARY));
    assert.equal(r.data?.ok, false);
    assert.equal(r.data?.code, "RELAY_WRITE_UNCONFIRMED");
    assert.match(r.data?.error || "", /可能已發布/);
    assert.match(r.data?.error || "", /重新整理/);
    assert.doesNotMatch(r.data?.error || "", /無法連線/);
  } finally {
    fx.restore();
  }
});

test("grfix-G2. 寫入收到 5xx 回應：不重送備援網址（對方已收到），訊息提示可能已建立", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const fx = installFetch(() => new Response("Bad Gateway", { status: 502 }));
  try {
    const r = await postPromo(env, cookie);
    assert.equal(fx.calls.length, 1, "5xx 也不可重送");
    assert.equal(r.status, 502);
    assert.equal(r.data?.ok, false);
    assert.match(r.data?.error || "", /重新整理/);
  } finally {
    fx.restore();
  }
});

test("grfix-G3. 連線前就失敗才換備援；兩次帶同一個 Idempotency-Key", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const fx = installFetch(({ n }) => {
    if (n === 1) throw new TypeError("Network connection lost before request was sent");
    return Response.json({ ok: true, promotion: { id: "prm_ok_1" } }, { status: 201 });
  });
  try {
    const r = await postPromo(env, cookie);
    assert.equal(fx.calls.length, 2);
    assert.ok(fx.calls[0].url.startsWith(PRIMARY));
    assert.ok(new URL(fx.calls[1].url).hostname === FALLBACK_HOST);
    const k1 = fx.calls[0].headers.get("Idempotency-Key");
    const k2 = fx.calls[1].headers.get("Idempotency-Key");
    assert.ok(k1 && /^[A-Za-z0-9._:-]{8,128}$/.test(k1), `要帶合法冪等鍵，實得 ${k1}`);
    assert.equal(k2, k1, "重送備援時要帶同一個鍵");
    assert.equal(r.status, 201);
    assert.equal(r.data?.promotion?.id, "prm_ok_1");
  } finally {
    fx.restore();
  }
});

test("grfix-G4. 後台送來的 Idempotency-Key 原樣轉給 relay；不合法的就改用伺服器產生的", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const fx = installFetch(() => Response.json({ ok: true, promotion: { id: "prm_x" } }, { status: 201 }));
  try {
    await postPromo(env, cookie, { "Idempotency-Key": "geo-admin-click-abc12345" });
    assert.equal(fx.calls[0].headers.get("Idempotency-Key"), "geo-admin-click-abc12345");
    await postPromo(env, cookie, { "Idempotency-Key": "bad key!" });
    const k = fx.calls[1].headers.get("Idempotency-Key");
    assert.notEqual(k, "bad key!");
    assert.match(k, /^[A-Za-z0-9._:-]{8,128}$/);
  } finally {
    fx.restore();
  }
});

test("grfix-G5. 寫入逾時預設至少 60 秒（涵蓋 Threads 兩步驟發布）", () => {
  const src = readFileSync(`${GEO_ROOT}/worker.js`, "utf8");
  const m = src.match(/const RELAY_ADMIN_WRITE_TIMEOUT_MS = (\d[\d_]*);/);
  assert.ok(m, "找不到 RELAY_ADMIN_WRITE_TIMEOUT_MS");
  assert.ok(Number(m[1].replace(/_/g, "")) >= 60000, `目前 ${m[1]} ms`);
});

test("grfix-G6. 讀取（GET）維持原本：主網址逾時仍會換備援", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const fx = installFetch(({ n, init }) => {
    if (n === 1) return hangUntilAbort(init);
    return Response.json({ ok: true, promotions: [] });
  });
  try {
    const resp = await geoWorker.fetch(
      new Request(`${ORIGIN}/api/admin/promotions`, { method: "GET", headers: { Cookie: cookie } }),
      env
    );
    assert.equal(fx.calls.length, 2);
    assert.equal(resp.status, 200);
  } finally {
    fx.restore();
  }
});
