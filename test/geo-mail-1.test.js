// geo-mail-1：免費看網站分數報告信不要被 Gmail 分到「促銷內容」（交易信長相）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onRequest } from "../functions/api/lead.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.UTC(2026, 10, 29, 1, 0, 0);
const SHOP = "暖光手作咖啡";
const HINT = "沒收到的話，請看一下『促銷內容』或『垃圾郵件』，並把 report@cccnan.art 加入聯絡人。";

const REPORT = {
  target_url: "https://warm.example.com/",
  score: 62,
  grade_light: "yellow",
  checks: {
    robots: { score: 30, max_score: 35, light: "green", summary: "AI 爬蟲放行檢查重點甲" },
    llms: { score: 8, max_score: 30, light: "red", summary: "導覽索引檢查重點乙" },
    homepage: { score: 24, max_score: 35, light: "yellow", summary: "首頁標籤檢查重點丙" },
  },
  recommendations: ["修復建議一：補上 llms.txt", "修復建議二：補上價目表"],
  conversion_diagnosis: {
    summary: "成交力摘要丁",
    indicators: [
      { key: "mobile_readability", name: "手機好讀度", light: "yellow", summary: "段落太長戊", recommendation: "每段三行己" },
    ],
  },
  weekly_wuxing_prescription: {
    headline: "贈送：暖光 專屬下週 5 篇五行發文處方箋",
    intro: "處方說明庚",
    posts: [{ day: "週一", element_tag: "water", title: "發文題目辛", writing_tips: ["寫法壬"] }],
  },
};
const RIVAL = {
  target_url: "https://rival.example.net/",
  score: 80,
  grade_light: "green",
  checks: {
    robots: { score: 35, max_score: 35, light: "green", summary: "對手爬蟲重點" },
    llms: { score: 20, max_score: 30, light: "yellow", summary: "對手索引重點" },
    homepage: { score: 25, max_score: 35, light: "yellow", summary: "對手首頁重點" },
  },
};

async function send({ body = {}, env = {}, mailOk = true } = {}) {
  const mails = [];
  const resp = await onRequest({
    request: new Request("https://anangeo.com/api/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "guest@example.org",
        consent: true,
        shop_name: SHOP,
        target_url: REPORT.target_url,
        score: REPORT.score,
        report: REPORT,
        ...body,
      }),
    }),
    env: { RESEND_API_KEY: "test-key", ADMIN_NOTIFY_EMAIL: "admin@example.org", ...env },
    now: NOW,
    fetch: async (url, init) => {
      assert.equal(String(url), "https://api.resend.com/emails", "測試不可打到別的網址");
      mails.push(JSON.parse(init.body));
      return new Response("{}", { status: mailOk ? 200 : 500 });
    },
  });
  const pick = (f) => mails.find(f);
  return {
    status: resp.status,
    data: await resp.json(),
    mails,
    report: pick((m) => m.to[0] === "guest@example.org" && !m.scheduled_at),
    day3: pick((m) => m.scheduled_at === new Date(NOW + 72 * 3600e3).toISOString()),
    day7: pick((m) => m.scheduled_at === new Date(NOW + 168 * 3600e3).toISOString()),
    admin: pick((m) => m.to[0] === "admin@example.org"),
  };
}
const PK = { competitor_url: RIVAL.target_url, competitor_score: 80, competitor_report: RIVAL };
// 「免費看網站分數」是服務名稱（總經理 2026-12-27 定），其他地方仍不准出現「免費」
const withoutName = (s) => s.replaceAll("免費看網站分數", "");
const countLinks = (html) => (html.match(/<a\b/gi) || []).length;

test("gm1-1 寄件人：四種信都是「阿男｜免費看網站分數」<report@cccnan.art>，沒有 noreply、沒有 reply-to", async () => {
  const r = await send();
  assert.equal(r.mails.length, 4);
  for (const m of r.mails) {
    assert.equal(m.from, "阿男｜免費看網站分數 <report@cccnan.art>");
    assert.ok(!/no-?reply/i.test(m.from));
    assert.ok(!("reply_to" in m) && !("replyTo" in m) && !("headers" in m));
  }
});

