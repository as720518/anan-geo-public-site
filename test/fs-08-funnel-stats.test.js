/**
 * fs-08：G（anan-geo-public-site）諮詢（/api/lead）與成交（geo_pay_orders）去重彙整唯讀統計端點 `/api/funnel/stats`
 *
 * 驗收：
 * ① 無有效 HMAC 簽章（沿用 act-06 標準）一律 401 且不碰 D1；回傳 JSON 零 Email／LINE ID／姓名明文
 * ② 同人 30 天內 Gmail 變體多次留單只計 1 諮詢；串 points-hub 歸併 account_id；
 *    geo_pay_orders 唯一 order_id 計成交、排除 is_stage=1 測試單、退款（refunded_at）自動扣除；
 *    支援選填 self_reported_source（正規化白名單，零自由文字個資外洩）
 * ③ 僅 SELECT 唯讀，密鑰／簽章／原始個資絕不出現在回應或記錄檔
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import geoWorker from '../worker.js';

const SECRET = 'test-fs08-geo-hmac-secret-fake-03';
const SALT = 'test-fs08-shared-hash-salt-fake-99';
const HUB_SECRET = 'test-fs08-points-hub-shared-fake-77';
const CALLER = 'geo_weekly_monitor';
const PATH = '/api/funnel/stats';
const NOW = Math.floor(Date.parse('2026-12-03T12:00:00+08:00') / 1000);
const BODY = JSON.stringify({
  entity_id: 'anan-geo',
  brand_id: 'anangeo',
  from_date: '2026-11-04',
  to_date: '2026-12-03',
  window_days: 30,
});

function sign({ caller = CALLER, ts = NOW, method = 'POST', p = PATH, body = BODY, secret = SECRET } = {}) {
  const bodyHash = createHash('sha256').update(body).digest('hex');
  return createHmac('sha256', secret)
    .update(`${caller}.${ts}.${method.toUpperCase()}.${p}.${bodyHash}`)
    .digest('hex');
}

function signedHeaders(opts = {}) {
  return {
    'Content-Type': 'application/json',
    'X-Points-Caller': opts.caller ?? CALLER,
    'X-Points-Timestamp': String(opts.ts ?? NOW),
    'X-Points-Signature': sign(opts),
  };
}

async function quiet(fn) {
  const names = ['log', 'info', 'warn', 'error', 'debug'];
  const saved = names.map((n) => console[n]);
  const lines = [];
  names.forEach((n) => {
    console[n] = (...a) => lines.push(a.map(String).join(' '));
  });
  try {
    return { value: await fn(), logs: lines.join('\n') };
  } finally {
    names.forEach((n, i) => {
      console[n] = saved[i];
    });
  }
}

const NO_TOUCH_DB = new Proxy(
  {},
  {
    get() {
      throw new Error('驗章失敗前不該碰資料庫');
    },
  }
);

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      target_url TEXT NOT NULL,
      competitor_url TEXT,
      score INTEGER,
      competitor_score INTEGER,
      grade_light TEXT,
      summary_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE geo_pay_orders (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      plan_id TEXT,
      order_source TEXT NOT NULL,
      item_name TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      buyer_email TEXT,
      contact TEXT,
      site_url TEXT,
      note TEXT,
      ref_code TEXT,
      amount_twd INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      token_hash TEXT UNIQUE,
      expires_at INTEGER,
      is_stage INTEGER NOT NULL DEFAULT 0,
      paid_at INTEGER,
      paid_amount_twd INTEGER,
      paid_trade_no TEXT,
      ecpay_trade_no TEXT,
      payment_type TEXT,
      notify_status TEXT NOT NULL DEFAULT 'none',
      notify_claimed_at INTEGER,
      settle_status TEXT NOT NULL DEFAULT 'none',
      settle_note TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      refunded_at INTEGER,
      refund_note TEXT
    );
  `);
  let readOnly = false;
  const prepared = (sql, args = []) => ({
    bind: (...a) => prepared(sql, a),
    async all() {
      if (readOnly && !/^\s*(SELECT|PRAGMA)\b/i.test(sql)) {
        throw new Error(`只准 SELECT，拒絕執行：${sql.slice(0, 40)}`);
      }
      return { results: sqlite.prepare(sql).all(...args) };
    },
    async first(col) {
      if (readOnly && !/^\s*(SELECT|PRAGMA)\b/i.test(sql)) {
        throw new Error(`只准 SELECT，拒絕執行：${sql.slice(0, 40)}`);
      }
      const row = sqlite.prepare(sql).get(...args) ?? null;
      if (!row) return null;
      return col ? row[col] : row;
    },
    async run() {
      if (readOnly) throw new Error('唯讀端點禁止寫入 D1');
      const info = sqlite.prepare(sql).run(...args);
      return { meta: { changes: Number(info.changes) } };
    },
  });
  return {
    sqlite,
    setReadOnly(v) {
      readOnly = Boolean(v);
    },
    db: { prepare: (sql) => prepared(sql) },
  };
}

function makeFakePointsHub(emailToAccountMap = {}) {
  return {
    async fetch(request) {
      const u = new URL(request.url);
      const email = (u.searchParams.get('email') || '').trim().toLowerCase();
      const acctId = emailToAccountMap[email];
      if (!acctId) {
        return new Response(JSON.stringify({ ok: false, error: 'ACCOUNT_NOT_FOUND' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ ok: true, account: { id: acctId, email_masked: 'm***@gmail.com' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  };
}

async function callWorker(db, { headers = signedHeaders(), body = BODY, method = 'POST', p = PATH, env = {}, nowSec = NOW } = {}) {
  const realDateNow = Date.now;
  Date.now = () => nowSec * 1000;
  try {
    const req = new Request(`https://anangeo.com${p}`, {
      method,
      headers,
      ...(method === 'GET' ? {} : { body }),
    });
    const baseEnv = {
      DB: db,
      FUNNEL_SECRET_GEO: SECRET,
      FUNNEL_HASH_SALT: SALT,
      ...env,
    };
    const { value, logs } = await quiet(async () => {
      const res = await geoWorker.fetch(req, baseEnv, { waitUntil() {} });
      return { status: res.status, text: await res.text(), headers: res.headers };
    });
    for (const s of [SECRET, SALT, sign()]) {
      assert.ok(!`${value.text}${logs}`.includes(s), '密鑰、鹽值或簽章絕不可出現在回應或記錄檔');
    }
    return { ...value, logs, data: JSON.parse(value.text) };
  } finally {
    Date.now = realDateNow;
  }
}

test('fs-08 G ① 無簽章、壞簽章、過期、錯呼叫者、密鑰未設或重複、GET 無簽章：一律 401 且不碰 D1', async () => {
  const cases = [
    ['無簽章', { headers: { 'Content-Type': 'application/json' } }],
    ['壞簽章', { headers: { ...signedHeaders(), 'X-Points-Signature': 'a'.repeat(64) } }],
    ['過期', { headers: signedHeaders({ ts: NOW - 350 }) }],
    ['錯 caller', { headers: signedHeaders({ caller: 'geo_web' }) }],
    ['改 body 未重簽', { headers: signedHeaders(), body: JSON.stringify({ from_date: '2026-11-01', to_date: '2026-12-03' }) }],
    ['GET 無簽章', { method: 'GET', headers: {} }],
    ['密鑰未設', { env: { FUNNEL_SECRET_GEO: '' } }],
    ['密鑰與 GEO_ADMIN_PASSWORD 同值', { env: { GEO_ADMIN_PASSWORD: SECRET } }],
    ['鹽值未設', { env: { FUNNEL_HASH_SALT: '' } }],
  ];
  for (const [label, opts] of cases) {
    const r = await callWorker(NO_TOUCH_DB, opts);
    assert.equal(r.status, 401, `${label} 應回 401`);
    assert.deepEqual(r.data, { ok: false, error: 'unauthorized' });
  }
});

test('fs-08 G ② 留單 Gmail 變體去重 + 選填自報來源白名單 + 成交去重與退款扣除 + 排除測試單 + 零個資', async () => {
  const { sqlite, db, setReadOnly } = makeDb();

  // 同自然人 Gmail 點號＋加號變體留單 2 次 → 只計 1 諮詢，保留 ChatGPT 自報來源
  sqlite
    .prepare(
      `INSERT INTO leads (email, target_url, score, grade_light, summary_json, created_at)
       VALUES (?, 'https://shop-a.tw/', 65, 'yellow', ?, '2026-11-15T04:00:00Z')`
    )
    .run('lin.boss+geo@googlemail.com', JSON.stringify({ self_reported_source: 'ChatGPT 推薦' }));
  sqlite
    .prepare(
      `INSERT INTO leads (email, target_url, score, grade_light, summary_json, created_at)
       VALUES (?, 'https://shop-a.tw/', 70, 'green', ?, '2026-11-28T04:00:00Z')`
    )
    .run('LINBOSS@gmail.com', JSON.stringify({ self_reported_source: '朋友介紹 張大明 0912345678' }));

  // 第 2 位留單者（Threads，非搜尋）
  sqlite
    .prepare(
      `INSERT INTO leads (email, target_url, score, grade_light, summary_json, created_at)
       VALUES ('salon@beauty.tw', 'https://beauty.tw/', 50, 'red', ?, '2026-12-01T02:00:00Z')`
    )
    .run(JSON.stringify({ self_reported_source: 'threads' }));

  // 管理員留單（應排除）
  sqlite
    .prepare(
      `INSERT INTO leads (email, target_url, score, grade_light, summary_json, created_at)
       VALUES ('admin-owner@anangeo.tw', 'https://anangeo.com/', 95, 'green', '{}', '2026-12-02T02:00:00Z')`
    )
    .run();

  const paidAt1 = Math.floor(Date.parse('2026-11-20T10:00:00+08:00') / 1000);
  const paidAt2 = Math.floor(Date.parse('2026-11-25T10:00:00+08:00') / 1000);
  const paidAt3 = Math.floor(Date.parse('2026-11-26T10:00:00+08:00') / 1000);

  // 成交 1：有效已付款（linboss@gmail.com）
  sqlite
    .prepare(
      `INSERT INTO geo_pay_orders (id, kind, plan_id, order_source, item_name, customer_name, buyer_email, contact, amount_twd, status, is_stage, paid_at, paid_amount_twd, created_at, updated_at)
       VALUES ('GP202611200001', 'plan', 'self-1p-month', 'geo_project', '發文幫手', '林老闆', 'linboss@gmail.com', '0912345678', 590, 'paid', 0, ?, 590, ?, ?)`
    )
    .run(paidAt1, paidAt1, paidAt1);

  // 成交 2：已付款但後來退款（refunded_at 有值 → 必須扣除！）
  sqlite
    .prepare(
      `INSERT INTO geo_pay_orders (id, kind, plan_id, order_source, item_name, customer_name, buyer_email, amount_twd, status, is_stage, paid_at, paid_amount_twd, created_at, updated_at, refunded_at)
       VALUES ('GP202611250002', 'plan', 'entry-audit', 'geo_audit_3800', 'GEO健檢', '陳小姐', 'chen@shop.tw', 3800, 'paid', 0, ?, 3800, ?, ?, ?)`
    )
    .run(paidAt2, paidAt2, paidAt2, paidAt2 + 3600);

  // 測試單 is_stage = 1（必須排除！）
  sqlite
    .prepare(
      `INSERT INTO geo_pay_orders (id, kind, plan_id, order_source, item_name, customer_name, buyer_email, amount_twd, status, is_stage, paid_at, paid_amount_twd, created_at, updated_at)
       VALUES ('GP202611260003', 'plan', 'self-1p-month', 'geo_project', '測試單', '測試員', 'qa@shop.tw', 590, 'paid', 1, ?, 590, ?, ?)`
    )
    .run(paidAt3, paidAt3, paidAt3);

  // 未付款 pending 單（必須排除！）
  sqlite
    .prepare(
      `INSERT INTO geo_pay_orders (id, kind, plan_id, order_source, item_name, customer_name, buyer_email, amount_twd, status, is_stage, created_at, updated_at)
       VALUES ('GP202611260004', 'plan', 'self-1p-month', 'geo_project', '未付單', '路人', 'unpaid@shop.tw', 590, 'pending', 0, ?, ?)`
    )
    .run(paidAt3, paidAt3);

  setReadOnly(true);

  const r = await callWorker(db, {
    env: {
      ADMIN_NOTIFY_EMAIL: 'admin-owner@anangeo.tw',
      POINTS_HUB: makeFakePointsHub({ 'linboss@gmail.com': 'pa_boss_geo_001' }),
      POINTS_HUB_SHARED_SECRET: HUB_SECRET,
    },
  });

  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.entity_id, 'anan-geo');
  assert.equal(r.data.inquiries_count, 2, '林老闆兩變體歸併為 1 + salon = 2，排除管理員');
  assert.equal(r.data.self_reported_search_inquiries, 1, '林老闆自報 ChatGPT 應計入搜尋／助理推薦');
  assert.equal(r.data.deals_count, 1, '有效付款 1 單；退款單自動扣除、測試單與未付單排除');
  assert.equal(r.data.deal_buyers_count, 1);

  // deals[] 仍應包含退款標記供跨來源沖銷
  const refundedItems = r.data.deals.filter((d) => d.refunded === true);
  const activeItems = r.data.deals.filter((d) => d.refunded === false);
  assert.equal(activeItems.length, 1);
  assert.equal(refundedItems.length, 1);

  // 零 PII 檢查
  const forbidden = [
    'linboss@gmail.com',
    'lin.boss+geo@googlemail.com',
    'salon@beauty.tw',
    'chen@shop.tw',
    'admin-owner@anangeo.tw',
    '林老闆',
    '陳小姐',
    '張大明',
    '0912345678',
    'pa_boss_geo_001',
    'GP202611200001',
    'GP202611250002',
  ];
  for (const token of forbidden) {
    assert.equal(r.text.includes(token), false, `回應不可洩漏敏感字元：${token}`);
    assert.equal(r.logs.includes(token), false, `記錄檔不可洩漏敏感字元：${token}`);
  }
});

test('fs-08 G ③ 經真實 POST /api/lead 寫入選填 self_reported_source，僅存安全列舉白名單且可被統計端點讀取', async () => {
  const { db, setReadOnly } = makeDb();

  const leadBody1 = JSON.stringify({
    email: 'owner1@tea-shop.tw',
    consent: true,
    target_url: 'https://tea-shop.tw/',
    score: 72,
    self_reported_source: 'Perplexity 搜尋推薦',
    report: { target_url: 'https://tea-shop.tw/', score: 72, grade_light: 'yellow', checks: [] },
  });
  const leadRes1 = await geoWorker.fetch(
    new Request('https://anangeo.com/api/lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: leadBody1,
    }),
    { DB: db },
    { waitUntil() {} }
  );
  assert.equal(leadRes1.status, 200);

  const leadBody2 = JSON.stringify({
    email: 'owner2@bakery.tw',
    consent: true,
    target_url: 'https://bakery.tw/',
    score: 64,
    self_reported_source: '朋友介紹 王大明 0987654321',
    report: { target_url: 'https://bakery.tw/', score: 64, grade_light: 'yellow', checks: [] },
  });
  const leadRes2 = await geoWorker.fetch(
    new Request('https://anangeo.com/api/lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: leadBody2,
    }),
    { DB: db },
    { waitUntil() {} }
  );
  assert.equal(leadRes2.status, 200);

  // 用今日（台北時間）視窗查回
  const todayTw = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const nowSec = Math.floor(Date.now() / 1000);
  const queryBody = JSON.stringify({
    entity_id: 'anan-geo',
    from_date: todayTw,
    to_date: todayTw,
    window_days: 1,
  });

  setReadOnly(true);
  const r = await callWorker(db, {
    body: queryBody,
    nowSec,
    headers: signedHeaders({ body: queryBody, ts: nowSec }),
  });

  assert.equal(r.status, 200);
  assert.equal(r.data.inquiries_count, 2);
  assert.equal(r.data.self_reported_search_inquiries, 1);
  const sources = r.data.inquiries.map((x) => x.self_reported_source).sort();
  assert.deepEqual(sources, ['friend', 'perplexity']);
  assert.equal(r.text.includes('王大明'), false);
  assert.equal(r.text.includes('0987654321'), false);
  assert.equal(r.text.includes('owner1@tea-shop.tw'), false);
});

test('fs-08-fx1 G ④ >30 識別對象完整解析＋超限／hub 未設定／hub 500 與逾時 vs 真正未綁定（404）', async () => {
  const { sqlite, db, setReadOnly } = makeDb();
  const emails = [];
  for (let i = 1; i <= 35; i += 1) {
    const em = `shop${String(i).padStart(2, '0')}@example.tw`;
    emails.push(em);
    sqlite
      .prepare(
        `INSERT INTO leads (email, target_url, score, grade_light, summary_json, created_at)
         VALUES (?, 'https://shop.tw/', 70, 'green', '{}', '2026-12-01T04:00:00Z')`
      )
      .run(em);
  }
  const targetEmail = emails[34]; // 第 35 位
  setReadOnly(true);

  let lookCount = 0;
  const hub35 = {
    async fetch(request) {
      lookCount += 1;
      const email = (new URL(request.url).searchParams.get('email') || '').trim().toLowerCase();
      if (email === targetEmail) {
        return new Response(JSON.stringify({ ok: true, account: { id: 'pa_geo_site_35' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: 'ACCOUNT_NOT_FOUND' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };
  const rOk = await callWorker(db, {
    env: { POINTS_HUB: hub35, POINTS_HUB_SHARED_SECRET: HUB_SECRET },
  });
  assert.equal(rOk.status, 200);
  assert.equal(lookCount, 35);
  assert.equal(rOk.data.dedup_complete, true);
  assert.equal(rOk.data.identity_resolution?.complete, true);
  assert.equal(rOk.data.identity_resolution?.resolved_count, 1);
  assert.equal(rOk.data.identity_resolution?.unbound_count, 34);
  assert.equal(rOk.data.identity_resolution?.failed_count, 0);
  assert.equal(rOk.data.inquiries.filter((x) => x.account_id).length, 1);

  // 超限
  const rCap = await callWorker(db, {
    env: { POINTS_HUB: makeFakePointsHub({ [targetEmail]: 'pa_geo_site_35' }), POINTS_HUB_SHARED_SECRET: HUB_SECRET, FUNNEL_MAX_HUB_LOOKUPS: '30' },
  });
  assert.equal(rCap.status, 200);
  assert.equal(rCap.data.dedup_complete, false);
  assert.equal(rCap.data.identity_resolution?.reason, 'hub_lookup_limit_exceeded');
  assert.equal(rCap.data.identity_resolution?.skipped_count, 5);

  // hub 未設定
  const rNoHub = await callWorker(db, { env: {} });
  assert.equal(rNoHub.status, 200);
  assert.equal(rNoHub.data.dedup_complete, false);
  assert.equal(rNoHub.data.identity_resolution?.reason, 'points_hub_not_configured');

  // hub 錯誤與逾時
  const errHub = {
    async fetch(request) {
      const email = (new URL(request.url).searchParams.get('email') || '').trim().toLowerCase();
      if (email === emails[0]) {
        return new Response(JSON.stringify({ ok: false, error: 'SERVICE_UNAVAILABLE' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (email === emails[1]) {
        throw new Error('aborted timeout');
      }
      return new Response(JSON.stringify({ ok: false, error: 'ACCOUNT_NOT_FOUND' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };
  const rErr = await callWorker(db, {
    env: { POINTS_HUB: errHub, POINTS_HUB_SHARED_SECRET: HUB_SECRET },
  });
  assert.equal(rErr.status, 200);
  assert.equal(rErr.data.dedup_complete, false);
  assert.equal(rErr.data.identity_resolution?.reason, 'points_hub_lookup_failed');
  assert.equal(rErr.data.identity_resolution?.failed_count, 2);
  assert.equal(rErr.data.identity_resolution?.unbound_count, 33);
});

test('fs-08-fx1 G ⑤ 必要資料表或退款欄位缺失（缺 leads / 缺 geo_pay_orders / 缺 refunded_at）必 fail-closed 回 503', async () => {
  // 缺 leads 或缺 geo_pay_orders
  for (const dropTable of ['leads', 'geo_pay_orders']) {
    const { sqlite, db, setReadOnly } = makeDb();
    sqlite.exec(`DROP TABLE ${dropTable};`);
    setReadOnly(true);
    const r = await callWorker(db, {
      env: { POINTS_HUB: makeFakePointsHub({}), POINTS_HUB_SHARED_SECRET: HUB_SECRET },
    });
    assert.equal(r.status, 503, `缺必要表 ${dropTable} 時必須回 503`);
    assert.equal(r.data.ok, false);
    assert.equal(r.data.error, 'schema_unavailable');
  }

  // geo_pay_orders 缺少 refunded_at 欄位（不得以 NULL 代替而漏扣退款）
  const { sqlite, db, setReadOnly } = makeDb();
  sqlite.exec(`
    DROP TABLE geo_pay_orders;
    CREATE TABLE geo_pay_orders (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      order_source TEXT NOT NULL,
      item_name TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      buyer_email TEXT,
      amount_twd INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      is_stage INTEGER NOT NULL DEFAULT 0,
      paid_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  setReadOnly(true);
  const rNoRefundCol = await callWorker(db, {
    env: { POINTS_HUB: makeFakePointsHub({}), POINTS_HUB_SHARED_SECRET: HUB_SECRET },
  });
  assert.equal(rNoRefundCol.status, 503, 'geo_pay_orders 缺 refunded_at 必須回 503');
  assert.equal(rNoRefundCol.data.ok, false);
  assert.equal(rNoRefundCol.data.error, 'schema_unavailable');
});

