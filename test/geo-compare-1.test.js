/**
 * geo-compare-1：首頁讓人一眼看懂「免費看網站分數」和「GEO 健檢 NT$3,800」差在哪
 *
 * CP-1 對照區在免費檢查框後、價目表前，兩邊該講的都有
 * CP-2 對照區的價格、天數、題數、平台、重測天數跟付款程式、給 AI 讀的價目、條款一致
 * CP-3 NT$3,800 卡預設三行，其餘點「看完整內容」；原本的字一個都沒少，退款與不包含不用點就看得到
 * CP-4 首屏的數字與來源沒變，講成白話
 * CP-5 全站沒有把免費的還叫健檢／初檢；付費的名字、網址、方案代號沒動
 * CP-6 不催逼、不誇大，連結都有落點
 * CP-7 合夥人給店家的簡報（螢幕、列印、存 PDF 同一份）：免費的叫「免費看網站分數」，付費的只叫「GEO 健檢」
 * CP-8 寄給店家的信：寄件人、主旨、內文同樣兩個名字，沒有舊名稱
 * CP-9 後台貼進 LINE 給店家的文字、合夥人權限提示、免費結果的提示語也一致
 * 跑法：node --test test/geo-compare-1.test.js
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildBossReportHtml } from "../admin/boss-report.js";
import { buildClientQuoteText } from "../admin/pricing-calc.js";
import { PUBLIC_SHARE_PAGES } from "../admin/share-links.js";
import { onRequest as adminApi } from "../functions/api/admin.js";
import { onRequest as leadApi } from "../functions/api/lead.js";
import { GEO_PAY_PLANS } from "../functions/lib/geo-pay.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const text = (h) => h.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const FREE = "免費看網站分數";
const home = () => read("index.html");
const pick = (html, re, name) => {
  const m = html.match(re);
  assert.ok(m, `找不到${name}`);
  return m[0];
};
const compare = () => pick(home(), /<section class="act" id="compare"[\s\S]*?<\/section>/, "對照區");
const hero = () => pick(home(), /<section class="hero"[\s\S]*?<\/section>/, "首屏");
const card = () => pick(home(), /<article class="price-card is-anchor"[\s\S]*?<\/article>/, " NT$3,800 卡");
const fold = () => pick(card(), /<details class="card-fold">[\s\S]*?<\/details>/, "「看完整內容」");
const cells = (side) =>
  [...compare().matchAll(/<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/g)].filter((m) => m[2].includes(`data-side="${side}"`)).map((m) => text(m[3])).join(" ");

test("CP-1 對照區在免費檢查框後、價目表前；兩邊各講清楚看什麼、多久、拿到什麼、適合誰", () => {
  const h = home();
  assert.ok(h.indexOf('id="quick-check"') < h.indexOf('id="compare"'));
  assert.ok(h.indexOf('id="compare"') < h.indexOf('id="pricing"'));
  const free = cells("free");
  const paid = cells("paid");
  for (const w of [FREE, "大門有沒有開", "有沒有文字導覽", "首頁寫得清不清楚", "約 10 秒", "總分", "不會去問 ChatGPT", "想先自己看看", "自己會改"]) assert.ok(free.includes(w), `免費：${w}`);
  for (const w of ["GEO 健檢", "NT$3,800", "20 題客人會問的話", "ChatGPT、Perplexity、Gemini", "有沒有講錯", "約 5 個工作天", "問答原文截圖", "先改哪裡", "14 天內", "再測一次", "已經有客人說 ChatGPT 講錯"]) assert.ok(paid.includes(w), `付費：${w}`);
  assert.doesNotMatch(free, /健檢|初檢/);
  assert.ok(text(compare()).includes("先測免費的。看完會改，就不用買。"));
});

test("CP-2 對照區的數字跟付款程式、給 AI 讀的價目一致", () => {
  const plan = GEO_PAY_PLANS["entry-audit"];
  const scope = JSON.parse(read("ai/summary.json")).pricing.find((p) => p.id === "entry-audit").scope;
  assert.deepEqual([...new Set(text(compare()).match(/NT\$[\d,]+/g))], [`NT$${plan.unitAmountTwd.toLocaleString("en-US")}`]);
  assert.match(plan.summary, /20 個真實客人提問/);
  assert.ok(scope.includes.includes("涵蓋 ChatGPT、Perplexity、Gemini"));
  assert.ok(scope.includes.includes("交付報告後 14 天內免費問到懂並附 1 次重測"));
  assert.ok(scope.acceptance.includes("約 5 個工作天"));
  assert.ok(scope.acceptance.includes("20 題原始回答與截圖"));
  assert.deepEqual((cells("paid").match(/\d+ (?:題|個工作天|天)/g) || []).sort(), ["14 天", "20 題", "5 個工作天"]);
});

test("CP-3 NT$3,800 卡預設三行，點「看完整內容」才展開；退款與不包含不用點就看得到", () => {
  const c = card();
  const f = fold();
  assert.match(text(pick(f, /<summary[\s\S]*?<\/summary>/, "展開鍵")), /看完整內容/);
  const outside = c.replace(f, "");
  const lines = [...pick(outside, /<ul class="card-three">[\s\S]*?<\/ul>/, "三行").matchAll(/<li>/g)];
  assert.equal(lines.length, 3);
  assert.ok(text(read("terms/index.html")).includes("開工前全退；交報告後不退。"));
  assert.ok(text(outside).includes("開工前全退；交報告後不退。"), "退款照條款逐字");
  assert.match(outside, /href="\/terms\/#payment"/);
  assert.match(text(outside), /不包含.*代改/);
  assert.match(outside, /href="\/pay\/\?plan=entry-audit"/);
  assert.doesNotMatch(outside, /class="card-scope"/);
  const s = JSON.parse(read("ai/summary.json")).pricing.find((p) => p.id === "entry-audit");
  for (const w of [s.scope.includes, s.scope.excludes, s.scope.acceptance, s.trial_entry]) assert.ok(text(f).includes(w), w.slice(0, 24));
  assert.ok(text(f).includes("20 題真實客問跨平台實測＋白話修復清單（5 個工作天交付；30 天內升級官網改造全額折抵）。"));
});

test("CP-4 首屏數字與來源不變，講成白話；41→89 不寫成免費工具的分數", () => {
  // geo-small-shop-1：另核對 M07 的日期和交期，原抽測的數字仍逐一比對。
  const sample = pick(hero(), /<figure class="answer-sample"[^>]*>[\s\S]*?<\/figure>/, "M07 節錄");
  assert.deepEqual(text(sample).match(/\d+/g), ["1", "10", "2026", "12", "28"]);
  const t = text(hero().replace(sample, ""));
  for (const w of ["0/22", "50%", "1,298", "7/7", "41", "89", "一個品牌", "每家店"]) assert.ok(t.includes(w), w);
  assert.deepEqual([...new Set(t.match(/\d[\d,]*(?:\/\d+)?%?/g))].sort(), ["0/22", "1,298", "10", "11/18", "14", "2", "24", "35", "41", "50%", "7", "7/7", "89"].sort());
  assert.doesNotMatch(t, /文字結構|露出|原答|讀得懂的/);
  assert.ok(t.includes(FREE));
  assert.doesNotMatch(text(pick(hero(), /<p class="hero-note">[\s\S]*?<\/p>/, "按鈕下說明")), /41|89/);
});

/** 訪客看得到的檔（不含後台、測試、內部文件） */
const publicFiles = () =>
  execFileSync("git", ["-c", "core.quotepath=off", "ls-files"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(html|js|json|txt|xml)$/.test(f) && !/^(admin|test|docs|desk|scripts)\//.test(f));

test("CP-5 全站沒有把免費的還叫健檢／初檢；付費名稱、網址與方案代號沒動", () => {
  const bad = /初檢|免費[^。，；、<"」＋→]{0,14}健檢|(?:10|十) ?秒[^。，；、<"」]{0,10}健檢|秒免費檢測|>免費檢測</;
  // 例外只有一個：辨識客人網站用字的詞庫（總經理 12-27 裁定不動）
  const skip = { "functions/lib/conversion-wuxing.js": /"免費初檢", "免費健檢", "免費檢測"/ };
  const hits = [];
  for (const f of publicFiles()) {
    for (const [i, l] of read(f).split("\n").entries()) if (bad.test(l) && !skip[f]?.test(l)) hits.push(`${f}:${i + 1} ${l.match(bad)[0]}`);
  }
  assert.deepEqual(hits, []);
  for (const f of ["index.html", "all/index.html", "free-check/index.html", "faq/index.html", "llms.txt", "llms-full.txt", "ai/summary.json", "functions/lib/geo-articles.js"]) assert.ok(read(f).includes(FREE), f);
  assert.match(home().match(/property="og:description" content="([^"]*)"/)[1], new RegExp(FREE));
  assert.equal(GEO_PAY_PLANS["entry-audit"].label, "GEO 健檢");
  assert.match(card(), /<h3>GEO 健檢<\/h3>/);
  assert.match(home(), /action="\/all\/#live-check"/);
});

test("CP-6 對照區與首屏不催逼、不誇大，頁內連結都有落點", () => {
  assert.doesNotMatch(`${text(compare())} ${text(hero())}`, /(?<![A-Za-z])AI(?![A-Za-z])|優惠|折扣|限時|限量|倒數|錯過|立刻|馬上|一定會|保證/);
  for (const m of compare().matchAll(/href="#([^"]+)"/g)) assert.ok(home().includes(`id="${m[1]}"`), m[1]);
});

/** 店家看得到的字：不准有舊名稱；「健檢」前面一定要有「GEO 」（企業方案另有自己的名字） */
const assertNames = (t, where) => {
  assert.equal(t.match(/.{0,12}(?:初檢|體檢|免費健檢|免費檢測|深度健檢|入門實測健檢)/)?.[0], undefined, `${where}：還有舊名稱`);
  assert.equal(t.match(/.{0,10}(?<!GEO )健檢/)?.[0], undefined, `${where}：付費的要寫「GEO 健檢」`);
};
const visible = (h) => text(h.replace(/<(style|script)[\s\S]*?<\/\1>/g, " "));
const site = (host, score) => ({ target_url: `https://${host}/`, score, grade_light: score >= 80 ? "green" : score >= 50 ? "yellow" : "red" });

test("CP-7 合夥人簡報：徽章、標題、下一步都用新名稱；帶不帶姓名、單站或同業比較都一樣", () => {
  for (const partnerName of ["", "王小美"]) {
    for (const competitorReports of [[], [site("rival.example.net", 80)]]) {
      for (const score of [30, 62, 89]) {
        const html = buildBossReportHtml({ clientName: "暖光咖啡", partnerName, competitorReports, targetReport: site("warm.example.com", score) });
        const where = `${partnerName || "沒帶姓名"}／${competitorReports.length} 家對手／${score} 分`;
        assertNames(visible(html), where);
        assert.match(html.match(/<title>([^<]*)/)[1], /免費看網站分數/, where);
        assert.ok(visible(html).includes("預約「GEO 健檢」（NT$3,800，30 天內升級改造可全額折抵）"), where);
        const badge = html.match(/<div class="partner-badge"[\s\S]*?<\/div>/)?.[0] || "";
        assert.equal(text(badge), partnerName ? `特約合夥人推薦・${FREE} 服務窗口：王小美` : "", where);
      }
    }
  }
  assert.ok(!buildBossReportHtml({ partnerName: "<img src=x>", targetReport: site("a.example.com", 62) }).includes("<img src=x>"));
});

test("CP-8 寄給店家的三封信與站長通知：寄件人、主旨、內文都用新名稱", async () => {
  for (const pk of [{}, { competitor_url: "https://rival.example.net/", competitor_score: 80, competitor_report: site("rival.example.net", 80) }]) {
    const mails = [];
    await leadApi({
      request: new Request("https://anangeo.com/api/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "guest@example.org", consent: true, shop_name: "暖光咖啡", target_url: "https://warm.example.com/", score: 62, report: site("warm.example.com", 62), ...pk }),
      }),
      env: { RESEND_API_KEY: "test-key", ADMIN_NOTIFY_EMAIL: "admin@example.org" },
      fetch: async (_u, init) => (mails.push(JSON.parse(init.body)), new Response("{}", { status: 200 })),
    });
    assert.equal(mails.length, 4);
    for (const m of mails) for (const k of ["from", "subject", "html", "text"]) assertNames(k === "html" ? visible(m[k]) : m[k], `${m.subject}／${k}`);
    const guest = mails.filter((m) => m.to[0] === "guest@example.org").map((m) => m.subject);
    assert.deepEqual(guest, [
      "你申請的〈暖光咖啡〉免費看網站分數報告",
      "〈暖光咖啡〉免費看網站分數後續：為什麼 ChatGPT 與 Gemini 還是推薦對手或報錯價格",
      "你上週申請的〈暖光咖啡〉免費看網站分數：20 題 GEO 健檢說明",
    ]);
  }
});

test("CP-9 貼進 LINE 的摘要與報價、合夥人權限提示、免費結果的提示語都用新名稱", async () => {
  const fn = read("admin/admin.js").match(/ {2}function buildLineSummaryText\([\s\S]*?\n {2}\}\n/)[0];
  const summary = vm.runInNewContext(`${fn};buildLineSummaryText(d)`, {
    d: { client_name: "暖光咖啡", target: { ...site("warm.example.com", 62), checks: {} } },
    getEffectivePartnerName: () => "王小美",
    hostOnly: (u) => new URL(u).hostname,
  });
  assert.ok(summary.startsWith(`【${FREE}｜暖光咖啡】`), summary);
  assertNames(summary, "LINE 摘要");
  assertNames(buildClientQuoteText({ planId: "entry_audit", partnerName: "王小美" }), "LINE 報價");
  assertNames(buildClientQuoteText({ planId: "entry_rebuild", adjustmentId: "credit_3800" }), "LINE 報價（折抵）");
  assert.ok(PUBLIC_SHARE_PAGES.find((p) => p.id === "home").desc.includes(FREE));

  const env = { GEO_ADMIN_PASSWORD: "local-test-admin", PARTNER_ACCESS_CODE: "local-test-partner" };
  const call = (p, init) => adminApi({ request: new Request(`https://anangeo.com${p}`, init), env });
  const login = await call("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "local-test-partner", partner_name: "王小美" }) });
  assert.equal((await login.json()).role, "partner");
  const denied = await call("/api/admin/overview", { headers: { Cookie: login.headers.get("set-cookie").split(";")[0] } });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, `合夥人權限僅開放關鍵字找對手與${FREE}，無法存取總名單或站長管理端點。`);

  for (const f of ["functions/api/lead.js", "functions/api/check.js", "app.js"]) {
    for (const [i, l] of read(f).split("\n").entries()) if (/@954pwtpz.{0,12}預約.*健檢/.test(l)) assertNames(l, `${f}:${i + 1}`);
  }
});
