// refund-rules-1（2026-12-08）：GEO 服務條款 #payment 段正式退款規則回歸測試。
// 依據：退款規則提案-v1.md（阿男 2026-12-05 定案）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const GEO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const TERMS_PATH = resolve(GEO_ROOT, 'terms/index.html');
const BANNED_RE = /人工智慧|優惠|折扣|限時|(?<![A-Za-z])AI(?![A-Za-z])/i;

function readTerms() {
  return readFileSync(TERMS_PATH, 'utf8');
}

function getSection(html, id, nextId) {
  const start = html.indexOf(`id="${id}"`);
  assert.ok(start > 0, `找不到 id="${id}"`);
  const end = nextId ? html.indexOf(`id="${nextId}"`, start) : html.length;
  assert.ok(end > start, `找不到段落結束 id="${nextId}"`);
  return html.slice(start, end);
}

test('驗收② GEO：#payment 段含完整正式退款規則（白話＋表格＋條列），移除舊模糊句與過渡句', () => {
  const html = readTerms();
  const payment = getSection(html, 'payment', 'termination');

  // 舊模糊句與暫時句不得再出現於整份條款頁
  assert.equal(html.includes('逐筆說明處理方式'), false, '條款頁仍殘留「逐筆說明處理方式」');
  assert.equal(html.includes('退款規則整理中'), false, '條款頁仍殘留「退款規則整理中」');
  assert.equal(html.includes('逐筆說明'), false, '條款頁仍殘留「逐筆說明」');

  // 共同原則與必備文字
  for (const phrase of [
    '不問理由',
    '有問題先問小幫手',
    '請阿男本人回我',
    '小幫手也會直接幫你轉',
    '15 天內原路退回',
    '不收手續費',
    '已交付的東西歸客人',
  ]) {
    assert.ok(payment.includes(phrase), `#payment 缺少共同原則「${phrase}」`);
  }

  // GEO 健檢 3,800 與代操 3 個月、月費年費正式規則
  for (const phrase of [
    'NT$3,800',
    '開工前全退',
    '交報告後不退',
    '14 天內可免費問到懂＋重測一次',
    '首次收 3 個月',
    '隨時可停',
    '還沒開始的月份全退',
    '正在做的那個月照天數比例退',
    '已完成的文章、設定歸客人',
    '不保證排名，所以不因排名退款，但做不到承諾的工作項目就退該項',
    '不會自動扣款，不想續就不用再付',
    '當期按天數比例退',
    '年繳按剩餘月份退',
  ]) {
    assert.ok(payment.includes(phrase), `#payment 缺少方案規則「${phrase}」`);
  }
  assert.equal(payment.includes('下期不扣'), false, '#payment 仍暗示下期會自動扣款');

  // 有清楚的表格與找真人按鈕（不藏在小幫手後面）
  assert.match(payment, /<table\b/i, '#payment 應有清楚對照表格');
  assert.match(payment, /data-help-open/, '#payment 應有小幫手按鈕');
  assert.ok(payment.includes('line.me/R/ti/p/@954pwtpz'), '#payment 應有直接找阿男本人的 LINE 連結');

  // 0 禁字
  assert.equal(BANNED_RE.test(payment), false, `#payment 命中禁字：${payment.match(BANNED_RE)?.[0]}`);
});

test('GEO 預算選項：一次改造顯示定價 NT$18,000，保留原選項值', () => {
  const html = readFileSync(resolve(GEO_ROOT, 'all/index.html'), 'utf8');
  const option = html.match(/<button\b[^>]*data-step="budget"[^>]*data-value="15k_25k"[^>]*>([^<]*)<\/button>/);
  assert.equal(option?.[1], 'NT$18,000 一次改造');
});

test('驗收② GEO 英文摘要與結構邊界：同步移除舊模糊英文句、JSON-LD 合法、0 禁字', () => {
  const html = readTerms();
  const english = getSection(html, 'english', null);
  assert.equal(
    english.includes('explain how your case is handled based on your plan'),
    false,
    '英文摘要仍殘留舊「逐筆說明」英文句'
  );
  assert.equal(english.includes('no next-cycle charge'), false, '英文摘要仍暗示下期會自動扣款');
  assert.ok(english.includes('15 days'), '英文摘要應含 15 days');
  assert.ok(english.includes('no fee') || english.includes('zero fee'), '英文摘要應含免手續費');
  assert.equal(BANNED_RE.test(english.split('</footer>')[0].split('<footer')[0]), false, '英文摘要含禁字');

  // JSON-LD 可正確解析
  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, '缺少 JSON-LD');
  const parsed = JSON.parse(ldMatch[1]);
  assert.ok(Array.isArray(parsed['@graph']) && parsed['@graph'].length >= 4, 'JSON-LD @graph 結構損壞');

  // 邊界：空值／undefined 字串不得外露，table 標籤成對
  const payment = getSection(html, 'payment', 'termination');
  assert.equal(/\bundefined\b|\bnull\b/.test(payment), false, '#payment 外露 undefined/null');
  const openTables = (payment.match(/<table\b/gi) || []).length;
  const closeTables = (payment.match(/<\/table>/gi) || []).length;
  assert.equal(openTables, closeTables, '#payment <table> 標籤不成對');
});
