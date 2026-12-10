// geo-halfop-v2-2：半代操 v2 官網手寫頁、金流摘要、後台試算器與題庫 Q20 驗收＋邊界測試
// 依據：計畫-geo-halfop-plan-2.md §2／§4／§5「geo-halfop-v2-2」列、總經理裁定-geo-halfop-plan-2.md
// 跑法：cd /Users/anan/AI-Apps/anan-geo-public-site && node --test --test-timeout=120000 test/geo-halfop-v2-2.test.js
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { onRequest as handlePayApi } from "../functions/api/pay.js";
import { ECPAY_STAGE_TEST_CONFIG } from "../functions/lib/ecpay.js";
import { GEO_PAY_PAUSED_PLANS, GEO_PAY_PLANS } from "../functions/lib/geo-pay.js";
import * as pricingCalc from "../admin/pricing-calc.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FACT_GEO_PATH = resolve(GEO_ROOT, "../anan-fact-source/entities/anan-geo.json");
const read = (rel) => readFileSync(resolve(GEO_ROOT, rel), "utf8");

const TARGET_FILES = [
  "index.html",
  "all/index.html",
  "from-video/index.html",
  "from-card/index.html",
  "functions/lib/geo-pay.js",
  "admin/pricing-calc.js",
  "docs/題庫-15-20題-20261203.md",
];

// 以碼位組禁字（依 2026-12-08 裁定第 5 條：GEO 站放寬 AI 字，其他禁字照舊）
const W = (...cps) => String.fromCodePoint(...cps);
const BANNED_COPY_RE = new RegExp(
  `${W(0x4eba, 0x5de5, 0x667a, 0x6167)}|${W(0x4eba, 0x5de5, 0x667a, 0x80fd)}|` +
    `${W(0x512a, 0x60e0)}|${W(0x6298, 0x6263)}|${W(0x9650, 0x6642)}|` +
    `${W(0x4f0a, 0x795e)}|${W(0x5fae, 0x9818)}|${W(0x8303, 0x5152)}`
);

// 慈悲原則禁句（不恐嚇、不保證排名；排除「不保證…」或引號內反駁話術的免責句）
const COMPASSION_BANNED_RE = /(?<!不|要|會|「)保證排名第一|(?<!不|要|會|「)保證排第一|(?<!不|要|會|「)保證被推薦|(?<!不|絕不|「)一定會被推薦|再不做就被淘汰|錯過就沒了|快被\s*AI\s*遺忘/;

// 舊半代操說法／手工 Threads／站外 1-2 則（全 7 檔不得再出現）
const LEGACY_HALFOP_RE = new RegExp(
  [
    "站外真實提及",
    "站外提及加量",
    "阿男手動發",
    "只做 Threads 一個平台",
    "Threads 社群發文",
    "社群發文：每月 [48] 篇",
    "社群發文 [48] 篇",
    "社群發文（只做 Threads",
    "社群發文只做 Threads",
    "阿男幫你看過、改過才發",
    "阿男看過改好才發",
    "阿男看過、改好再手動發",
    "只想要有人幫忙發文的（半代操就夠）",
    "8 篇×2 平台",
  ].join("|")
);

function createSqliteD1(sql = "SELECT 1;") {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(sql);
  const norm = (args) => args.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
  function makeStmt(query, bindings = []) {
    return {
      _query: query,
      _bindings: bindings,
      bind(...args) {
        return makeStmt(query, norm(args));
      },
      async first(colName) {
        const row = db.prepare(query).get(...bindings);
        if (!row) return null;
        return colName ? (row[colName] ?? null) : { ...row };
      },
      async all() {
        return { success: true, results: db.prepare(query).all(...bindings).map((r) => ({ ...r })), meta: { changes: 0 } };
      },
      async run() {
        const info = db.prepare(query).run(...bindings);
        return { success: true, meta: { changes: Number(info?.changes ?? 0), last_row_id: Number(info?.lastInsertRowid ?? 0) } };
      },
    };
  }
  return {
    raw: db,
    prepare: (q) => makeStmt(q),
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const s of statements) {
          if (/^\s*SELECT\b/i.test(s._query)) {
            results.push({ success: true, results: db.prepare(s._query).all(...s._bindings).map((r) => ({ ...r })), meta: { changes: 0 } });
          } else {
            const info = db.prepare(s._query).run(...s._bindings);
            results.push({ success: true, results: [], meta: { changes: Number(info?.changes ?? 0), last_row_id: Number(info?.lastInsertRowid ?? 0) } });
          }
        }
        db.exec("COMMIT");
        return results;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
    },
  };
}

