// geo-desk-4（gd-04）：一頁 HTML（五格、手機優先）。
// 驗收：可讀／無外部 CDN／截圖存證（截圖另存 staging 證據夾）。
// 跑法：node --test --test-timeout=120000 test/geo-desk-4.test.js
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { validateDesk } from "../functions/lib/desk-contract.js";
import { renderDeskPage } from "../functions/lib/desk-page.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const clone = (v) => JSON.parse(JSON.stringify(v));

const EXAMPLE_PATH = "desk/_example/desk.json";
const EXAMPLE_PAGE = "desk/_example/index.html";
const RENDERER_PATH = "functions/lib/desk-page.js";
const CLI_PATH = "scripts/desk-render.mjs";

function sectionOf(html, key) {
  const start = html.indexOf(`data-cell="${key}"`);
  assert.ok(start >= 0, `找不到 ${key} 這一格`);
  const end = html.indexOf("</section>", start);
  assert.ok(end > start, `${key} 這一格沒有收尾`);
  return html.slice(start, end);
}

test("H1 五格可讀：標籤照順序、店名與本期、每格主要內容都在", () => {
  const desk = readJson(EXAMPLE_PATH);
  const html = renderDeskPage(desk);

  const labels = ["研究了什麼", "寫了什麼", "回答變化", "詢問來源", "下一步"];
  const positions = labels.map((label) => html.indexOf(label));
  for (let i = 0; i < positions.length; i += 1) {
    assert.ok(positions[i] >= 0, `頁面缺「${labels[i]}」`);
    if (i > 0) assert.ok(positions[i] > positions[i - 1], `「${labels[i]}」順序不對`);
  }

  assert.match(html, /<html lang="zh-Hant">/);
  assert.ok(html.includes("夏朵 SPA 美容美體"), "缺店名");
  assert.ok(html.includes("高雄市楠梓區"), "缺區域");
  assert.ok(html.includes("2026-11-27～2026-12-03"), "缺本期區間");
  assert.ok(html.includes("範例資料，不是店家實績"), "範例要標明不是實績");

  const researched = sectionOf(html, "researched");
  assert.ok(researched.includes("20 題"), "研究了什麼要有題數");
  for (const platform of ["ChatGPT", "Gemini", "Perplexity"]) {
    assert.ok(researched.includes(platform), `缺平台 ${platform}`);
  }
  assert.ok(researched.includes("價格方案"), "缺需求分類");
  assert.ok(researched.includes("35%"), "缺占比");

  const published = sectionOf(html, "published");
  assert.ok(published.includes("服務與價格說明頁"), "缺已發布標題");
  assert.ok(
    published.includes('href="https://example.com/showdou-spa/price"'),
    "缺已發布連結",
  );

  const answers = sectionOf(html, "answers");
  assert.ok(answers.includes("11／20"), "缺 L1 本週／分母");
  assert.ok(answers.includes("7／20"), "缺 L2 本週／分母");
  assert.ok(answers.includes("同週×平台×題去重"), "缺去重規則");

  const inquiries = sectionOf(html, "inquiries");
  assert.ok(inquiries.includes("N/A"), "未接通要顯示 N/A");

  const next = sectionOf(html, "next");
  assert.ok(next.includes("第一次去要準備什麼"), "缺下一步內容");
  assert.ok(next.includes("2026-12-10"), "缺下一步期限");
  assert.ok(next.includes("店長"), "缺下一步負責人");
});

test("H2 五格紅綠：範例全綠；缺欄那一格標紅且不補 0", () => {
  const full = readJson(EXAMPLE_PATH);
  const green = renderDeskPage(full, { validation: validateDesk(full) });
  assert.equal((green.match(/data-status="green"/g) || []).length, 5, "範例五格都應為綠");

  const broken = clone(full);
  broken.cells.researched = {};
  const html = renderDeskPage(broken, { validation: validateDesk(broken) });
  assert.equal((html.match(/data-status="green"/g) || []).length, 4, "其餘四格仍應為綠");
  const red = sectionOf(html, "researched");
  assert.ok(red.includes('data-status="red"'), "缺欄的格要標紅");
  assert.ok(red.includes("待補"), "缺欄要寫待補");
  assert.ok(!red.includes("0 題"), "缺題數不可補 0");
  assert.ok(!red.includes("35%"), "缺占比不可沿用別格數字");
});

