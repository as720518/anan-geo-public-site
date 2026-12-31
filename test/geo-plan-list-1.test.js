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
const labels = ["店家資料", "平常檢查", "服務頁", "常見問答", "Google 商家", "名錄與合作", "社群貼文", "影片", "每月報告", "原稿歸屬", "附送工具", "你的時間", "續費", "停用與退款"];

const visible = html => html.replace(/<!--[\s\S]*?-->/g, "")
  .replace(/<details class="monthly-scope">\s*(<summary>看完整範圍<\/summary>)[\s\S]*?<\/details>/g, "$1");

test("首頁三欄明細直接顯示，僅完整條款可收合及使用指定術語", () => {
  const block = pricing.match(/<div id="monthly-plans"[^>]*>([\s\S]*?)<!-- \/monthly-plans -->/)?.[1];
  assert.ok(block, "缺少每月方案比較");
  assert.doesNotMatch(visible(block), /<details|<script|<template|\shidden\b|data-scope=|同業/);
  assert.equal(pricing.slice(0, pricing.indexOf(block)).split(/<details\b/).length,
    pricing.slice(0, pricing.indexOf(block)).split("</details>").length);
  assert.equal(block.match(/class="monthly-list"/g)?.length, 3);
  assert.doesNotMatch(plain(visible(pricing)), /80格探針|4層月報|CIT|三端一致|實體消歧|可控外聯/i);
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
  check("名錄與合作", [...m.first_month_directories.split("-").map(Number), m.monthly_outreach_proposals, ...(managed ? [] : [5])], "首月", "次月起每月", "封", ...(m.includes_unlinked_mention_reclaim ? ["補連結"] : []));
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
  test(id + " 首頁與 /all/ 靜態十四列、分工及數量對照母表", () => {
    const homeCard = pricing.split('data-home-plan-scope="' + id + '"')[1]?.split("<!-- /home-plan-scope -->")[0];
    const allCard = all.split('data-gp-plan="' + id + '"')[1]?.split("</article>")[0];
    assert.ok(homeCard && allCard);
    assert.equal(checkRows(visible(homeCard), plan), checkRows(visible(allCard), plan));
  });
}

test("兩頁保留單店範圍、費用限制及退款管道", () => {
  for (const html of [pricing.split('id="monthly-plans"')[1]?.split("<!-- /monthly-plans -->")[0],
    all.split('data-gp-plan="semi-8x2"')[1]?.split('data-gp-plan="entry-audit"')[0]]) {
    for (const phrase of ["單一店家", "修改次數依報價單約定", "不保證刊登", "不買假評", "不承諾排名", "廣告費另付",
      common.human_handoff_button, common.refund_window_days + "天內原路退回", "不收手續費", "不因排名退款", "退該項"]) {
      assert.ok(plain(visible(html || "")).includes(phrase), phrase);
    }
  }
});

// 第一輪退件：母表沒另列檢查週期。用已公開的約定與 AI 讀到的頻率交叉核對，
// 也要確定條款跟著正確的方案，不能只檢查整頁有沒有出現數字。
const summary = JSON.parse(read("../ai/summary.json")).pricing;
const pages = [
  ["首頁", pricing.split('id="monthly-plans"')[1].split("<!-- /monthly-plans -->")[0], "data-home-plan-scope", "<!-- /home-plan-scope -->"],
  ["/all/", all.split('id="services"')[1].split("<!-- GEO-PLANS-END -->")[0], "data-gp-plan", "</article>"],
];
for (const [id, days] of [["semi-8x2", 7], ["semi-12x3", 5], ["full-geo", 3]]) {
  test(id + " 平時查詢、改頁期限、抽查與原稿歸屬", () => {
    const { frequency } = summary.find(p => p.id === id).scope;
    assert.equal(frequency.check_ai, "每 " + days + " 天");
    assert.equal(frequency.mine_queries, frequency.check_ai);
    for (const [name, section, attr, end] of pages) {
      const raw = section.split(attr + '="' + id + '"')[1].split(end)[0];
      const shown = visible(raw);
      const card = plain(shown);
      const check = plain(shown.match(/<dt>平常檢查<\/dt>\s*<dd>(.*?)<\/dd>/)?.[1] || "");
      assert.ok(check.includes(plain(frequency.disclaimer)), name + " 可見限制");
      assert.ok(check.includes(plain(frequency.update_pages.split("（")[0])), name + " 改頁時限");
      assert.match(shown, /<dt>你的時間<\/dt>\s*<dd>.*邀評.*<\/dd>/, name + " 邀評");
      assert.match(shown, /href="https:\/\/line\.me\/R\/ti\/p\/@954pwtpz"/);
      if (id !== "semi-8x2") {
        assert.ok(card.includes("2家同行的對照結果"));
        assert.ok(card.includes("每季清查並追蹤各平台的舊說法"));
      }
      assert.ok(check.includes(plain(frequency.check_ai) + "查搜尋助理怎麼介紹你的店，也找客人新問的問題"), name + " 平時檢查");
      assert.ok(card.includes("每月用同樣20題問4個平台"), name + " 同題月度比對");
      assert.ok(card.includes("原稿與圖檔每月一併交給你，所有權歸店家"), name + " 每月交件");
      if (id === "full-geo") {
        assert.equal(frequency.update_pages, "有問題 3 天內改好");
        assert.ok(card.includes("AI提及報告和月底成效小結"));
        assert.ok(card.includes("網頁有問題3天內改好"), name + " 網頁修正期限");
      } else {
        assert.ok(card.includes("每月抽查5條三個月前發布的連結是否還在"), name + " 連結抽查");
        assert.ok(!card.includes("3天內改好"), name + " 半代操不套用全代操期限");
      }
    }
  });
}

test("兩頁都把平時檢查和每月比對分開說，保留完整的頻率限制", () => {
  for (const [name, section] of pages) {
    const text = plain(visible(section));
    assert.ok(text.includes("沒有官網，建議先做3,800元健檢或18,000元官網改造"));
    assert.ok(text.includes("平時找新問題，每月另用同一批問題比對回答"), name + " 檢查與月報");
  }
});

test("兩頁各卡保留一份預設收合的完整範圍，逐字比對三段條款", () => {
  for (const [name, section, attr, end] of pages) {
    for (const id of ["semi-8x2", "semi-12x3", "full-geo"]) {
      const raw = section.split(attr + '="' + id + '"')[1].split(end)[0];
      const folds = [...raw.matchAll(/<details class="monthly-scope">\s*<summary>看完整範圍<\/summary>([\s\S]*?)<\/details>/g)];
      assert.equal(folds.length, 1, name + id);
      assert.equal(raw.match(/data-scope=/g)?.length, 3);
      const { scope } = summary.find(p => p.id === id);
      for (const key of ["includes", "excludes", "acceptance"]) {
        const part = folds[0][1].split('data-scope="' + key + '"')[1];
        assert.equal(part.match(/<dd>(.*?)<\/dd>/)[1], scope[key], name + id + key);
      }
    }
  }
});

for (const [name, section, attr, end] of pages) {
  test(name + " 合作與搜尋結果保留不恐嚇的承諾", () => {
    const terms = visible(section).match(/<strong>合作與搜尋結果<\/strong>(.*?)<\/p>/)?.[1];
    assert.match(plain(terms || ""), /不恐嚇/);
  });

  for (const plan of [base, plus, full]) {
    const id = plan.value.plan_id;
    test(name + " " + id + " 明列每月檢查搜尋引擎能否讀取官網", () => {
      const source = plan.value.includes_semi_12x3_modules ? plus : plan;
      assert.match(source.display_text, /每月巡檢爬蟲/);
      const card = section.split(attr + '="' + id + '"')[1].split(end)[0];
      const info = visible(card).match(/<dt>店家資料<\/dt>\s*<dd>(.*?)<\/dd>/)?.[1];
      assert.match(plain(info || ""), /每月檢查一次搜尋引擎能不能讀到你的官網/);
    });
  }
}
