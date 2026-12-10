// geo-faq3-1b（2026-11-28 補件）：發文幫手目前只接好「官網＋Threads」，FB／IG／Google 商家尚未接線。
// 總經理裁定：自助版只賣「官網＋Threads」NT$590／月；全平台 990／年繳 9,900 暫停線上付款並標示「FB、IG 接線完成後開放」。
// 這裡檢查頁面、FAQPage JSON-LD、伺服器方案文案、付款頁都不暗示「現在就能發 FB／IG」。
// 伺服器拒絕建單的測試在 geo-pay-1.test.js ㉗。
// 跑法：node --test test/geo-faq3-1b.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { GEO_PAY_PLANS } from "../functions/lib/geo-pay.js";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
// geo-home-live-1（12-02 首頁瘦身）：完整價目表與三題快答搬到 /all/。
const home = readFileSync(resolve(GEO_ROOT, "all/index.html"), "utf8");
const payJs = readFileSync(resolve(GEO_ROOT, "pay/pay.js"), "utf8");
const plansBlock = home.match(/<!-- GEO-PLANS-START -->([\s\S]*?)<!-- GEO-PLANS-END -->/)[1];

const PAUSED = ["self-all-month", "self-all-year"];
const FBIG = /FB|IG|Facebook|Instagram|臉書/;
// 提到 FB／IG 的句子一定要同句說明「還沒接好」
const NOT_YET = /接線完成後開放|還不能發|尚未接線/;

const strip = (s) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function faqAnswers() {
  const scripts = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const nodes = scripts.map((s) => JSON.parse(s[1])).flatMap((p) => (p["@graph"] ? p["@graph"] : [p]));
  const faq = nodes.find((n) => n["@type"] === "FAQPage");
  assert.ok(faq, "要有 FAQPage");
  return faq.mainEntity.map((q) => ({ q: q.name, a: q.acceptedAnswer.text }));
}
function card(id) {
  const m = plansBlock.match(new RegExp(`<article class="gp-card[^"]*" data-gp-plan="${id}">([\\s\\S]*?)</article>`));
  assert.ok(m, `${id} 價目卡`);
  return m[1];
}
function faq3(key) {
  const m = plansBlock.match(new RegExp(`<section class="gp-faq3"[^>]*data-faq3="${key}"[^>]*>([\\s\\S]*?)</section>`));
  assert.ok(m, `${key} 三題快答`);
  return m[1];
}
/** 把 HTML 拆成一個個元素文字，再按句號切句 */
function htmlSentences(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .split(/<\/?(?:p|li|h3|h4|h5|span|a|div|strong|section|article)[^>]*>/)
    .map(strip)
    .flatMap((t) => t.split(/[。；]/))
    .map((t) => t.trim())
    .filter(Boolean);
}
const textSentences = (s) => String(s).split(/[。；]/).map((t) => t.trim()).filter(Boolean);

test("B1 價目表、三題快答、FAQPage JSON-LD、伺服器方案文案：提到 FB／IG 的句子都要寫明還沒接好，不出現「全平台可發 FB／IG」類說法", () => {
  const sources = [
    ["價目表區塊", htmlSentences(plansBlock)],
    ["FAQPage JSON-LD", faqAnswers().flatMap((x) => [x.q, ...textSentences(x.a)])],
    ["伺服器方案表", Object.values(GEO_PAY_PLANS).flatMap((p) => [p.label, p.name, ...textSentences(p.summary), ...textSentences(p.payNote)])],
  ];
  for (const [where, sentences] of sources) {
    for (const s of sentences) {
      if (FBIG.test(s)) assert.match(s, NOT_YET, `${where} 這句暗示能發 FB／IG：「${s}」`);
    }
  }
  const all = plansBlock + JSON.stringify(faqAnswers()) + JSON.stringify(Object.values(GEO_PAY_PLANS));
  for (const bad of ["都想顧就選全平台", "發文幫手支援的平台都能用", "1 個平台"]) {
    assert.equal(all.includes(bad), false, `不能再出現「${bad}」`);
  }
  // JSON-LD 只要提到全平台，就要同一段寫「接線完成後開放」
  for (const x of faqAnswers()) {
    if (/全平台/.test(x.a)) assert.match(x.a, /接線完成後開放/, `JSON-LD「${x.q}」提到全平台但沒寫還沒開放`);
  }
});