test("H3 所有文字都轉義，標題夾標籤也不會變成程式", () => {
  const desk = clone(readJson(EXAMPLE_PATH));
  desk.cells.published.items[0].title = '<script>alert("x")</script>';
  desk.cells.next.actions[0].action = '補 "問答" & 流程';
  const html = renderDeskPage(desk);

  assert.ok(!html.includes("<script>alert"), "標題不可原樣輸出標籤");
  assert.ok(html.includes("&lt;script&gt;alert"), "標題要轉義");
  assert.ok(html.includes("&quot;問答&quot; &amp; 流程"), "引號與 & 要轉義");
});

test("H4 無外部 CDN：沒有外部樣式、腳本、字型、圖片", () => {
  const html = renderDeskPage(readJson(EXAMPLE_PATH));

  assert.ok(!/<script\b/i.test(html), "不可有 script 標籤");
  assert.ok(!/<link\b/i.test(html), "不可有 link 標籤");
  assert.ok(!/@import/i.test(html), "不可用 @import");
  assert.ok(!/<img\b/i.test(html), "不可有圖片");
  assert.ok(!/<iframe\b/i.test(html), "不可有 iframe");
  assert.ok(!/\bsrc(srcset)?\s*=/i.test(html), "不可有 src");
  assert.ok(!/url\(\s*['"]?https?:/i.test(html), "CSS 不可載外部資源");
  assert.ok(!/fonts\.googleapis|cdn\.|unpkg|jsdelivr/i.test(html), "不可指向外部 CDN");

  // 唯一的 http(s) 是「寫了什麼」的站外文章連結，是可點的錨點，不是載入資源。
  const anchors = html.match(/<a\b[^>]*href="https?:\/\/[^"]+"/g) || [];
  assert.equal(anchors.length, readJson(EXAMPLE_PATH).cells.published.items.length);
});

test("H5 手機優先：viewport、單欄起手、桌機才加寬、可列印", () => {
  const html = renderDeskPage(readJson(EXAMPLE_PATH));

  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(html, /@media \(min-width: 640px\)/);
  assert.match(html, /@media print/);
  assert.ok(!/@media \(max-width/.test(html), "手機優先應以 min-width 疊加，不用 max-width");
  assert.ok(
    !/(?<![\w-])width:\s*(?:7[2-9]\d|[89]\d\d|1\d{3})px/.test(html),
    "不可固定超過手機的寬度（max-width 不受限）",
  );
  assert.ok(html.includes("box-sizing: border-box"), "區塊要用 border-box 才不會溢出");
});

test("H6 CLI 可把 desk.json 產成一頁 HTML，與函式輸出相同", () => {
  const desk = readJson(EXAMPLE_PATH);
  const expected = renderDeskPage(desk);
  const dir = mkdtempSync(join(tmpdir(), "desk-page-"));
  const out = join(dir, "index.html");
  try {
    const write = spawnSync(
      process.execPath,
      [resolve(ROOT, CLI_PATH), resolve(ROOT, EXAMPLE_PATH), out],
      { encoding: "utf8" },
    );
    assert.equal(write.status, 0, write.stderr);
    assert.equal(readFileSync(out, "utf8"), expected, "寫出的頁面要與函式輸出一致");

    const stdout = spawnSync(
      process.execPath,
      [resolve(ROOT, CLI_PATH), resolve(ROOT, EXAMPLE_PATH)],
      { encoding: "utf8" },
    );
    assert.equal(stdout.status, 0, stdout.stderr);
    assert.equal(stdout.stdout, expected, "沒給輸出路徑時要印到標準輸出");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("H7 範例頁與 desk.json 同步，不能放舊畫面", () => {
  const expected = renderDeskPage(readJson(EXAMPLE_PATH));
  assert.equal(readText(EXAMPLE_PAGE), expected, "請重跑 scripts/desk-render.mjs 更新範例頁");
});

test("H8 對外檔案零禁字（AI／人工智慧／優惠／折扣／限時）", () => {
  const words = ["AI", "人工智慧", "優惠", "折扣", "限時"];
  const files = [
    RENDERER_PATH,
    CLI_PATH,
    EXAMPLE_PAGE,
    "desk/README.md",
    "desk/desk.schema.json",
    "desk/_example/desk.json",
  ];
  for (const p of files) {
    const text = readText(p);
    for (const word of words) {
      assert.ok(!text.includes(word), `${p} 命中禁字「${word}」`);
    }
  }
});