test("gm1-2 寄件人仍可被 RESEND_FROM 覆蓋，信尾的聯絡人提醒跟著換成真正的寄件地址", async () => {
  const r = await send({ env: { RESEND_FROM: "阿男 <hello@cccnan.art>" } });
  for (const m of r.mails) assert.equal(m.from, "阿男 <hello@cccnan.art>");
  assert.ok(r.report.text.includes("把 hello@cccnan.art 加入聯絡人"));
  assert.ok(r.report.html.includes("把 hello@cccnan.art 加入聯絡人"));
});

test("gm1-3 主旨：報告信「你申請的〈店名〉免費看網站分數報告」；四種信都沒有【】、工坊、折抵等行銷字", async () => {
  for (const body of [{}, PK]) {
    const r = await send({ body });
    assert.equal(r.report.subject, `你申請的〈${SHOP}〉免費看網站分數報告`);
    for (const m of r.mails) {
      assert.ok(!/[【】]/.test(m.subject), m.subject);
      assert.ok(!/工坊|優惠|折扣|折抵|限時|免費|專屬|NT\$|100%/.test(withoutName(m.subject)), m.subject);
    }
    assert.ok(r.day3.subject.includes(`〈${SHOP}〉`), r.day3.subject);
    assert.ok(r.day7.subject.includes(`〈${SHOP}〉`), r.day7.subject);
  }
});

test("gm1-4 沒填店名時用網址代替；店名塞網址、電話、換行、行銷字一律不會進主旨", async () => {
  for (const shop_name of [undefined, "", "   ", 123, "點我 https://evil.test", "領獎 evil.test/a", "ｅｖｉｌ．ｔｅｓｔ", "打 0912345678", "限時優惠大放送"]) {
    const r = await send({ body: { shop_name } });
    assert.equal(r.report.subject, "你申請的〈warm.example.com〉免費看網站分數報告", String(shop_name));
  }
  const bad = await send({ body: { shop_name: "【暖光】\r\nBcc: x‮<b>店〉" } });
  assert.ok(!/[\r\n‮【】<>]/.test(bad.report.subject), bad.report.subject);
  assert.equal((bad.report.subject.match(/[〈〉]/g) || []).length, 2);
  const long = await send({ body: { shop_name: "咖".repeat(200) } });
  assert.ok([...long.report.subject].length < 60);
});

