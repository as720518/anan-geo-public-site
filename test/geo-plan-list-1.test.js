// node --test test/geo-plan-list-1.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const facts = JSON.parse(read("../../anan-fact-source/entities/anan-geo.json"));
const { semi_8x2_4800: base, semi_12x3_6800: plus, full_geo_16800: full } = facts.services_and_plans;
const { common_principles: common, geo_managed_3m: refund, geo_audit_3800: audit } = facts.boundaries.refund_policy.value;
const pricing = read("../index.html").match(/<section class="act" id="pricing">([\s\S]*?)<\/section>/)[1];
const all = read("../all/index.html");
const plain = s => s.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
const money = n => n.toLocaleString("en-US");
const labels = ["店家資料", "服務頁", "常見問答", "Google 商家", "名錄與合作", "社群貼文", "影片", "每月報告", "附送工具", "你的時間", "續費", "停用與退款"];

test("首頁直接顯示三欄，沒有收合、重複的範圍段落或指定術語", () => {
  const block = pricing.match(/<div id="monthly-plans"[^>]*>([\s\S]*?)<!-- \/monthly-plans -->/)?.[1];
  assert.ok(block, "缺少每月方案比較");
  assert.doesNotMatch(block, /<details|<script|<template|\shidden\b|data-scope=|同行|同業/);
  assert.equal(pricing.slice(0, pricing.indexOf(block)).split(/<details\b/).length,
    pricing.slice(0, pricing.indexOf(block)).split("</details>").length);
  assert.equal(block.match(/class="monthly-list"/g)?.length, 3);
  assert.doesNotMatch(plain(pricing), /80格探針|4層月報|CIT|三端一致|實體消歧|可控外聯/i);
});

function checkRows(html, source) {
  const p = source.value;
  const managed = p.manual_social_posting;
  const m = p.includes_semi_12x3_modules ? plus.value : p;
  const list = html.match(/<dl class="monthly-list"[^>]*>([\s\S]*?)<\/dl>/)?.[1] || "";
  const rows = [...list.matchAll(/<dt>(.*?)<\/dt>\s*<dd>(.*?)<\/dd>/g)];
  assert.deepEqual(rows.map(r => r[1]), labels);
  const check = (label, numbers, ...phrases) => {
    const text = plain(rows.find(r => r[1] === label)[2]);
    assert.deepEqual((text.match(/\d[\d,]*/g) || []).map(n => Number(n.replaceAll(",", ""))), numbers, label);
    for (const phrase of phrases) assert.ok(text.includes(plain(phrase)), label + " 缺 " + phrase);
  };
  // 沒有獨立數值欄位的時限和腳本規格，另核對母表原文。
  const copy = plain((managed ? plus : source).display_text);
  for (const phrase of ["改價改時7天內同步", "舊頁5%", "4+分類", "1支1～3分鐘", "核心5題"].slice(0, m.core_questions_stability_runs ? 5 : 4)) {
    assert.ok(copy.includes(phrase), phrase);
  }
  assert.ok(copy.includes("每週轉貼3句") && copy.includes("照5句清單"));
  assert.ok(copy.includes("300字說明欄") && copy.includes("啟動20分鐘"));
  check("店家資料", [7], "改價", "7天內同步", "營業時間", "官網", "社群");
  check("服務頁", [m.service_pages_per_month, 5], "新建", "舊頁", "5%");
  check("常見問答", [m.faq_questions_per_month, ...(managed ? [p.monthly_site_qa_articles] : [])], "LINE", managed ? "官網問答文" : "題");
  check("Google 商家", [4], "分類", "評論", managed ? "阿男人工發" : "自己發");
  check("名錄與合作", [...m.first_month_directories.split("-").map(Number), m.monthly_outreach_proposals], "首月", "次月起每月", "封", ...(m.includes_unlinked_mention_reclaim ? ["補連結"] : []));
  check("社群貼文", managed ? [p.monthly_social_posts, p.social_platforms_count] : m.monthly_social_drafts_range.split("-").map(Number),
    "阿男寫", "確認", managed ? "阿男代發" : "自己發");
  check("影片", [1, 1, 3], m.video_script_cadence === "quarterly" ? "每季" : "每月", "腳本", "你拍", managed ? "阿男剪" : "自己剪", "上架", "YouTube");
  check("每月報告", [m.probe_questions, m.probe_engines.length, m.probe_grid_cells, m.monthly_report_layers,
    ...(m.core_questions_stability_runs ? [5, m.core_questions_stability_runs, m.competitor_benchmarks] : [])], "截圖", "下月");
  check("附送工具", [], "發文幫手", ...m.self_serve_poster_platforms, "老闆小秘書基本版");
  check("你的時間", [p.owner_effort_minutes_per_month_max, 3, 5], "每月", "分鐘", "每週", "客人");
  assert.equal(p.months, refund.first_payment_months);
  assert.equal(p.first_payment_twd, p.months * p.unit_amount_twd);
  assert.ok(plain(html).includes("NT$" + money(p.unit_amount_twd) + "／月"));
  const header = plain(html.split('<dl class="monthly-list"')[0]).replaceAll("NT$", "");
  assert.ok(header.includes("首付" + p.months + "個月" + money(p.first_payment_twd)));
  check("續費", [p.months + 1], "每月續費");
  check("停用與退款", [], "隨時可停", "未開始", refund.unstarted_months, refund.current_month);
  if (managed) assert.ok(plain(html).includes("先做" + money(audit.price_twd) + "元健檢"));
  return plain(list);
}

for (const plan of [base, plus, full]) {
  const id = plan.value.plan_id;
  test(id + " 首頁與 /all/ 靜態十二列、分工及數量對照母表", () => {
    const homeCard = pricing.split('data-home-plan-scope="' + id + '"')[1]?.split("<!-- /home-plan-scope -->")[0];
    const allCard = all.split('data-gp-plan="' + id + '"')[1]?.split("</article>")[0];
    assert.ok(homeCard && allCard);
    assert.equal(checkRows(homeCard, plan), checkRows(allCard, plan));
  });
}

test("兩頁保留單店範圍、費用限制及退款管道", () => {
  for (const html of [pricing.split('id="monthly-plans"')[1]?.split("<!-- /monthly-plans -->")[0],
    all.split('data-gp-plan="semi-8x2"')[1]?.split('data-gp-plan="entry-audit"')[0]]) {
    for (const phrase of ["單一店家", "修改次數依報價單約定", "不保證刊登", "不買假評", "不承諾排名", "廣告費另付",
      common.human_handoff_button, common.refund_window_days + "天內原路退回", "不收手續費", "不因排名退款", "退該項"]) {
      assert.ok(plain(html || "").includes(phrase), phrase);
    }
  }
});
