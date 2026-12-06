/**
 * help-entry-geo-1 實機版面驗證（驗收① 全頁不遮）。
 *
 * 用真的 Chrome（headless）開本機靜態站，量 375×812 手機與 1280×800 桌面：
 *   - 21 個公開頁都有小幫手，浮動鈕與面板都在畫面內、不超出、不出現橫向捲動。
 *   - 不壓到頁面底部的固定列（例如錢包頁的「回去」列）。
 *   - 面板可開、可關（Esc）、手機左右留邊、面板高度不超過 72vh。
 *   - 條款／付款／FAQ 頁的按鈕文字是「有問題先問小幫手」。
 *
 * 跑法：
 *   cd /Users/anan/AI-Apps/anan-geo-public-site
 *   node test/verify-help-entry-geo-1-layout.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const PAGES = [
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

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function startServer() {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(ROOT, `.${rel}`);
      if (!file.startsWith(ROOT + path.sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const body = fs.readFileSync(file);
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function launchChrome(userDataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(CHROME, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome 沒有在 20 秒內啟動：${stderr.slice(-400)}`)), 20000);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ child, wsUrl: match[1] });
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      if (code && !stderr.match(/DevTools listening/)) {
        clearTimeout(timer);
        reject(new Error(`Chrome 結束 code=${code}：${stderr.slice(-400)}`));
      }
    });
  });
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        if (msg.error) pending.reject(new Error(msg.error.message));
        else pending.resolve(msg.result);
        return;
      }
      const listeners = this.events.get(msg.method) || [];
      this.events.delete(msg.method);
      listeners.forEach((resolve) => resolve(msg.params));
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  once(method) {
    return new Promise((resolve) => {
      const listeners = this.events.get(method) || [];
      listeners.push(resolve);
      this.events.set(method, listeners);
    });
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

const MEASURE = String.raw`
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 60 && !document.getElementById('help-geo-group'); i += 1) await sleep(50);
  await sleep(400);
  const group = document.getElementById('help-geo-group');
  const fab = document.getElementById('help-geo-fab');
  const panel = document.getElementById('help-geo-panel');
  if (!group || !fab || !panel) return { error: 'missing_widget' };
  const rect = (node) => {
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const chips = document.querySelectorAll('.help-geo-chip');
  const human = document.querySelector('.help-geo-human');
  const initial = {
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    group: rect(group),
    fab: rect(fab),
    panelHidden: panel.hidden,
    chips: chips.length,
    humanText: human ? human.textContent : '',
    fabText: fab.textContent,
  };
  const bars = [];
  for (const node of document.querySelectorAll('body *')) {
    if (node.closest('#help-geo-group') || node.closest('#help-geo-panel')) continue;
    const r = node.getBoundingClientRect();
    if (r.height < 20 || r.height > vh * 0.45 || r.width < 40) continue;
    if (r.bottom < vh - 2 || r.top > vh - 4) continue;
    if (r.top < vh * 0.4) continue;
    const cs = getComputedStyle(node);
    if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    bars.push({ tag: node.tagName, cls: String(node.className || ''), rect: rect(node) });
  }
  const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const groupOverlap = bars.some((bar) => intersects(initial.group, bar.rect));

  fab.click();
  await sleep(120);
  const opened = {
    panelHidden: panel.hidden,
    aria: fab.getAttribute('aria-expanded'),
    panel: rect(panel),
    group: rect(group),
  };
  panel.querySelector('#help-geo-close').click();
  await sleep(80);
  const closed = { panelHidden: panel.hidden, aria: fab.getAttribute('aria-expanded') };

  window.scrollTo(0, document.documentElement.scrollHeight);
  await sleep(100);
  const bottom = { group: rect(group), fab: rect(fab) };
  window.scrollTo(0, 0);
  return {
    vw,
    vh,
    initial,
    bars,
    groupOverlap,
    opened,
    closed,
    bottom,
    scrollWidthBottom: document.documentElement.scrollWidth,
  };
})()
`;

const INTERACT = String.raw`
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fab = document.getElementById('help-geo-fab');
  if (!fab) return { error: 'missing_fab' };
  fab.click();
  await sleep(120);
  const calls = [];
  window.fetch = async (url, init = {}) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), body });
    if (String(url).includes('/api/help/feedback')) return Response.json({ ok: true, recorded: true });
    return Response.json({
      ok: true,
      product: 'geo',
      kb_id: 'geo_what',
      answer: '測試答案：GEO 是生成式引擎最佳化。',
      source_url: 'https://anangeo.com/faq/',
      handoff: false,
    });
  };
  const chip = document.querySelector('.help-geo-chip');
  if (!chip) return { error: 'missing_chip' };
  chip.click();
  await sleep(220);
  const bot = Array.from(document.querySelectorAll('.help-geo-bubble--bot')).map((node) => node.textContent).join('\n');
  const source = document.querySelector('.help-geo-source a') ? document.querySelector('.help-geo-source a').getAttribute('href') : '';
  const feedbackVisible = !document.getElementById('help-geo-feedback').hidden;
  const notHelped = document.querySelector('[data-feedback="not_helped"]');
  if (notHelped) notHelped.click();
  await sleep(220);
  const handoffVisible = !document.getElementById('help-geo-handoff').hidden;
  const feedbackNote = document.getElementById('help-geo-feedback-note').textContent;
  return { calls, bot, source, feedbackVisible, handoffVisible, feedbackNote };
})()
`;

function checkInteraction(data) {
  const failures = [];
  if (!data || data.error) return [`互動測試失敗（${data && data.error}）`];
  if (!String(data.bot).includes('測試答案')) failures.push('點主題後沒顯示大腦答案');
  if (data.source !== 'https://anangeo.com/faq/') failures.push(`來源連結不對：${data.source}`);
  if (data.feedbackVisible !== true) failures.push('回答後沒有出現「有幫到我／還是不會」');
  if (!Array.isArray(data.calls) || data.calls.length !== 2) {
    failures.push(`應該一個問答＋一個回饋，實際 ${data.calls && data.calls.length} 次`);
  } else {
    if (data.calls[0].url !== '/api/help/ask') failures.push(`問答沒走同源代理：${data.calls[0].url}`);
    if (!data.calls[0].body || data.calls[0].body.product !== 'geo') failures.push('問答沒指定 product=geo');
    if (data.calls[0].body.message !== 'GEO 是什麼？') failures.push('點第一題送出的問題不對');
    if (data.calls[1].url !== '/api/help/feedback') failures.push(`回饋沒走同源代理：${data.calls[1].url}`);
    if (!data.calls[1].body || data.calls[1].body.helpful !== false) failures.push('「還是不會」沒有寫 helpful=false');
  }
  if (data.handoffVisible !== true) failures.push('按「還是不會」後沒顯示找真人');
  if (!String(data.feedbackNote).includes('記下來') && !String(data.feedbackNote).includes('轉給')) {
    failures.push('回饋後沒有給客人看得到的回應');
  }
  return failures;
}

function checkPage(name, data, viewport) {
  const failures = [];
  const fail = (msg) => failures.push(`${name} @${viewport}: ${msg}`);
  if (!data || data.error) {
    fail(`量不到小幫手（${data && data.error}）`);
    return failures;
  }
  const { initial, opened, closed, bars, groupOverlap, vw, vh, bottom } = data;
  if (initial.panelHidden !== true) fail('面板一開始要關閉');
  if (initial.chips !== 10) fail(`面板要有 10 題，實際 ${initial.chips}`);
  if (!String(initial.humanText).includes('請阿男本人回我')) fail('同一處要看得到「請阿男本人回我」');
  if (!String(initial.fabText).includes('小幫手')) fail('浮動鈕要看得到「小幫手」');
  if (data.scrollWidthBottom > vw + 1) fail(`出現橫向捲動：${data.scrollWidthBottom} > ${vw}`);

  const fits = (rect, allowBottom = 1) =>
    rect.left >= -0.5 && rect.top >= -0.5 && rect.right <= vw + 1 && rect.bottom <= vh + allowBottom;
  if (!fits(initial.fab)) fail(`浮動鈕超出畫面 ${JSON.stringify(initial.fab)}`);
  if (initial.fab.height < 44) fail(`浮動鈕高度只有 ${initial.fab.height}`);
  if (!fits(bottom.group)) fail(`捲到頁尾時浮動鈕超出畫面 ${JSON.stringify(bottom.group)}`);
  if (groupOverlap) fail(`浮動鈕壓到頁面底部固定列：${JSON.stringify(bars)}`);

  if (opened.panelHidden !== false) fail('點浮動鈕後面板沒開');
  if (opened.aria !== 'true') fail('面板開了 aria-expanded 不是 true');
  if (!fits(opened.panel)) fail(`面板超出畫面 ${JSON.stringify(opened.panel)}`);
  if (opened.panel.width > vw - 20) fail(`面板寬 ${opened.panel.width}，手機左右留邊不足`);
  if (opened.panel.height > vh * 0.73) fail(`面板高 ${opened.panel.height} 超過 72vh`);
  if (closed.panelHidden !== true) fail('按「回到頁面」後面板沒關');
  if (closed.aria !== 'false') fail('面板關了 aria-expanded 不是 false');
  return failures;
}

async function measurePage(cdp, url, width, height, mobile) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });
  const loaded = cdp.once('Page.loadEventFired');
  await cdp.send('Page.navigate', { url });
  await loaded;
  const result = await cdp.send('Runtime.evaluate', {
    expression: MEASURE,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    return { error: result.exceptionDetails.text || 'evaluate_failed' };
  }
  return result.result.value;
}

async function main() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'help-geo-chrome-'));
  const { server, port } = await startServer();
  const { child, wsUrl } = await launchChrome(userDataDir);
  const cdp = new Cdp(wsUrl);
  const failures = [];
  const barsSeen = [];
  let checks = 0;
  try {
    await cdp.open();
    const pages = await (await fetch(new URL('/json/list', `http://${new URL(wsUrl).host}`))).json();
    const page = pages.find((item) => item.type === 'page') || pages[0];
    if (!page) throw new Error('找不到 Chrome 分頁');
    const pageCdp = new Cdp(page.webSocketDebuggerUrl);
    await pageCdp.open();
    try {
      await pageCdp.send('Page.enable');
      await pageCdp.send('Runtime.enable');

      for (const rel of PAGES) {
        const url = `http://127.0.0.1:${port}/${rel}`;
        const data = await measurePage(pageCdp, url, 375, 812, true);
        failures.push(...checkPage(rel, data, '375x812'));
        checks += 1;
        if (data?.bars?.length) {
          barsSeen.push(`${rel}（${data.bars.map((bar) => `${bar.tag}.${bar.cls}`.replace(/\.$/, '')).join('、')}）`);
        }
        if (rel === 'index.html') {
          const interact = await pageCdp.send('Runtime.evaluate', {
            expression: INTERACT,
            awaitPromise: true,
            returnByValue: true,
          });
          const interaction = interact.exceptionDetails
            ? { error: interact.exceptionDetails.text || 'interact_failed' }
            : interact.result.value;
          checkInteraction(interaction).forEach((msg) => failures.push(`index.html 互動：${msg}`));
          checks += 1;
        }
        if (rel === 'terms/index.html' || rel === 'pay/index.html' || rel === 'faq/index.html') {
          if (!String(data?.initial?.fabText || '').includes('有問題先問小幫手')) {
            failures.push(`${rel} @375x812: 條款／付款／說明頁的入口要寫「有問題先問小幫手」`);
          }
        }
      }

      for (const rel of ['index.html', 'terms/index.html', 'pay/index.html', 'wallet/index.html', 'faq/index.html']) {
        const url = `http://127.0.0.1:${port}/${rel}`;
        const data = await measurePage(pageCdp, url, 1280, 800, false);
        failures.push(...checkPage(rel, data, '1280x800'));
        checks += 1;
      }

      if (failures.length) {
        console.log(`FAIL：${checks} 次量測，${failures.length} 條不合格`);
        failures.forEach((line) => console.log(`- ${line}`));
        process.exitCode = 1;
      } else {
        console.log(`ALL OK：${checks} 次量測（21 頁 375×812＋5 頁 1280×800＋首頁問答／回饋互動 1 次）`);
        console.log('浮動鈕與面板都在畫面內、手機左右留邊、面板 ≤72vh、不壓底部固定列、可關閉回頁。');
        console.log('首頁互動：點第一題→顯示答案與來源→按「還是不會」→顯示請阿男本人回我。');
        if (barsSeen.length) console.log(`偵測到的底部固定列（已自動抬高避開）：${barsSeen.join('；')}`);
      }
    } finally {
      pageCdp.close();
    }
  } finally {
    cdp.close();
    child.kill('SIGKILL');
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Chrome 關閉時還會短暫寫檔，暫存資料夾留給系統清；不影響驗證結果。
    }
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