test("B2 自助版只賣「官網＋Threads」NT$590／月：價目卡、方案表、快答、快答按鈕都一致", () => {
  const plan = GEO_PAY_PLANS["self-1p-month"];
  assert.equal(plan.amountTwd, 590);
  assert.equal(plan.months, 1);
  assert.match(plan.label, /官網＋Threads/);
  assert.match(plan.name, /官網＋Threads/);
  assert.match(plan.summary, /官網.*Threads/);
  const c = card("self-1p-month");
  assert.match(strip(c.match(/<h4>([\s\S]*?)<\/h4>/)[1]), /官網＋Threads/);
  assert.match(c, /平台數：官網＋Threads/);
  assert.match(c, /<a[^>]*href="\/pay\/\?plan=self-1p-month"[^>]*data-pay-online[^>]*hidden[^>]*>線上付款 NT\$590/);
  const self = faq3("self");
  assert.match(strip(self), /官網＋Threads NT\$590／月/);
  assert.match(self, /<div class="gp-faq3-actions">[\s\S]*?href="\/pay\/\?plan=self-1p-month"[\s\S]*?線上付款 NT\$590（官網＋Threads・1 個月）/);
  // geo15-an-07（12-03）：FAQPage 只放頁面看得到的 5 題，不再把 12 題快答掛進 JSON-LD；
  // 快答金額以頁面可見文字為準（上面已檢查）。
  assert.equal(faqAnswers().some((x) => x.q === "自助版發文幫手大概多少？"), false, "FAQPage 不再掛看不到的快答");
});

test("B3 全平台月繳／年繳：卡片一打開就看得到「FB、IG 接線完成後開放」（不靠 JS），方案設定保留；付款頁顯示伺服器給的暫停說明", () => {
  for (const id of PAUSED) {
    assert.ok(GEO_PAY_PLANS[id], `${id} 方案設定不能刪`);
    const c = card(id);
    const notice = c.match(/<p class="gp-closed gp-paused" data-pay-closed="[^"]+"([^>]*)>([\s\S]*?)<\/p>/);
    assert.ok(notice, `${id} 要有暫停說明`);
    assert.equal(/\bhidden\b/.test(notice[1]), false, `${id} 暫停說明要直接顯示`);
    assert.match(notice[2], /FB、IG 接線完成後開放/);
    assert.equal(/本月名額已滿/.test(c), false, `${id} 不是名額滿，不能寫名額已滿`);
    assert.match(strip(c.match(/<h4>([\s\S]*?)<\/h4>/)[1]), /接線完成後開放/);
    assert.equal(/is-featured/.test(home.match(new RegExp(`<article class="([^"]*)" data-gp-plan="${id}">`))[1]), false, `${id} 暫停中不當主推`);
  }
  // 付款頁：關閉原因由伺服器給，不能一律寫「名額已滿」
  assert.match(payJs, /closed_message/);
});

test("B4 判定書低項：開通要綁 Threads、不寫「當天」；半代操／全代操寫每月限名額；全代操先做健檢；Google 商家寫明阿男人工發；不寫沒依據的「幾週」", () => {
  const self = strip(faq3("self"));
  assert.match(self, /綁定.*Threads|Threads.*綁定/, "自助版開始要提到綁定 Threads");
  assert.equal(/當天/.test(self), false, "沒依據的「當天」拿掉");
  for (const key of ["semi", "full-geo"]) {
    assert.match(strip(faq3(key)), /每月限名額/, `${key} 快答要寫每月限名額`);
  }
  const full = faq3("full-geo");
  const actions = full.match(/<div class="gp-faq3-actions">([\s\S]*?)<\/div>/)[1];
  assert.match(strip(actions), /建議先做 GEO 健檢（NT\$3,800）/, "全代操付款鈕旁提醒先做健檢");
  assert.equal(/AI 改口通常要幾週/.test(home), false);
  assert.equal(/第一個月就開始發/.test(home), false);
  // Google 商家發文幫手沒接線：價目卡與快答都要寫阿男人工發
  for (const s of [...htmlSentences(plansBlock), ...faqAnswers().flatMap((x) => textSentences(x.a)), ...textSentences(GEO_PAY_PLANS["full-geo"].summary)]) {
    if (/Google 商家貼文/.test(s)) assert.match(s, /阿男人工發/, `Google 商家貼文要寫阿男人工發：「${s}」`);
  }
  // geo-halfop-v2-2（總經理 2026-12-08 裁定）：半代操 v2 砍手動代發 Threads，改內含 590 自助發文幫手＋拆草稿一鍵確認、零手工代發
  assert.match(card("semi-8x2"), /零手工代發/);
  assert.match(card("semi-12x3"), /零手工代發/);
  assert.equal(/阿男手動發/.test(card("semi-8x2")), false, "semi-8x2 不得再出現阿男手動發");
  assert.equal(/阿男手動發/.test(card("semi-12x3")), false, "semi-12x3 不得再出現阿男手動發");
});
