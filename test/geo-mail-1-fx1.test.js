// geo-mail-1-fx1：判定書補件（報告信不含獨立「AI」等禁字；重新整理後提醒還在；隱私頁寫到店名；後續信退訂方式真的收得到）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { onRequest } from "../functions/api/lead.js";
import { runGeoBasicCheck } from "../functions/api/check.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.UTC(2026, 10, 29, 1, 0, 0);
const BANNED = /(?<![A-Za-z0-9])AI(?![A-Za-z0-9])|人工智慧|優惠|折扣|限時|免費領取/;
const c = (score, max_score, light, summary) => ({ score, max_score, light, summary });

// 與判定書重現用的 geo-mail-1-evidence/dump-mails.mjs 同一組資料
const EVIDENCE_REPORT = {
  target_url: "https://warm.example.com/",
  score: 62,
  grade_light: "yellow",
  checks: {
    robots: c(30, 35, "green", "主要 AI 搜尋爬蟲都放行。"),
    llms: c(8, 30, "red", "沒有找到 llms.txt。"),
    homepage: c(24, 35, "yellow", "首頁標題有寫，缺少 JSON-LD 店家資料。"),
  },
  recommendations: ["補上 llms.txt，列出店名、地址、價目頁。"],
};

async function send(body) {
  const mails = [];
  await onRequest({
    request: new Request("https://anangeo.com/api/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "guest@example.org",
        consent: true,
        shop_name: "暖光手作咖啡",
        target_url: body.report.target_url,
        score: body.report.score,
        ...body,
      }),
    }),
    env: { RESEND_API_KEY: "test-key", ADMIN_NOTIFY_EMAIL: "admin@example.org" },
    now: NOW,
    fetch: async (url, init) => {
      assert.equal(String(url), "https://api.resend.com/emails", "測試不可打到別的網址");
      mails.push(JSON.parse(init.body));
      return new Response("{}");
    },
  });
  return {
    report: mails.find((m) => m.to[0] === "guest@example.org" && !m.scheduled_at),
    day3: mails.find((m) => m.scheduled_at === new Date(NOW + 72 * 3600e3).toISOString()),
    day7: mails.find((m) => m.scheduled_at === new Date(NOW + 168 * 3600e3).toISOString()),
  };
}

function assertClean(mail, label) {
  for (const part of ["subject", "html", "text"]) {
    const hit = BANNED.exec(mail[part]);
    assert.ok(!hit, `${label} 的 ${part} 有禁字：…${hit && mail[part].slice(Math.max(0, hit.index - 20), hit.index + 20)}…`);
  }
}

test("fx1-1 判定書重現：同一組證據資料的報告信（單站、對手比較）不含獨立「AI」與其他禁字", async () => {
  const rival = { ...EVIDENCE_REPORT, target_url: "https://rival.example.net/", score: 80 };
  for (const body of [
    { report: EVIDENCE_REPORT },
    { report: EVIDENCE_REPORT, competitor_url: rival.target_url, competitor_score: 80, competitor_report: rival },
  ]) {
    const { report } = await send(body);
    assertClean(report, "報告信");
    for (const keep of ["爬蟲放行（robots.txt）", "導覽索引（llms.txt）", "主要搜尋爬蟲都放行", "20 題", "不保證", "一定被推薦"]) {
      assert.ok(report.html.includes(keep) && report.text.includes(keep), `重點不見了：${keep}`);
    }
  }
});

test("fx1-2 沒有建議時的預設句也不含「AI」，意思還在", async () => {
  const { report } = await send({ report: { ...EVIDENCE_REPORT, recommendations: [] } });
  assertClean(report, "沒有建議的報告信");
  assert.ok(report.text.includes("下一步可以實測 20 題"));
});

