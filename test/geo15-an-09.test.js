/**
 * geo15-an-09：anangeo.com 首頁與方案頁清「我們／它」，主詞改成阿男 GEO／ChatGPT
 * 跑法：node --test --test-timeout=120000 test/geo15-an-09.test.js
 *
 * 驗收（原單）：
 * - 首頁與方案頁的目標段落 0 處「我們／它」
 * - 語意不變（關鍵承諾、價格、免責句都還在）
 *
 * 守門：
 * - 對外主詞用「阿男／阿男 GEO」；不新增「優惠／折扣／限時／人工智慧」
 * - 不改價格、不改「不保證排名」的免責意思
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const HOME = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const ALL = readFileSync(new URL("../all/index.html", import.meta.url), "utf8");

/** 只留訪客看得到的文字：去掉 script／style／註解／標籤，解常見實體。 */
function visibleText(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ");
}

function countWord(text, word) {
  return text.split(word).length - 1;
}

const homeText = visibleText(HOME);
const allText = visibleText(ALL);

test("驗收 1：首頁 H1 不再用「它」指 ChatGPT，直接寫出 ChatGPT", () => {
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(HOME);
  assert.ok(h1, "首頁要有 H1");
  const h1Text = visibleText(h1[1]).trim();
  assert.ok(!h1Text.includes("它"), `首頁 H1 仍用代名詞「它」：${h1Text}`);
  assert.ok(h1Text.includes("ChatGPT"), `首頁 H1 要直接寫出 ChatGPT：${h1Text}`);
  assert.ok(h1Text.includes("主動點名你"), `首頁 H1 要保留「主動點名你」的意思：${h1Text}`);
});

// geo-own-1 裁定：依 visibleText 的空白格式，連標題與全文只扣一次。
const hosting = "網站放哪裡 網址和雲端帳號用你的名字開，我們陪你弄好。你不會弄，也可以先放我們這邊，想拿回去時幫你搬一次，不另收錢。網址和主機的費用你直接付給雲端公司，我們不加價。";

function assertNoExtraWe(text, page) {
  assert.ok(text.includes(hosting), `${page}缺少完整的「網站放哪裡」核定段落`);
  text = text.replace(hosting, "");
  if (page === "首頁") {
    text = text.replace("我們自己的音樂網站，11/18～24 問 ChatGPT，14 題出現 7 題", "");
  }
  assert.equal(countWord(text, "我們"), 0, `${page}仍有「我們」`);
}

test("驗收 2：除首頁指定出處句與兩頁各一次的「網站放哪裡」核定段落，其他位置不得有「我們」", () => {
  assertNoExtraWe(homeText, "首頁");
  assertNoExtraWe(allText, "方案頁 /all/");
});

test("驗收 2 反向：核定段落外多一個「我們」就要失敗", () => {
  for (const [page, text] of [["首頁", homeText], ["方案頁 /all/", allText]]) {
    assert.throws(() => assertNoExtraWe(text + " 我們", page), {
      code: "ERR_ASSERTION", actual: 1, expected: 0,
    });
  }
});

test("驗收 3：除了發文幫手指定句，首頁與方案頁（/all/）可見文字 0 處獨立「它」", () => {
  // 「其他」是普通詞，不算代名詞；先移除再數。
  const stripOther = (s) => s.replace(/其他/g, "");
  // geo-small-shop-1 指定發文幫手原句，只容許這一次。
  const helper = "你講一句話，它寫好，你看過按確認才發；目前發官網和 Threads";
  assert.ok(homeText.includes(helper));
  assert.equal(countWord(stripOther(homeText.replace(helper, "")), "它"), 0, "首頁仍有代名詞「它」");
  assert.equal(countWord(stripOther(allText), "它"), 0, "方案頁 /all/ 仍有代名詞「它」");
});

test("驗收 4：語意與事實不變（H1 主句、方案價、免責句）", () => {
  const h1 = visibleText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(HOME)[1]);
  assert.ok(h1.includes("客人問 ChatGPT 找店"), `H1 要保留「客人問 ChatGPT 找店」：${h1}`);

  for (const price of ["NT$3,800", "NT$4,800", "NT$18,000"]) {
    assert.ok(HOME.includes(price), `首頁方案價 ${price} 不應被改掉`);
  }
  assert.ok(
    HOME.includes("不保證排名第一"),
    "首頁「不保證排名第一」的免責句要保留",
  );
  assert.ok(
    allText.includes("店名、價目與預約方式"),
    "方案頁首屏仍要說明會正確說出店名、價目與預約方式",
  );
});

test("驗收 5：改動段落主詞是阿男 GEO，且沒有新增禁用詞", () => {
  const changed = [
    "客人問 ChatGPT 找店時，讓 ChatGPT 主動點名你。",
    "阿男 GEO 幫你把官網改成",
    "阿男 GEO 絕不做的 4 件事",
    "阿男 GEO 只做訪客與搜尋引擎看到完全一致的透明內容",
    "阿男 GEO 交付的是可逐項核對的實測原答",
  ];
  for (const sentence of changed) {
    assert.ok(homeText.includes(sentence) || allText.includes(sentence), `缺少改後的句子：${sentence}`);
  }

  const h1Text = visibleText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(HOME)[1]);
  for (const banned of ["優惠", "折扣", "限時", "人工智慧"]) {
    for (const sentence of [...changed, h1Text]) {
      assert.ok(!sentence.includes(banned), `改動段落不應出現「${banned}」：${sentence}`);
    }
  }
  assert.ok(!/(阿男 GEO){2}/.test(homeText + allText), "不應出現重複主詞「阿男 GEO 阿男 GEO」");
});