function referenceMac(params, key, iv) {
  const keys = Object.keys(params)
    .filter((k) => k !== "CheckMacValue")
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0));
  const raw = `HashKey=${key}&${keys.map((k) => `${k}=${params[k]}`).join("&")}&HashIV=${iv}`;
  const enc = encodeURIComponent(raw).replace(/%20/g, "+").replace(/~/g, "%7e").replace(/'/g, "%27").toLowerCase();
  return createHash("sha256").update(enc, "utf8").digest("hex").toUpperCase();
}

function makeEcpayCallback(fields, origin = "http://localhost:8787") {
  const params = {
    MerchantID: ECPAY_STAGE_TEST_CONFIG.merchantId,
    PaymentDate: "2026/12/08 13:00:00",
    PaymentType: "Credit_CreditCard",
    PaymentTypeChargeFee: "76",
    RtnCode: "1",
    RtnMsg: "交易成功",
    SimulatePaid: "0",
    TradeAmt: "14400",
    TradeDate: "2026/12/08 12:59:00",
    TradeNo: "2612080000000099",
    ...fields,
  };
  params.CheckMacValue = referenceMac(params, ECPAY_STAGE_TEST_CONFIG.hashKey, ECPAY_STAGE_TEST_CONFIG.hashIv);
  return new Request(`${origin}/api/pay/ecpay-return`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

function makePayTestCtx({ db = createSqliteD1(), fetchFn, extraEnv = {} } = {}) {
  const mails = [];
  const defaultFetch = async (url, init) => {
    mails.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
    return new Response(JSON.stringify({ id: `mail-${mails.length}` }), { status: 200 });
  };
  const env = {
    DB: db,
    RESEND_API_KEY: "re_test_key",
    ADMIN_NOTIFY_EMAIL: "owner@example.com",
    GEO_PAY_STAGE_PUBLIC: "1",
    ...extraEnv,
  };
  return {
    db,
    env,
    mails,
    ctx: (request) => ({
      request,
      env,
      fetch: fetchFn || defaultFetch,
      now: 1796700000 * 1000,
    }),
  };
}

test("geo-halfop-v2-2 驗收①：7 份目標檔零舊半代操說法／零手工 Threads／零站外 1-2 則，並完整呈現 v2 六大模組與慈悲紅線", () => {
  for (const rel of TARGET_FILES) {
    const raw = read(rel);
    const legacyHit = raw.match(LEGACY_HALFOP_RE);
    assert.equal(legacyHit, null, `${rel} 仍殘留舊半代操說法：「${legacyHit?.[0]}」`);
    const bannedHit = raw.match(BANNED_COPY_RE);
    assert.equal(bannedHit, null, `${rel} 命中禁字：「${bannedHit?.[0]}」`);
    const compHit = raw.match(COMPASSION_BANNED_RE);
    assert.equal(compHit, null, `${rel} 違反慈悲原則：「${compHit?.[0]}」`);
  }

  // 1. /all/index.html：標題改為 v2、兩張半代操卡含 6 大模組、三題快答與全代操快答解除倒掛
  const allHtml = read("all/index.html");
  assert.match(allHtml, /<h3>在地小店 AI 搜尋整理與月度校準<\/h3>/, "/all/ 半代操標題應改為 v2 定位");
  const semi4800Card = allHtml.match(/<article class="gp-card" data-gp-plan="semi-8x2">([\s\S]*?)<\/article>/)?.[1] || "";
  const semi6800Card = allHtml.match(/<article class="gp-card is-featured" data-gp-plan="semi-12x3">([\s\S]*?)<\/article>/)?.[1] || "";
  assert.ok(semi4800Card.length > 0 && semi6800Card.length > 0, "/all/ 缺少半代操兩張方案卡");
  for (const [label, html] of [["semi-8x2", semi4800Card], ["semi-12x3", semi6800Card]]) {
    for (const kw of ["標準資訊表", "CIT", "公開名錄", "合作提案", "不保證刊登", "不買假評", "實拍影音", "零手工代發", "一鍵確認", "80 格探針", "4 層月報"]) {
      assert.ok(html.includes(kw), `/all/ ${label} 卡片缺少 v2 重點「${kw}」`);
    }
    assert.equal(/看過改過才發|看過、改過才發/.test(html), false, `/all/ ${label} 不得再出現看過改過才發`);
  }
  assert.match(semi4800Card, /5～8/, "4,800 方案應寫首月 5～8 個公開名錄");
  assert.match(semi4800Card, /每月 2 封/, "4,800 方案應寫每月 2 封合作提案");
  assert.match(semi4800Card, /2～4 則/, "4,800 方案應寫拆 2～4 則草稿");
  assert.match(semi6800Card, /10～15/, "6,800 方案應寫首月 10～15 個公開名錄");
  assert.match(semi6800Card, /每月 4 封/, "6,800 方案應寫每月 4 封合作提案");
  assert.match(semi6800Card, /4～8 則/, "6,800 方案應寫拆 4～8 則草稿");
  assert.match(semi6800Card, /同行對照/, "6,800 方案應含同行對照");

  // 2. index.html / from-video/index.html / from-card/index.html 均對齊 v2
  for (const rel of ["index.html", "from-video/index.html", "from-card/index.html"]) {
    const html = read(rel);
    for (const kw of ["AI 搜尋整理與月度校準", "合作提案", "不保證刊登", "零手工代發", "80 格探針", "4 層月報"]) {
      assert.ok(html.includes(kw), `${rel} 缺少半代操 v2 重點「${kw}」`);
    }
  }

  // 3. geo-pay.js & admin/pricing-calc.js 半代操摘要對齊 v2
  for (const id of ["semi-8x2", "semi-12x3"]) {
    const s = GEO_PAY_PLANS[id].summary;
    for (const kw of ["AI 搜尋整理與月度校準", "標準資訊表", "公開名錄", "合作提案", "不保證刊登", "不買假評", "零手工代發", "一鍵確認", "80 格探針", "4 層月報", "不保證排名"]) {
      assert.ok(s.includes(kw), `geo-pay.js ${id} summary 缺少「${kw}」`);
    }
  }
  for (const id of ["semi_8x2", "semi_12x3"]) {
    const plan = pricingCalc.PLANS.find((p) => p.id === id);
    assert.ok(plan, `pricing-calc.js 缺少 ${id}`);
    for (const kw of ["AI 搜尋整理與月度校準", "標準資訊表", "公開名錄", "合作提案", "不保證刊登", "不買假評", "零手工代發", "一鍵確認", "80 格探針", "4 層月報", "不保證排名"]) {
      assert.ok(plan.summary.includes(kw), `pricing-calc.js ${id} summary 缺少「${kw}」`);
    }
  }

  // 4. docs/題庫-15-20題-20261203.md Q20 移除 8 篇×2 平台／12 篇×3 平台舊說法並對齊 v2
  const bank = read("docs/題庫-15-20題-20261203.md");
  const q20Line = bank.split("\n").find((l) => /^\|\s*Q20\s*\|/.test(l)) || "";
  assert.ok(q20Line.length > 0, "題庫缺少 Q20 列");
  assert.equal(/8 篇×2 平台|12 篇×3 平台/.test(q20Line), false, "題庫 Q20 仍殘留舊篇數說法");
  for (const kw of ["AI 搜尋整理與月度校準", "NT$4,800", "NT$14,400", "NT$6,800", "NT$20,400", "零手工代發", "80 格探針", "4 層月報", "不保證排名"]) {
    assert.ok(q20Line.includes(kw), `題庫 Q20 缺少「${kw}」`);
  }
});

test("geo-halfop-v2-2 驗收②：geo-pay.js 與 pricing-calc.js 所有 plan_id 與金流欄位零變動，且與母稿 anan-geo.json 一致", () => {
  const EXPECTED_PAY_IMMUTABLE = {
    "self-1p-month": { id: "self-1p-month", label: "發文幫手自助版 官網＋Threads", name: "發文幫手自助版 官網＋Threads（1 個月）", unitAmountTwd: 590, amountTwd: 590, months: 1, renewMonthly: true, relay: true, orderSource: "geo_project", billingText: "月繳：這次付 1 個月" },
    "self-all-month": { id: "self-all-month", label: "發文幫手自助版 全平台", name: "發文幫手自助版 全平台（1 個月）", unitAmountTwd: 990, amountTwd: 990, months: 1, renewMonthly: true, relay: true, orderSource: "geo_project", billingText: "月繳：這次付 1 個月" },
    "self-all-year": { id: "self-all-year", label: "發文幫手自助版 全平台 年繳", name: "發文幫手自助版 全平台 年繳（12 個月）", unitAmountTwd: 9900, amountTwd: 9900, months: 12, renewMonthly: false, relay: true, orderSource: "geo_project", billingText: "年繳：一次付清 12 個月" },
    "semi-8x2": { id: "semi-8x2", label: "半代操 4,800 方案", name: "半代操 4,800 方案（首次 3 個月）", unitAmountTwd: 4800, amountTwd: 14400, months: 3, renewMonthly: true, relay: false, orderSource: "geo_project", billingText: "首次一次付 3 個月：NT$4,800 × 3" },
    "semi-12x3": { id: "semi-12x3", label: "半代操 6,800 方案", name: "半代操 6,800 方案（首次 3 個月）", unitAmountTwd: 6800, amountTwd: 20400, months: 3, renewMonthly: true, relay: false, orderSource: "geo_project", billingText: "首次一次付 3 個月：NT$6,800 × 3" },
    "full-geo": { id: "full-geo", label: "全代操＋GEO", name: "全代操＋GEO（首次 3 個月）", unitAmountTwd: 16800, amountTwd: 50400, months: 3, renewMonthly: true, relay: false, orderSource: "geo_project", billingText: "首次一次付 3 個月：NT$16,800 × 3" },
    "entry-audit": { id: "entry-audit", label: "GEO 健檢", name: "基礎健檢與 20 題診斷報告", unitAmountTwd: 3800, amountTwd: 3800, months: null, renewMonthly: false, relay: false, orderSource: "geo_audit_3800", billingText: "單次付款" },
  };

  assert.deepEqual(Object.keys(GEO_PAY_PLANS).sort(), Object.keys(EXPECTED_PAY_IMMUTABLE).sort(), "GEO_PAY_PLANS 方案鍵集合不可變動");
  for (const [id, want] of Object.entries(EXPECTED_PAY_IMMUTABLE)) {
    const got = GEO_PAY_PLANS[id];
    for (const [k, v] of Object.entries(want)) {
      assert.equal(got[k], v, `GEO_PAY_PLANS[${id}].${k} 遭到變動`);
    }
  }
  assert.deepEqual(Object.keys(GEO_PAY_PAUSED_PLANS).sort(), ["self-all-month", "self-all-year"], "暫停方案清單不可變動");

  // 核對 pricing-calc.js 金額與 payPlanId 零變動
  const calcById = Object.fromEntries(pricingCalc.PLANS.map((p) => [p.id, p]));
  assert.deepEqual(
    { payPlanId: calcById.semi_8x2.payPlanId, price: calcById.semi_8x2.price, monthlyPrice: calcById.semi_8x2.monthlyPrice, months: calcById.semi_8x2.months, supportsCredit3800: calcById.semi_8x2.supportsCredit3800 },
    { payPlanId: "semi-8x2", price: 14400, monthlyPrice: 4800, months: 3, supportsCredit3800: false }
  );
  assert.deepEqual(
    { payPlanId: calcById.semi_12x3.payPlanId, price: calcById.semi_12x3.price, monthlyPrice: calcById.semi_12x3.monthlyPrice, months: calcById.semi_12x3.months, supportsCredit3800: calcById.semi_12x3.supportsCredit3800 },
    { payPlanId: "semi-12x3", price: 20400, monthlyPrice: 6800, months: 3, supportsCredit3800: false }
  );

  // 與母稿 anan-geo.json 交叉對齊
  const geoFact = JSON.parse(readFileSync(FACT_GEO_PATH, "utf8"));
  for (const [factKey, planId] of [["semi_8x2_4800", "semi-8x2"], ["semi_12x3_6800", "semi-12x3"]]) {
    const v = geoFact.services_and_plans[factKey].value;
    const p = GEO_PAY_PLANS[planId];
    assert.equal(v.plan_id, p.id);
    assert.equal(v.unit_amount_twd, p.unitAmountTwd);
    assert.equal(v.months, p.months);
    assert.equal(v.first_payment_twd, p.amountTwd);
  }
});

test("geo-halfop-v2-2 驗收③：HTML 結構與 JSON-LD 合法、AI 字放寬但其他禁字仍封鎖", () => {
  for (const rel of ["index.html", "all/index.html"]) {
    const html = read(rel);
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length >= 1, `${rel} 應有 JSON-LD`);
    for (const s of scripts) {
      const parsed = JSON.parse(s[1]);
      assert.equal(parsed["@context"], "https://schema.org", `${rel} JSON-LD @context 異常`);
    }
  }
  // 確認 GEO 站半代操確實可用 AI 字眼，但其他禁字正則仍能抓到禁字
  assert.match(GEO_PAY_PLANS["semi-8x2"].summary, /\bAI\b/, "GEO 站半代操文案可正常使用 AI 字眼");
  assert.match(BANNED_COPY_RE.source, /優惠|折扣|限時|\u512a\u60e0/);
  assert.ok(BANNED_COPY_RE.test("限時 9 折優惠"), "其他禁字仍須被攔截");
  assert.equal(BANNED_COPY_RE.test("在地小店 AI 搜尋整理與月度校準"), false, "單純 AI 字在 GEO 線不應被禁字規則誤擋");
});

test("geo-halfop-v2-2 邊界①：null／空值／缺欄位／XSS 與金額篡改全部安全攔截或回退", async () => {
  // pricing-calc.js：null / undefined / 空值 / NaN / XSS
  const d0 = pricingCalc.calculateDealBreakdown(undefined);
  assert.equal(d0.plan.id, "entry_rebuild");
  assert.equal(d0.clientPayable, 18000);

  const d1 = pricingCalc.calculateDealBreakdown({
    planId: null,
    adjustmentId: null,
    tierId: null,
    customDirectCost: NaN,
  });
  assert.equal(d1.clientPayable, 18000);
  assert.equal(d1.directCost, 0);
  assert.equal(d1.directCost + d1.partnerCommission + d1.ananNetProfit, d1.clientPayable);

  // semi_8x2 / semi_12x3 套用 credit_3800 不可折抵
  for (const [id, want] of [["semi_8x2", 14400], ["semi_12x3", 20400]]) {
    const res = pricingCalc.calculateDealBreakdown({ planId: id, adjustmentId: "credit_3800", customDirectCost: -500 });
    assert.equal(res.adjustmentApplied, false);
    assert.equal(res.adjustmentAmount, 0);
    assert.equal(res.clientPayable, want);
    assert.equal(res.directCost, 0);
  }

  // buildClientQuoteText：null / XSS / 控制字元 / 禁字與內部資訊零外洩
  const q1 = pricingCalc.buildClientQuoteText({
    planId: "semi_8x2",
    clientName: null,
    partnerName: undefined,
  });
  assert.equal(/\bnull\b|\bundefined\b/.test(q1), false);
  assert.equal(LEGACY_HALFOP_RE.test(q1), false);
  assert.equal(BANNED_COPY_RE.test(q1), false);
  assert.doesNotMatch(q1, /分潤|實支|淨利/);

  const q2 = pricingCalc.buildClientQuoteText({
    planId: "semi_12x3",
    clientName: "<script>alert(1)</script>　高雄\n美甲店\u0007",
    partnerName: "<img src=x onerror=1>夥伴A",
  });
  assert.equal(q2.includes("<script>"), false);
  assert.equal(q2.includes("<img"), false);
  assert.ok(q2.includes("高雄 美甲店"));
  assert.ok(q2.includes("NT$20,400"));
  assert.ok(q2.includes("80 格探針"));

  // geo-pay.js：缺欄位／null／不存在方案回 400；金額與期數篡改強制依伺服器方案表
  const t = makePayTestCtx();
  for (const badBody of [
    { plan_id: null, customer_name: "王老闆", buyer_email: "a@example.com" },
    { plan_id: "", customer_name: "王老闆", buyer_email: "a@example.com" },
    { plan_id: "semi-unknown", customer_name: "王老闆", buyer_email: "a@example.com" },
    { plan_id: "semi-8x2", customer_name: "", buyer_email: "a@example.com" },
    { plan_id: "semi-8x2", customer_name: "王老闆", buyer_email: "not-an-email" },
  ]) {
    const resp = await handlePayApi(
      t.ctx(
        new Request("http://localhost:8787/api/pay/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.10" },
          body: JSON.stringify(badBody),
        })
      )
    );
    assert.equal(resp.status, 400, `非法建單參數應回 400：${JSON.stringify(badBody)}`);
  }

  const tampered = await handlePayApi(
    t.ctx(
      new Request("http://localhost:8787/api/pay/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.11" },
        body: JSON.stringify({
          plan_id: "semi-8x2",
          customer_name: "測試老闆",
          buyer_email: "boss@example.com",
          amount_twd: 1,
          unit_amount_twd: 1,
          months: 1,
          TotalAmount: "1",
        }),
      })
    )
  );
  assert.equal(tampered.status, 200);
  const tamperedData = await tampered.json();
  assert.equal(tamperedData.amount_twd, 14400);
  assert.equal(tamperedData.params.TotalAmount, "14400");
});