test("gm1-5 報告信 html：開頭交代是客人申請的；連結 ≤3、主要連結 1 個；沒有圖、按鈕、大色塊、行銷字", async () => {
  for (const body of [{}, PK]) {
    const { report } = await send({ body });
    const html = report.html;
    const bodyText = html.replace(/<head[\s\S]*?<\/head>/i, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(bodyText.startsWith("你好，這是你剛剛在 anangeo.com 申請的免費看網站分數報告"), bodyText.slice(0, 60));
    assert.ok(countLinks(html) >= 1 && countLinks(html) <= 3, `連結數 ${countLinks(html)}`);
    assert.equal((html.match(/看完整報告<\/a>/g) || []).length, 1);
    assert.ok(!/<img\b|<button\b/i.test(html));
    assert.ok(!/background|border-radius|display:\s*inline-block/i.test(html), "不可有色塊或按鈕樣式");
    assert.ok(!/優惠|折扣|折抵|限時|免費|贈送|[【】]/.test(withoutName(html + report.text)));
  }
});

test("gm1-6 報告信 html 與純文字版內容都完整（分數、三項檢查、建議、成交力、發文題目、對手比較）", async () => {
  const { report } = await send({ body: PK });
  assert.ok(typeof report.text === "string" && report.text.startsWith("你好，這是你剛剛在 anangeo.com 申請的免費看網站分數報告"));
  for (const part of [
    SHOP, "2026-11-29 09:00（台灣時間）", "62 / 100", "80 / 100", "warm.example.com", "rival.example.net", "落後對手 18 分",
    "30 / 35", "檢查重點甲", "檢查重點乙", "檢查重點丙", "對手爬蟲重點", "對手索引重點", "對手首頁重點",
    "修復建議一", "修復建議二", "手機好讀度", "段落太長戊", "每段三行己", "發文題目辛", "寫法壬", "處方說明庚",
    "@954pwtpz", "取消訂閱",
  ]) {
    assert.ok(report.html.includes(part), `html 少了：${part}`);
    assert.ok(report.text.includes(part), `text 少了：${part}`);
  }
  assert.ok(report.text.includes("https://anangeo.com/?report="), "text 也要有完整報告連結");
});

test("gm1-7 內文會跳脫店名與報告文字，不能塞 HTML", async () => {
  const { report } = await send({
    body: { shop_name: "A&B 咖啡", report: { ...REPORT, recommendations: ["<a href=x>點我</a>"] } },
  });
  assert.ok(report.html.includes("A&amp;B 咖啡"));
  assert.ok(!report.html.includes("<a href=x>"));
  assert.ok(countLinks(report.html) <= 3);
});

test("gm1-8 提醒「促銷內容」：信尾（html＋text）與成功回應、成功頁都有；信沒寄成功時不提醒", async () => {
  const ok = await send();
  assert.ok(ok.report.text.trimEnd().endsWith(HINT));
  assert.ok(ok.report.html.includes(HINT));
  assert.equal(ok.data.mail_sent, true);
  assert.equal(ok.data.mail_hint, HINT);
  const fail = await send({ mailOk: false });
  assert.equal(fail.data.mail_sent, false);
  assert.ok(!fail.data.mail_hint);

  // geo-home-live-1（12-02 首頁瘦身）：健檢表單與成功橫幅隨舊首頁搬到 /all/。
  const page = readFileSync(path.join(ROOT, "all/index.html"), "utf8");
  const banner = /<div class="live-unlocked-banner"[\s\S]*?<\/div>/.exec(page)?.[0] || "";
  assert.ok(banner.includes(HINT), "成功頁橫幅要有提醒");
  assert.match(banner, /id="live-unlocked-mail-hint" hidden/);
  const app = readFileSync(path.join(ROOT, "app.js"), "utf8");
  assert.match(app, /lastLeadMailSent = data\.mail_sent === true/);
  assert.match(app, /mailHint\.hidden = !state\.lastLeadMailSent/);
});

test("gm1-9 申請表有選填店名欄，前端會送出 shop_name；報告連結會帶好網址", async () => {
  // geo-home-live-1（12-02 首頁瘦身）：健檢表單與成功橫幅隨舊首頁搬到 /all/。
  const page = readFileSync(path.join(ROOT, "all/index.html"), "utf8");
  const form = /<form class="live-lead-form" id="live-lead-form"[\s\S]*?<\/form>/.exec(page)[0];
  const input = /<input[^>]*id="live-lead-shop"[^>]*>/.exec(form)?.[0] || "";
  assert.ok(input, "表單要有店名欄");
  assert.ok(!/\brequired\b/.test(input), "店名是選填");
  const app = readFileSync(path.join(ROOT, "app.js"), "utf8");
  assert.match(app, /shop_name: shopName/);
  assert.match(app, /sp\.get\("report"\)/);
  const { report } = await send({ body: PK });
  const url = new URL(/href="([^"]*\?report=[^"]*)"/.exec(report.html)[1].replace(/&amp;/g, "&"));
  assert.equal(url.origin, "https://anangeo.com");
  assert.equal(url.searchParams.get("report"), REPORT.target_url);
  assert.equal(url.searchParams.get("vs"), RIVAL.target_url);
  assert.equal(url.hash, "#live-check");
});

test("gm1-10 後續信的業務內容沒被改（只改主旨與寄件人）", async () => {
  const r = await send({ body: PK });
  assert.ok(r.day3.html.includes("1,298 筆跨引擎無痕實測"));
  assert.ok(r.day7.html.includes("NT$3,800") && r.day7.html.includes("100% 全額折抵"));
  assert.ok(r.admin.text.includes("guest@example.org"));
});