const GOOD_ROBOTS = "User-agent: *\nAllow: /\n";
const BLOCK_ALL = "User-agent: *\nDisallow: /\n";
const SCENARIOS = {
  全部放行: { robots: [200, GOOD_ROBOTS], llms: [404, ""], home: [200, "<html><head><title>暖光 AI 咖啡｜限時優惠</title></head><body><p>hi</p></body></html>"] },
  全部封鎖: { robots: [200, BLOCK_ALL], llms: [200, "# 暖光\n> 說明\n- [價目](https://warm.example.com/p)\n"], home: [500, "x"] },
  沒有robots: { robots: [404, ""], llms: [200, "<html>首頁</html>"], home: [200, "<html><body><h1>咖啡</h1><h1>二</h1></body></html>"] },
  robots異常: { robots: [503, "x"], llms: [503, "x"], home: [403, "x"] },
  只擋部分: { robots: [200, "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n"], llms: [404, ""], home: [404, ""] },
};
for (const [name, s] of Object.entries(SCENARIOS)) {
  test(`fx1-3 真的檢查程式跑出來的文字帶進報告信也沒有禁字：${name}`, async () => {
    const report = await runGeoBasicCheck(new URL("https://warm.example.com/"), async (u) => {
      const p = new URL(String(u)).pathname;
      const [status, text] = p === "/robots.txt" ? s.robots : p === "/llms.txt" ? s.llms : s.home;
      return new Response(text, { status, headers: { "Content-Type": /txt$/.test(p) && !text.startsWith("<") ? "text/plain" : "text/html" } });
    });
    assert.match(JSON.stringify(report), BANNED, "這組資料本身要帶有禁字，測試才有意義");
    const { report: mail } = await send({ report });
    assertClean(mail, name);
  });
}

test("fx1-4 換字後語句仍通順、網址與英數字不受影響", async () => {
  const { report } = await send({
    report: {
      ...EVIDENCE_REPORT,
      recommendations: [
        "robots.txt 已阻擋全部 6 個主流 AI 搜尋爬蟲，AI 將難以檢索官網內容。",
        "提升 AI 直接抽取機率；讓 AI 抓不到主題。",
        "看 https://warm.example.com/AI/menu 與 OpenAI、MAIL、AIGC",
        "限時優惠與折扣要寫清楚，人工智慧也一樣",
      ],
    },
  });
  for (const keep of [
    "已阻擋全部 6 個主流搜尋爬蟲，問答引擎將難以檢索官網內容。",
    "提升問答引擎直接抽取機率；讓問答引擎抓不到主題。",
    "https://warm.example.com/AI/menu 與 OpenAI、MAIL、AIGC",
  ]) {
    assert.ok(report.text.includes(keep), `${keep}\n${report.text}`);
    assert.ok(report.html.includes(keep), keep);
  }
  assert.ok(!/優惠|折扣|限時|人工智慧/.test(report.text + report.html));
});

test("fx1-5 店名與網址是客人自己的資料，原樣保留（不替客人改名）", async () => {
  const { report } = await send({ shop_name: "AI 咖啡", report: { ...EVIDENCE_REPORT, target_url: "https://warm.example.com/AI/" } });
  assert.equal(report.subject, "你申請的〈AI 咖啡〉免費看網站分數報告");
  assert.ok(report.text.includes("檢查網址：https://warm.example.com/AI/"));
  const url = new URL(/href="([^"]*\?report=[^"]*)"/.exec(report.html)[1].replace(/&amp;/g, "&"));
  assert.equal(url.searchParams.get("report"), "https://warm.example.com/AI/");
});

test("fx1-6 重新整理後仍記得「信已寄出」與提醒文字；信沒寄成功就不提醒", () => {
  const app = readFileSync(path.join(ROOT, "app.js"), "utf8");
  const grab = (n) => new RegExp(`  function ${n}\\([\\s\\S]*?\\n  \\}\\n`).exec(app)?.[0] || "";
  const store = new Map();
  const ctx = { window: { sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) } }, JSON, Date, Boolean, String };
  vm.createContext(ctx);
  vm.runInContext(`const LEAD_UNLOCK_STORAGE_KEY="k";${grab("readSessionUnlock")}${grab("readSessionMail")}${grab("saveSessionUnlock")}`, ctx);
  const run = (code) => JSON.parse(vm.runInContext(`JSON.stringify(${code})`, ctx));
  assert.equal(vm.runInContext("typeof readSessionMail", ctx), "function", "app.js 要有 readSessionMail");
  assert.deepEqual(run("readSessionMail()"), { sent: false, hint: "" });
  vm.runInContext('saveSessionUnlock("a@example.org", true, "提醒甲")', ctx);
  assert.equal(run("readSessionUnlock()"), true);
  assert.deepEqual(run("readSessionMail()"), { sent: true, hint: "提醒甲" });
  vm.runInContext('saveSessionUnlock("a@example.org", false, "")', ctx);
  assert.deepEqual(run("readSessionMail()"), { sent: false, hint: "" });
  store.set("k", "壞資料");
  assert.deepEqual(run("readSessionMail()"), { sent: false, hint: "" });
  store.set("k", JSON.stringify({ unlocked: true, email: "a@example.org" })); // 舊版存的
  assert.deepEqual(run("readSessionMail()"), { sent: false, hint: "" });
  assert.match(app, /lastLeadMailSent: savedMail\.sent/);
  assert.match(app, /lastLeadMailHint: savedMail\.hint/);
  assert.match(app, /mailHint\.textContent = state\.lastLeadMailHint/);
  assert.match(app, /saveSessionUnlock\(email, state\.lastLeadMailSent, state\.lastLeadMailHint\)/);
});