test("geo-halfop-v2-2 邊界②：通知逾時中斷（AbortError）保留已付款並觸發重試恢復＋D1 寫入失敗 fail-closed", async () => {
  // 1. 通知寄信逾時中斷（AbortError）：訂單仍原子入帳為 paid、標記 notify_status=failed 並回 500 請求綠界重送；恢復後重送回 1|OK 且不重複入帳
  let shouldAbort = true;
  const flakyMails = [];
  const flakyFetch = async (url, init) => {
    if (shouldAbort) {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    }
    flakyMails.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
    return new Response(JSON.stringify({ id: `mail-recovered-${flakyMails.length}` }), { status: 200 });
  };
  const tAbort = makePayTestCtx({ fetchFn: flakyFetch });
  const coResp = await handlePayApi(
    tAbort.ctx(
      new Request("http://localhost:8787/api/pay/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.20" },
        body: JSON.stringify({ plan_id: "semi-8x2", customer_name: "林老闆", buyer_email: "lin@example.com" }),
      })
    )
  );
  assert.equal(coResp.status, 200);
  const coData = await coResp.json();
  const cb1 = await handlePayApi(
    tAbort.ctx(makeEcpayCallback({ MerchantTradeNo: coData.params.MerchantTradeNo, TradeAmt: "14400" }))
  );
  assert.equal(cb1.status, 500, "通知逾時應回 500 請綠界重送");
  const paidRow1 = tAbort.db.raw
    .prepare("SELECT status, paid_amount_twd, notify_status FROM geo_pay_orders WHERE id = ?")
    .get(coData.order_id);
  assert.equal(paidRow1.status, "paid");
  assert.equal(paidRow1.paid_amount_twd, 14400);
  assert.equal(paidRow1.notify_status, "failed");

  shouldAbort = false;
  const cb2 = await handlePayApi(
    tAbort.ctx(makeEcpayCallback({ MerchantTradeNo: coData.params.MerchantTradeNo, TradeAmt: "14400" }))
  );
  assert.equal(cb2.status, 200);
  assert.equal(await cb2.text(), "1|OK");
  const paidRow2 = tAbort.db.raw
    .prepare("SELECT status, notify_status FROM geo_pay_orders WHERE id = ?")
    .get(coData.order_id);
  assert.equal(paidRow2.status, "paid");
  assert.equal(paidRow2.notify_status, "sent");
  assert.equal(flakyMails.length, 1);
  const paidEvents = tAbort.db.raw
    .prepare("SELECT kind FROM geo_pay_events WHERE order_id = ? AND kind = 'paid'")
    .all(coData.order_id);
  assert.equal(paidEvents.length, 1, "重試恢復不得重複記 paid");

  // 2. D1 寫入失敗（模擬 SQLITE_READONLY）：fail-closed 回 500，不外洩內部密鑰或堆疊
  const readonlyDb = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          throw new Error("SQLITE_READONLY: attempt to write a readonly database");
        },
        async all() {
          throw new Error("SQLITE_READONLY: attempt to write a readonly database");
        },
        async run() {
          throw new Error("SQLITE_READONLY: attempt to write a readonly database");
        },
      };
    },
  };
  const tFail = makePayTestCtx({ db: readonlyDb });
  const failResp = await handlePayApi(
    tFail.ctx(
      new Request("http://localhost:8787/api/pay/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.21" },
        body: JSON.stringify({ plan_id: "semi-8x2", customer_name: "陳老闆", buyer_email: "chen@example.com" }),
      })
    )
  );
  assert.equal(failResp.status, 500);
  const failText = await failResp.text();
  assert.equal(failText.includes("re_test_key"), false, "錯誤回應不得外洩密鑰");
  assert.equal(failText.includes("SQLITE_READONLY"), false, "錯誤回應不得外洩底層 SQLite 例外");

  // 3. pricingCalc.createReportPreviewController 缺 DOM 節點不丟錯
  const ctrl = pricingCalc.createReportPreviewController({});
  assert.equal(ctrl.open({ html: "<p>test</p>" }), false);
  assert.equal(ctrl.isOpen(), false);
  assert.equal(ctrl.getActiveBrief(), null);
  assert.doesNotThrow(() => ctrl.close());
});

