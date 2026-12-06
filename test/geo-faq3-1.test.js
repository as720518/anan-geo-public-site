// geo-faq3-1：服務方案旁的「三題快答」（適不適合我／怎麼開始／大概多少）＋同區兩顆按鈕＋FAQPage 同步。
// 跑法：node --test test/geo-faq3-1.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { GEO_PAY_PLANS } from "../functions/lib/geo-pay.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
// geo-home-live-1（12-02 首頁瘦身）：完整價目表、三題快答與 12 題快答搬到 /all/。
const home = readFileSync(resolve(GEO_ROOT, "all/index.html"), "utf8");
const css = readFileSync(resolve(GEO_ROOT, "styles.css"), "utf8");
const LINE_URL = "https://line.me/R/ti/p/@954pwtpz";

// 四個服務：payPlan＝快答區那顆「線上付款」付哪個方案；pricePlans＝「大概多少」要寫到的方案
const SERVICES = [
  { key: "entry-audit", payPlan: "entry-audit", pricePlans: ["entry-audit"] },
  { key: "self", payPlan: "self-1p-month", pricePlans: ["self-1p-month", "self-all-month", "self-all-year"] },
  { key: "semi", payPlan: "semi-8x2", pricePlans: ["semi-8x2", "semi-12x3"] },
  { key: "full-geo", payPlan: "full-geo", pricePlans: ["full-geo", "entry-audit"] },
];
const QUESTIONS = ["fit", "start", "price"];

const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, "");
const fmt = (n) => n.toLocaleString("en-US");

function faqBlock(key) {
  const re = new RegExp(`<section class="gp-faq3"[^>]*data-faq3="${key}"[^>]*>([\\s\\S]*?)</section>`);
  const m = home.match(re);
  return m ? m[1] : null;
}
function faqItem(block, q) {
  const m = block.match(new RegExp(`<div class="gp-faq3-item" data-faq3-q="${q}">([\\s\\S]*?)<!-- /faq3-item -->`));
  if (!m) return null;
  const qm = m[1].match(/<h5 class="gp-faq3-q">([\s\S]*?)<\/h5>/);
  const am = m[1].match(/<div class="gp-faq3-a">([\s\S]*?)<\/div>/);
  return { q: qm ? strip(qm[1].replace(/<span class="gp-faq3-no"[^>]*>[\s\S]*?<\/span>/, "")) : "", a: am ? strip(am[1]) : "" };
}
function faqJsonLd() {
  const scripts = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  const parsed = scripts.map((s) => JSON.parse(s[1]));
  const nodes = parsed.flatMap((p) => (p["@graph"] ? p["@graph"] : [p]));
  const faq = nodes.filter((n) => n["@type"] === "FAQPage");
  assert.equal(faq.length, 1, "只有一個 FAQPage");
  return faq[0];
}

test("F1 四個服務各有三題快答（適不適合我／怎麼開始／大概多少），題目和答案都有內容", () => {
  for (const s of SERVICES) {
    const block = faqBlock(s.key);
    assert.ok(block, `${s.key} 要有三題快答區`);
    for (const q of QUESTIONS) {
      const item = faqItem(block, q);
      assert.ok(item, `${s.key} 缺 ${q}`);
      assert.ok(item.q.length >= 4, `${s.key}/${q} 題目太短`);
      assert.ok(item.a.length >= 20, `${s.key}/${q} 答案太短`);
    }
    assert.match(faqItem(block, "fit").q, /適不適合我/);
    assert.match(faqItem(block, "fit").a, /不適合/, `${s.key} 要寫哪種店不適合`);
    assert.match(faqItem(block, "start").q, /怎麼開始/);
    assert.match(faqItem(block, "start").a, /3步/, `${s.key} 要寫幾步`);
    assert.match(faqItem(block, "price").q, /大概多少/);
  }
  // 快答區要放在價目表區塊（服務頁）裡
  const plans = home.match(/<!-- GEO-PLANS-START -->([\s\S]*?)<!-- GEO-PLANS-END -->/)[1];
  for (const s of SERVICES) assert.ok(plans.includes(`data-faq3="${s.key}"`), `${s.key} 快答要在價目表區塊內`);
});

test("F2 同一個快答區就有「線上付款」和「LINE 問一下」兩顆按鈕，不用點第二層", () => {
  for (const s of SERVICES) {
    const block = faqBlock(s.key);
    const actions = block.match(/<div class="gp-faq3-actions">([\s\S]*?)<\/div>/);
    assert.ok(actions, `${s.key} 要有按鈕列`);
    const pay = actions[1].match(/<a[^>]*href="\/pay\/\?plan=([a-z0-9-]+)"[^>]*data-pay-online[^>]*data-pay-plan="([a-z0-9-]+)"[^>]*hidden[^>]*>([\s\S]*?)<\/a>/);
    assert.ok(pay, `${s.key} 要有線上付款按鈕（沿用伺服器開放才顯示）`);
    assert.equal(pay[1], s.payPlan);
    assert.equal(pay[2], s.payPlan);
    assert.match(pay[3], /線上付款/);
    assert.ok(pay[3].includes(`NT$${fmt(GEO_PAY_PLANS[s.payPlan].amountTwd)}`), `${s.key} 按鈕金額要等於方案表這次應付`);
    assert.match(actions[1], new RegExp(`data-pay-closed="${s.payPlan}"`), `${s.key} 名額滿要有說明`);
    const line = actions[1].match(/<a[^>]*href="([^"]+)"[^>]*>([^<]*LINE 問一下[^<]*)<\/a>/);
    assert.ok(line, `${s.key} 要有 LINE 問一下`);
    assert.equal(line[1], LINE_URL);
    assert.equal(/\shidden[\s>]/.test(line[0]), false, "LINE 按鈕永遠看得到");
  }
});

