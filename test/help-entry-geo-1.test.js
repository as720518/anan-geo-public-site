/**
 * help-entry-geo-1：anangeo.com 全站小幫手入口（小單）。
 *
 * 驗收（計畫拆單表第 13 列）：
 *   ① 全頁不遮：21 個公開頁都載入同一支小幫手；浮動鈕／面板尺寸與底部固定列都會避開。
 *   ② 原轉人工流程不變：入口不攔既有「聯絡阿男／官方 LINE」連結，也不自動送出。
 *   ③ 10 題：面板 10 題與共用大腦 GEO KB 的 10 題一致。
 * 研究補充第 18 點：faq／terms／pay 的第一個「有問題」入口是小幫手，同一處有「請阿男本人回我」。
 *
 * 先寫本檔再實作：尚未有 help-entry-geo.js 時應失敗。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import worker from '../worker.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SCRIPT_PATH = resolve(ROOT, 'help-entry-geo.js');
const read = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');

const PUBLIC_PAGES = [
  'index.html',
  'about/index.html',
  'ai-instructions/index.html',
  'all/index.html',
  'data-deletion/index.html',
  'enterprise/index.html',
  'faq/index.html',
  'from-card/index.html',
  'from-video/index.html',
  'pay/index.html',
  'privacy/index.html',
  'terms/index.html',
  'updates/index.html',
  'wallet/index.html',
  'guides/ai-wrong-price-detective/index.html',
  'guides/line-assistant-guide/index.html',
  'guides/llms-txt-and-schema-guide/index.html',
  'guides/multi-platform-citation-matrix/index.html',
  'guides/store-owner-lesson-1/index.html',
  'guides/store-owner-vip/index.html',
  'guides/why-ai-misses-your-site/index.html',
];

const BANNED = /人工智慧|優惠|折扣|限時|(?<![A-Za-z])AI(?![A-Za-z])/i;

function loadModule() {
  assert.ok(existsSync(SCRIPT_PATH), 'help-entry-geo.js 要存在');
  const require = createRequire(import.meta.url);
  return require(SCRIPT_PATH);
}

test('① 全頁不遮：21 個公開頁都載入同一支小幫手，且每頁只有一份', () => {
  for (const page of PUBLIC_PAGES) {
    const html = read(page);
    const count = (html.match(/<script src="\/help-entry-geo\.js" defer><\/script>/g) || []).length;
    assert.equal(count, 1, `${page} 要剛好載入一次小幫手`);
  }
  for (const internal of ['admin/index.html', 'desk/_example/index.html']) {
    if (!existsSync(resolve(ROOT, internal))) continue;
    assert.ok(!read(internal).includes('help-entry-geo.js'), `${internal} 不應載入對外小幫手`);
  }

  const source = readFileSync(SCRIPT_PATH, 'utf8');
  // 浮動鈕與面板：固定在右下、手機留邊、面板最多 72vh、可關閉、避開底部固定列。
  assert.match(source, /position:\s*fixed/, '小幫手要浮動定位');
  assert.match(source, /max-height:\s*min\(72vh,\s*620px\)/, '面板最高不超過 72vh');
  assert.match(source, /width:\s*min\(360px,\s*calc\(100vw\s*-\s*24px\)\)/, '手機左右各留 12px');
  assert.match(source, /env\(safe-area-inset-bottom/, '要避開手機安全區');
  assert.match(source, /--help-geo-lift/, '要能依頁面底部固定列抬高');
  assert.match(source, /getBoundingClientRect\(\)/, '要實際量底部固定列');
  assert.match(source, /min-height:\s*44px/, '觸控目標至少 44px');
  assert.match(source, /回到頁面/, '面板要能關閉回頁');
  assert.match(source, /addEventListener\('keydown'/, 'Esc 也要能關閉');
});

test('② 原轉人工流程不變：入口不攔既有 LINE 連結，也不自動送出', () => {
  const source = readFileSync(SCRIPT_PATH, 'utf8');
  assert.match(source, /https:\/\/line\.me\/R\/ti\/p\/@954pwtpz/, '真人入口仍走原本的官方 LINE');
  assert.match(source, /請阿男本人回我/, '同一處一直看得到請阿男本人回我');
  // 只有點擊／送出才呼叫大腦；載入時不應主動 fetch。
  const beforeInit = source.slice(0, source.indexOf('function init'));
  assert.ok(!/fetch\(/.test(beforeInit), '載入時不可主動送出問題');
  assert.match(source, /data-help-open/, '條款／付款頁的 inline 入口要能打開面板');

  for (const page of ['terms/index.html', 'pay/index.html']) {
    const html = read(page);
    assert.match(html, /data-help-open[^>]*>\s*有問題先問小幫手/, `${page} 要有「有問題先問小幫手」`);
    assert.match(html, /請阿男本人回我/, `${page} 同一處要有「請阿男本人回我」`);
    assert.match(html, /line\.me\/R\/ti\/p\/@954pwtpz/, `${page} 真人連結不變`);
  }
  assert.match(read('faq/index.html'), /data-help-open[^>]*>\s*有問題先問小幫手/, 'FAQ 說明頁也要有小幫手入口');
});

test('③ 10 題：面板 10 題、每題可送出、0 禁字', () => {
  const { GEO_HELP_QUESTIONS } = loadModule();
  assert.equal(Array.isArray(GEO_HELP_QUESTIONS), true);
  assert.equal(GEO_HELP_QUESTIONS.length, 10, '面板就是 10 題');
  assert.equal(new Set(GEO_HELP_QUESTIONS.map((item) => item.question)).size, 10, '10 題不可重複');
  for (const item of GEO_HELP_QUESTIONS) {
    assert.ok(item.label && item.label.length >= 2, `${item.question} 要有短標籤`);
    assert.ok(item.question.length >= 4, '題目不可太短');
    assert.equal(BANNED.test(item.label + item.question), false, `禁字：${item.question}`);
  }

  const source = readFileSync(SCRIPT_PATH, 'utf8');
  assert.match(source, /data-question/, '每一題要能直接點送出');
  assert.match(source, /\/api\/help\/ask/, '要打共用大腦的固定端點');
  assert.match(source, /\/api\/help\/feedback/, '「還是不會」要能寫缺口');
  assert.ok(!source.includes('workers.dev'), '前端走同源代理，不把大腦網址寫死在頁面');
  assert.match(source, /有幫到我/, '每則回答下要有回饋');
  assert.match(source, /還是不會/, '每則回答下要有還是不會');
});

test('站內代理：只轉 product=geo、帶真實 IP、上限與失敗都有退路', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return Response.json({
      ok: true,
      product: 'geo',
      answer: '代理測試答案',
      source_url: 'https://anangeo.com/faq/',
      handoff: false,
    });
  };
  try {
    const request = new Request('https://anangeo.com/api/help/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
      body: JSON.stringify({ product: 'music', message: '  GEO 是什麼？  ' }),
    });
    const res = await worker.fetch(request, { HELP_BRAIN_URL: 'https://brain.test' }, { waitUntil() {} });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.answer, '代理測試答案');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://brain.test/api/help/ask');
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.product, 'geo', '官網站只轉 GEO，不當其他產品的跳板');
    assert.equal(sent.message, 'GEO 是什麼？');
    assert.equal(calls[0].init.headers['cf-connecting-ip'], '203.0.113.9', '匿名計次要照真人 IP');

    const getRes = await worker.fetch(
      new Request('https://anangeo.com/api/help/ask', { method: 'GET' }),
      { HELP_BRAIN_URL: 'https://brain.test' },
      { waitUntil() {} }
    );
    assert.equal(getRes.status, 405);

    const badRes = await worker.fetch(
      new Request('https://anangeo.com/api/help/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: '' }),
      }),
      { HELP_BRAIN_URL: 'https://brain.test' },
      { waitUntil() {} }
    );
    assert.equal(badRes.status, 400);

    globalThis.fetch = async () => {
      throw new Error('brain down');
    };
    const downRes = await worker.fetch(
      new Request('https://anangeo.com/api/help/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'GEO 是什麼？', helpful: false }),
      }),
      { HELP_BRAIN_URL: 'https://brain.test' },
      { waitUntil() {} }
    );
    assert.equal(downRes.status, 503);
    const downBody = await downRes.json();
    assert.equal(downBody.handoff, true, '連不上要老實轉真人');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