test("geo-halfop-v2-2 邊界③：重複與併發回呼冪等（6 路併發只入帳 1 次）＋格式變體與 API 查詢一致性", async () => {
  const t = makePayTestCtx();
  // 先驗證 /api/pay/plan 與 /api/pay/plans 傳回 v2 摘要與不變金額
  const planResp = await handlePayApi(t.ctx(new Request("http://localhost:8787/api/pay/plan?id=semi-8x2")));
  assert.equal(planResp.status, 200);
  const planJson = await planResp.json();
  assert.equal(planJson.plan.id, "semi-8x2");
  assert.equal(planJson.plan.amount_twd, 14400);
  assert.equal(planJson.plan.unit_amount_twd, 4800);
  assert.equal(planJson.plan.months, 3);
  assert.match(planJson.plan.summary, /80 格探針/);
  assert.equal(LEGACY_HALFOP_RE.test(planJson.plan.summary), false);

  const plan12Resp = await handlePayApi(t.ctx(new Request("http://localhost:8787/api/pay/plan?id=semi-12x3")));
  assert.equal(plan12Resp.status, 200);
  const plan12Json = await plan12Resp.json();
  assert.equal(plan12Json.plan.id, "semi-12x3");
  assert.equal(plan12Json.plan.amount_twd, 20400);
  assert.equal(plan12Json.plan.unit_amount_twd, 6800);
  assert.equal(plan12Json.plan.months, 3);
  assert.match(plan12Json.plan.summary, /4 層月報/);

  const plansResp = await handlePayApi(t.ctx(new Request("http://localhost:8787/api/pay/plans")));
  const plansJson = await plansResp.json();
  const semi12 = plansJson.plans.find((p) => p.id === "semi-12x3");
  assert.ok(semi12);
  assert.equal(semi12.amount_twd, 20400);
  assert.equal(semi12.unit_amount_twd, 6800);
  assert.equal(semi12.months, 3);

  // 建一筆 semi-12x3 訂單，並 6 路併發重送相同綠界付款通知
  const co = await handlePayApi(
    t.ctx(
      new Request("http://localhost:8787/api/pay/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.30" },
        body: JSON.stringify({ plan_id: "semi-12x3", customer_name: "張老闆", buyer_email: "chang@example.com" }),
      })
    )
  );
  assert.equal(co.status, 200);
  const coData = await co.json();

  const replies = await Promise.all(
    Array.from({ length: 6 }, () =>
      handlePayApi(
        t.ctx(makeEcpayCallback({ MerchantTradeNo: coData.params.MerchantTradeNo, TradeAmt: "20400", TradeNo: "2612080000000101" }))
      ).then(async (r) => ({ status: r.status, text: await r.text() }))
    )
  );
  for (const r of replies) {
    assert.equal(r.status, 200);
    assert.equal(r.text, "1|OK");
  }
  const events = t.db.raw.prepare("SELECT kind FROM geo_pay_events WHERE order_id = ?").all(coData.order_id).map((r) => r.kind);
  assert.equal(events.filter((k) => k === "paid").length, 1, "併發回呼只允許入帳 1 次");
  assert.equal(events.filter((k) => k === "period_recorded").length, 1, "併發回呼期數只記錄 1 次");
  assert.equal(t.mails.length, 1, "併發回呼通知信只寄 1 次");

  // 併發呼叫 buildClientQuoteText（含長字串、全形空白、換行、emoji 格式變體）皆完全冪等
  const longName = "　夏朵美學工作室\r\n" + "一二三四五六七八九十".repeat(6) + "✨";
  const quotes = await Promise.all(
    Array.from({ length: 10 }, () =>
      Promise.resolve(pricingCalc.buildClientQuoteText({ planId: "semi_8x2", clientName: longName, partnerName: "夥伴\tB" }))
    )
  );
  for (const q of quotes) {
    assert.equal(q, quotes[0], "併發產生的報價文字須位元組一致");
    assert.equal(LEGACY_HALFOP_RE.test(q), false);
    assert.equal(BANNED_COPY_RE.test(q), false);
  }
});
