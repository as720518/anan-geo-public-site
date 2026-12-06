// comp-fix-geo：GEO 慈悲原則 P1 列修正回歸測試（2026-12-05）
// 依據：結果-20261205-comp-audit-geo.md 第 3、4 列；總經理裁定-慈悲盤點修改.md 第 6、8 條
// 第 3 列：自我檢查小測驗低分標籤「地基待補強｜AI 目前幾乎看不見你」→ 陪伴語氣＋下一步
// 第 4 列：服務條款退款段沒有寫哪些情況不退 → 先寫「退款規則整理中，有疑問請先問阿男本人」並保留現狀
// 對外文字禁用：AI、人工智慧、優惠、折扣、限時
// 跑法：cd /Users/anan/AI-Apps/anan-geo-public-site && node --test test/comp-fix-geo.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(resolve(GEO_ROOT, p), "utf8");

const BANNED_WORDS = ["AI", "人工智慧", "優惠", "折扣", "限時"];
const OLD_LABEL = "AI 目前幾乎看不見你";
const NEW_LABEL = "地基待補強｜先挑 3 個小地方補，一步一步來";
const REFUND_NOTE = "退款規則整理中，有疑問請先問阿男本人";

const bannedHits = (text) => BANNED_WORDS.filter((w) => text.includes(w));

test("第 3 列：src/app.js 的低分標籤不再出現「AI 目前幾乎看不見你」", () => {
  const js = read("app.js");
  assert.equal(js.includes(OLD_LABEL), false, `app.js 仍出現「${OLD_LABEL}」`);
  assert.ok(js.includes(NEW_LABEL), `app.js 沒有改成新標籤「${NEW_LABEL}」`);
});

test("第 3 列：all/index.html 的預設標籤同步改掉，且與 app.js 算出來的字一致", () => {
  const html = read("all/index.html");
  assert.equal(html.includes(OLD_LABEL), false, `all/index.html 仍出現「${OLD_LABEL}」`);

  const badge = html.match(/id="quiz-tier-badge"[^>]*>([^<]+)</);
  assert.ok(badge, "all/index.html 找不到 quiz-tier-badge");
  const jsTier = read("app.js").match(/let tier = "([^"]+)";/);
  assert.ok(jsTier, "app.js 找不到 let tier 預設值");
  assert.equal(jsTier[1], badge[1].trim(), "app.js 算出的預設標籤與 HTML 上寫的不一致");
});

test("第 3 列：新標籤是陪伴語氣，不含禁用字與斷語", () => {
  assert.deepEqual(bannedHits(NEW_LABEL), [], `新標籤含禁用字：${bannedHits(NEW_LABEL).join("、")}`);
  assert.equal(NEW_LABEL.includes("看不見你"), false, "新標籤仍下「看不見你」的斷語");
  for (const p of ["app.js", "all/index.html"]) {
    assert.deepEqual(bannedHits(read(p).includes(NEW_LABEL) ? NEW_LABEL : ""), []);
  }
});

test("第 4 列：服務條款第 4 段（付款與退款）寫明「退款規則整理中，有疑問請先問阿男本人」", () => {
  const terms = read("terms/index.html");
  const start = terms.indexOf('id="payment"');
  const end = terms.indexOf('id="termination"');
  assert.ok(start > 0 && end > start, "terms/index.html 找不到付款與退款段落範圍");
  const section = terms.slice(start, end);

  assert.ok(section.includes(REFUND_NOTE), `退款段沒有寫「${REFUND_NOTE}」`);
  assert.deepEqual(bannedHits(REFUND_NOTE), [], "退款新句子含禁用字");

  // 保留現狀：原本「依您買的方案與已完成的部分逐筆說明處理方式」不准被拿掉
  assert.ok(
    section.includes("依您買的方案與已完成的部分逐筆說明處理方式"),
    "原本的退款處理說明被刪掉了（裁定要求保留現狀，不自己編規則）",
  );
  // 也不准自己編「全額退／按比例退」這類還沒定的規則
  assert.equal(/全額退|按比例退|照比例退|不予退|不可退/.test(section), false, "退款段自己編了未經阿男決定的規則");
});

test("第 4 列：退款段仍找得到人（官方 LINE 連結還在）", () => {
  const terms = read("terms/index.html");
  const section = terms.slice(terms.indexOf('id="payment"'), terms.indexOf('id="termination"'));
  assert.ok(section.includes("line.me/R/ti/p/@954pwtpz"), "退款段沒有官方 LINE 連結");
});