test("fx1-7 隱私頁中英文都寫到選填店名", () => {
  const page = readFileSync(path.join(ROOT, "privacy/index.html"), "utf8");
  assert.match(page, /免費看網站分數與自願留存信箱<\/strong>：[^<]*選填[^<]*店名/);
  assert.match(page, /Website Check Reports<\/strong>:[^<]*optional store name/);
});

test("fx1-8 後續信不再叫人「直接回覆此信」退訂（寄件網域沒有收信），LINE 退訂仍在", async () => {
  const r = await send({ report: EVIDENCE_REPORT });
  for (const m of [r.day3, r.day7]) {
    for (const body of [m.html, m.text]) {
      assert.ok(!/回覆此信/.test(body));
      assert.ok(body.includes("取消訂閱") && body.includes("@954pwtpz"));
    }
  }
});

test("fx1-9 網站標題的品牌名或服務名帶「AI」時，發文題目不把客人的名字改成怪名字；乾淨的名字原樣保留", async () => {
  const rx = (brand_label, core_service) => ({
    brand_label,
    core_service,
    intro: "說明",
    posts: [{ day: "週一", element_tag: "water", title: `第一次來${brand_label}，「${core_service}」怎麼選？`, writing_tips: [`${brand_label}的日常`] }],
  });
  const mail = async (rxData, shop_name) =>
    (await send({ shop_name, report: { ...EVIDENCE_REPORT, weekly_wuxing_prescription: rxData } })).report;
  const a = await mail(rx("暖光 AI 咖啡", "AI 客服導入"), "暖光手作咖啡");
  assertClean(a, "品牌名帶 AI");
  assert.ok(a.text.includes("第一次來暖光手作咖啡，「我們的服務」怎麼選？"), a.text);
  assert.ok(a.text.includes("・暖光手作咖啡的日常"));
  assert.ok(!a.text.includes("暖光問答引擎咖啡"));
  const b = await mail(rx("暖光 AI 咖啡", "手沖課"), undefined);
  assert.ok(b.text.includes("第一次來本店，「手沖課」怎麼選？"), b.text);
  const d = await mail(rx("暖光", "手沖課"), undefined);
  assert.ok(d.text.includes("第一次來暖光，「手沖課」怎麼選？"));
});

test("fx1-10 拿掉「AI」後不留下中文字中間的空格", async () => {
  const { report } = await send({ report: { ...EVIDENCE_REPORT, recommendations: ["確保搜尋與 AI 問答爬蟲可正常取得；跨平台 AI 實測；站外 AI 引擎"] } });
  assert.ok(report.text.includes("確保搜尋與問答爬蟲可正常取得；跨平台實測；站外引擎"), report.text);
});

test("fx1-11 品牌名剛好就是「AI」時，只影響發文題目，不會把檢查說明裡的字換成店名", async () => {
  const { report } = await send({
    report: {
      ...EVIDENCE_REPORT,
      recommendations: ["讓 AI 抓得到，OpenAI 也可以"],
      weekly_wuxing_prescription: { brand_label: "AI", core_service: "課程", posts: [{ day: "週一", element_tag: "water", title: "第一次來AI怎麼選？", writing_tips: [] }] },
    },
  });
  assertClean(report, "品牌名 AI");
  assert.ok(report.text.includes("讓問答引擎抓得到，OpenAI 也可以"), report.text);
  assert.ok(report.text.includes("主要搜尋爬蟲都放行"));
});