test("F3 「大概多少」的價錢和伺服器方案表、上方價目卡一致", () => {
  for (const s of SERVICES) {
    const a = faqItem(faqBlock(s.key), "price").a;
    const allowed = new Set(s.pricePlans.flatMap((id) => [GEO_PAY_PLANS[id].unitAmountTwd, GEO_PAY_PLANS[id].amountTwd]));
    const found = [...a.matchAll(/NT\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));
    assert.ok(found.length >= 1, `${s.key} 要寫價錢`);
    for (const n of found) assert.ok(allowed.has(n), `${s.key} 出現方案表沒有的金額 NT$${n}`);
    for (const id of s.pricePlans) {
      assert.ok(a.includes(`NT$${fmt(GEO_PAY_PLANS[id].unitAmountTwd)}`), `${s.key} 要寫 ${id} 的 NT$${fmt(GEO_PAY_PLANS[id].unitAmountTwd)}`);
    }
  }
  // 價目卡本身也要和方案表一致
  for (const [id, plan] of Object.entries(GEO_PAY_PLANS)) {
    const card = home.match(new RegExp(`data-gp-plan="${id}"[\\s\\S]*?<p class="gp-price"><strong class="mono">NT\\$([\\d,]+)</strong>`));
    assert.ok(card, `${id} 價目卡`);
    assert.equal(Number(card[1].replace(/,/g, "")), plan.unitAmountTwd, `${id} 價目卡金額`);
  }
});

test("F4 FAQPage 結構化資料同步：/all/ 的 FAQPage 與可見 5 題逐字一致；12 題快答仍在頁面上", () => {
  // geo15-an-07（12-03）：/all/ 的 16 題 FAQPage 改成頁面看得到的 5 題，
  // 不再把看不到的舊 4 題或 12 題快答掛進 JSON-LD（避免結構化資料與畫面落差）。
  const faq = faqJsonLd();
  assert.equal(faq.mainEntity.length, 5, "FAQPage 以可見 5 題為準");
  const sectionHtml = /<section class="section[^"]*faq-preview-section"[\s\S]*?<\/section>/.exec(home)?.[0] || "";
  const visible = [...sectionHtml.matchAll(/<details class="faq-item">([\s\S]*?)<\/details>/g)].map((m) => {
    const q = /<summary>([\s\S]*?)<\/summary>/.exec(m[1])?.[1] || "";
    const a = /<div class="faq-answer">([\s\S]*?)<\/div>/.exec(m[1])?.[1] || "";
    return { q: strip(q.replace(/<span class="faq-q-num">[\s\S]*?<\/span>/, "")), a: strip(a) };
  });
  assert.equal(visible.length, 5, "可見 FAQ 5 題");
  const byName = new Map(faq.mainEntity.map((q) => [strip(q.name), strip(q.acceptedAnswer.text)]));
  for (const v of visible) {
    assert.ok(byName.has(v.q), `JSON-LD 少了「${v.q}」`);
    assert.equal(byName.get(v.q), v.a, `JSON-LD 答案要和頁面一致：${v.q}`);
  }
  // 12 題快答仍在同一頁（只是不重複掛進 FAQPage）
  let n = 0;
  for (const s of SERVICES) {
    for (const q of QUESTIONS) {
      const item = faqItem(faqBlock(s.key), q);
      assert.ok(item, `${s.key}/${q} 快答不見了`);
      n += 1;
    }
  }
  assert.equal(n, 12);
});

test("F5 禁字 0（優惠／折扣／限時）；快答大字手機好讀", () => {
  assert.equal(/優惠|折扣|限時/.test(home), false, "整頁不出現禁字");
  const rule = (sel) => {
    const m = css.match(new RegExp(`${sel.replace(/\./g, "\\.")}\\s*\\{([^}]*)\\}`));
    return m ? m[1] : "";
  };
  const size = (decl) => {
    const m = decl.match(/font-size:\s*([\d.]+)rem/);
    return m ? Number(m[1]) : 0;
  };
  assert.ok(size(rule(".gp-faq3-a")) >= 1.05, "答案字至少 1.05rem");
  assert.ok(size(rule(".gp-faq3-q")) >= 1.15, "題目字至少 1.15rem");
  assert.match(rule(".gp-faq3-actions .btn"), /min-height:\s*(4[8-9]|[5-9]\d)px/, "按鈕好按");
});
