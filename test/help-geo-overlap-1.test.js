/**
 * help-geo-overlap-1：手機端「問小幫手」面板連問後重疊與壓扁回歸測試。
 *
 * 驗收①：
 *   無頭 Chrome（--use-mock-keychain --password-store=basic）在 390×844 與 360×740 開 /faq/，
 *   打開面板、連問 2 題後：
 *   - 面板內各可見區塊（head、log、chips、form、note、feedback、handoff）外框互不重疊；
 *   - .help-geo-log 沒有被 flex 壓扁（scrollHeight <= clientHeight），泡泡不溢出到下方；
 *   - 面板可捲動到底，捲到頂看得到完整標題、捲到底看得到最下方區塊。
 *
 * 並補測失敗與邊界：
 *   - null／空值／缺欄位（空問題送出、API 回 null／缺 answer／handoff／silent）
 *   - 逾時或中斷（HTTP 500、連線強制中斷）
 *   - 寫入失敗（/api/help/feedback 回 503）
 *   - 重複與併發（請求中連點 chip＋表單只發 1 次、連問多題＋反覆開關面板）
 *   - 格式變體（超長無空白字串／URL、多行長回答不造成橫向捲動與重疊）
 *
 * 跑法：
 *   cd /Users/anan/AI-Apps/anan-geo-public-site
 *   node --test --test-timeout=120000 test/help-geo-overlap-1.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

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

const DEFAULT_ANSWERS = {
  '你們會保證排名嗎？': {
    ok: true,
    product: 'geo',
    kb_id: 'geo_guarantee',
    answer:
      '不行。各家回答會變動，沒有人能鎖定推薦順序。我們不保證排名、不保證必被點名、不保證成交，只交付可逐項查驗的原答證據、體檢報告與修復清單。',
    source_url: 'https://anangeo.com/faq/',
    handoff: false,
  },
  '健檢多少錢？': {
    ok: true,
    product: 'geo',
    kb_id: 'geo_price',
    answer:
      '現場單店體檢 NT$3,800，會交給你各家實測原答截圖、缺口清單與優先修復順序；若後續升級改造方案可依公開規則折抵。',
    source_url: 'https://anangeo.com/pay/',
    handoff: false,
  },
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startServer() {
  const apiState = {
    askCalls: [],
    feedbackCalls: [],
    askHandler: null,
    feedbackHandler: null,
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/api/help/ask' && req.method === 'POST') {
        const raw = await readBody(req);
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = raw;
        }
        apiState.askCalls.push(parsed);
        if (apiState.askHandler) {
          await apiState.askHandler(req, res, parsed);
          return;
        }
        const msg = parsed && parsed.message ? String(parsed.message) : '';
        const reply = DEFAULT_ANSWERS[msg] || {
          ok: true,
          product: 'geo',
          kb_id: 'geo_default',
          answer: `測試回答（${msg}）：這是正式規格說明，讓對話紀錄高度超過單行，用來驗證面板捲動與不重疊。`,
          source_url: 'https://anangeo.com/faq/',
          handoff: false,
        };
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(reply));
        return;
      }

      if (url.pathname === '/api/help/feedback' && req.method === 'POST') {
        const raw = await readBody(req);
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = raw;
        }
        apiState.feedbackCalls.push(parsed);
        if (apiState.feedbackHandler) {
          await apiState.feedbackHandler(req, res, parsed);
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, recorded: true }));
        return;
      }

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
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, apiState }));
  });
}

function launchChrome(userDataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--use-mock-keychain',
        '--password-store=basic',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stderr = '';
    const timer = setTimeout(
      () => reject(new Error(`Chrome 沒有在 20 秒內啟動：${stderr.slice(-400)}`)),
      20000,
    );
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
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

async function evalJs(pageCdp, expression) {
  const res = await pageCdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    const msg =
      (res.exceptionDetails.exception && res.exceptionDetails.exception.description) ||
      res.exceptionDetails.text ||
      'evaluate_failed';
    throw new Error(msg);
  }
  return res.result.value;
}

async function navigateFaq(pageCdp, port, width, height) {
  await pageCdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: true,
  });
  const loaded = pageCdp.once('Page.loadEventFired');
  await pageCdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/faq/` });
  await loaded;
  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 60 && !document.getElementById('help-geo-fab'); i += 1) await sleep(50);
      await sleep(150);
      return Boolean(document.getElementById('help-geo-fab'));
    })()`,
  );
}

const INSPECT_LAYOUT = String.raw`
(() => {
  const panel = document.getElementById('help-geo-panel');
  if (!panel || panel.hidden) return { error: 'panel_hidden' };

  const toRect = (node) => {
    const r = node.getBoundingClientRect();
    return {
      left: Math.round(r.left * 100) / 100,
      top: Math.round(r.top * 100) / 100,
      right: Math.round(r.right * 100) / 100,
      bottom: Math.round(r.bottom * 100) / 100,
      width: Math.round(r.width * 100) / 100,
      height: Math.round(r.height * 100) / 100,
    };
  };

  const selectors = [
    ['head', '.help-geo-head'],
    ['log', '.help-geo-log'],
    ['chips', '.help-geo-chips'],
    ['form', '.help-geo-form'],
    ['note', '.help-geo-note'],
    ['feedback', '.help-geo-feedback'],
    ['handoff', '.help-geo-handoff'],
  ];

  const blocks = [];
  for (const [name, sel] of selectors) {
    const node = panel.querySelector(sel);
    if (!node) continue;
    const cs = getComputedStyle(node);
    const hidden = node.hidden || cs.display === 'none';
    if (hidden) continue;
    blocks.push({
      name,
      rect: toRect(node),
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      flexShrink: cs.flexShrink,
    });
  }

  const overlaps = [];
  for (let i = 0; i < blocks.length; i += 1) {
    for (let j = i + 1; j < blocks.length; j += 1) {
      const a = blocks[i];
      const b = blocks[j];
      const xOverlap = a.rect.left < b.rect.right - 0.5 && a.rect.right > b.rect.left + 0.5;
      const yOverlap = a.rect.top < b.rect.bottom - 0.5 && a.rect.bottom > b.rect.top + 0.5;
      if (xOverlap && yOverlap) {
        overlaps.push({
          a: a.name,
          b: b.name,
          aBottom: a.rect.bottom,
          bTop: b.rect.top,
          overlapPx: Math.round((Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top)) * 100) / 100,
        });
      }
    }
  }

  const log = panel.querySelector('.help-geo-log');
  const logRect = toRect(log);
  const bubbleOverflows = [];
  for (const child of Array.from(log.children)) {
    const cr = toRect(child);
    if (cr.bottom > logRect.bottom + 1 || cr.top < logRect.top - 1) {
      bubbleOverflows.push({
        cls: child.className,
        childBottom: cr.bottom,
        logBottom: logRect.bottom,
        childTop: cr.top,
        logTop: logRect.top,
      });
    }
  }

  const head = panel.querySelector('.help-geo-head');
  const title = panel.querySelector('#help-geo-title');
  const closeBtn = panel.querySelector('#help-geo-close');

  const initialScrollTop = panel.scrollTop;
  panel.scrollTop = 0;
  const panelRectAtTop = toRect(panel);
  const headRectAtTop = toRect(head);
  const titleRectAtTop = toRect(title);
  const closeRectAtTop = toRect(closeBtn);

  const maxScrollTop = Math.max(0, panel.scrollHeight - panel.clientHeight);
  panel.scrollTop = panel.scrollHeight;
  const scrolledBottomTop = panel.scrollTop;
  const panelRectAtBottom = toRect(panel);
  const lastBlockNode = panel.querySelector(
    selectors
      .slice()
      .reverse()
      .map(([, s]) => s)
      .find((s) => {
        const n = panel.querySelector(s);
        return n && !n.hidden && getComputedStyle(n).display !== 'none';
      }),
  );
  const lastBlockRectAtBottom = lastBlockNode ? toRect(lastBlockNode) : null;

  // 還原捲動位置
  panel.scrollTop = initialScrollTop;

  return {
    vw: window.innerWidth,
    vh: window.innerHeight,
    docScrollWidth: document.documentElement.scrollWidth,
    panel: {
      rect: toRect(panel),
      scrollTop: initialScrollTop,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      scrollWidth: panel.scrollWidth,
      clientWidth: panel.clientWidth,
      maxScrollTop,
      scrolledBottomTop,
    },
    headAtTop: {
      panelTop: panelRectAtTop.top,
      headTop: headRectAtTop.top,
      titleTop: titleRectAtTop.top,
      titleHeight: titleRectAtTop.height,
      closeHeight: closeRectAtTop.height,
    },
    lastBlockAtBottom: {
      panelBottom: panelRectAtBottom.bottom,
      lastBottom: lastBlockRectAtBottom ? lastBlockRectAtBottom.bottom : null,
    },
    log: {
      rect: logRect,
      scrollHeight: log.scrollHeight,
      clientHeight: log.clientHeight,
      bubbleCount: log.querySelectorAll('.help-geo-bubble').length,
      bubbleOverflows,
    },
    blocks,
    overlaps,
    feedbackHidden: document.getElementById('help-geo-feedback').hidden,
    handoffHidden: document.getElementById('help-geo-handoff').hidden,
    feedbackNote: document.getElementById('help-geo-feedback-note').textContent,
  };
})()
`;

function assertPanelHealthy(report, label, { expectScrollable = true, expectFeedback = false, expectHandoff = false } = {}) {
  assert.ok(report && !report.error, `${label}: 取得面板量測失敗 (${report && report.error})`);
  assert.deepEqual(
    report.overlaps,
    [],
    `${label}: 面板內區塊外框不得重疊，實際重疊：${JSON.stringify(report.overlaps)}`,
  );
  assert.ok(
    report.log.scrollHeight <= report.log.clientHeight + 1,
    `${label}: .help-geo-log 被壓扁（scrollHeight=${report.log.scrollHeight} > clientHeight=${report.log.clientHeight}）`,
  );
  assert.deepEqual(
    report.log.bubbleOverflows,
    [],
    `${label}: .help-geo-log 內容溢出外框：${JSON.stringify(report.log.bubbleOverflows)}`,
  );

  // 區塊由上而下嚴格遞增不重疊
  for (let i = 1; i < report.blocks.length; i += 1) {
    const prev = report.blocks[i - 1];
    const curr = report.blocks[i];
    assert.ok(
      prev.rect.bottom <= curr.rect.top + 0.5,
      `${label}: ${prev.name} (bottom=${prev.rect.bottom}) 與 ${curr.name} (top=${curr.rect.top}) 重疊`,
    );
  }

  // 捲到頂部時標題完整不被切掉
  assert.ok(
    report.headAtTop.headTop >= report.headAtTop.panelTop - 1,
    `${label}: 捲回頂部時標題區超出面板上緣 (headTop=${report.headAtTop.headTop}, panelTop=${report.headAtTop.panelTop})`,
  );
  assert.ok(
    report.headAtTop.titleHeight >= 18 && report.headAtTop.closeHeight >= 44,
    `${label}: 標題或關閉按鈕被壓扁 (titleHeight=${report.headAtTop.titleHeight}, closeHeight=${report.headAtTop.closeHeight})`,
  );

  // 無橫向捲動
  assert.ok(
    report.panel.scrollWidth <= report.panel.clientWidth + 1,
    `${label}: 面板出現橫向溢出 (scrollWidth=${report.panel.scrollWidth} > clientWidth=${report.panel.clientWidth})`,
  );
  assert.ok(
    report.docScrollWidth <= report.vw + 1,
    `${label}: 頁面出現橫向捲動 (docScrollWidth=${report.docScrollWidth} > vw=${report.vw})`,
  );

  // 面板可捲動到底
  if (expectScrollable) {
    assert.ok(
      report.panel.maxScrollTop > 20,
      `${label}: 連問 2 題後面板應該超過高度限制且可捲動 (maxScrollTop=${report.panel.maxScrollTop})`,
    );
    assert.ok(
      Math.abs(report.panel.scrolledBottomTop - report.panel.maxScrollTop) <= 2,
      `${label}: 面板無法捲動到底 (scrolledBottomTop=${report.panel.scrolledBottomTop}, maxScrollTop=${report.panel.maxScrollTop})`,
    );
    assert.ok(
      report.lastBlockAtBottom.lastBottom <= report.lastBlockAtBottom.panelBottom + 2,
      `${label}: 捲到底後最下方區塊仍超出面板下緣 (${JSON.stringify(report.lastBlockAtBottom)})`,
    );
  }

  if (expectFeedback) {
    assert.equal(report.feedbackHidden, false, `${label}: 回答後回饋區應可見`);
  }
  if (expectHandoff) {
    assert.equal(report.handoffHidden, false, `${label}: 應顯示轉真人區`);
  }
}

let serverInfo;
let chromeInfo;
let rootCdp;
let pageCdp;
let userDataDir;

test.before(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'help-geo-overlap-'));
  serverInfo = await startServer();
  chromeInfo = await launchChrome(userDataDir);
  rootCdp = new Cdp(chromeInfo.wsUrl);
  await rootCdp.open();
  const pages = await (await fetch(new URL('/json/list', `http://${new URL(chromeInfo.wsUrl).host}`))).json();
  const page = pages.find((item) => item.type === 'page') || pages[0];
  assert.ok(page, '找不到無頭 Chrome 分頁');
  pageCdp = new Cdp(page.webSocketDebuggerUrl);
  await pageCdp.open();
  await pageCdp.send('Page.enable');
  await pageCdp.send('Runtime.enable');
});

test.after(async () => {
  if (pageCdp) pageCdp.close();
  if (rootCdp) rootCdp.close();
  if (chromeInfo && chromeInfo.child) {
    chromeInfo.child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 150));
  }
  if (serverInfo && serverInfo.server) {
    await new Promise((r) => serverInfo.server.close(r));
  }
  if (userDataDir) {
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

test.beforeEach(() => {
  serverInfo.apiState.askCalls = [];
  serverInfo.apiState.feedbackCalls = [];
  serverInfo.apiState.askHandler = null;
  serverInfo.apiState.feedbackHandler = null;
});

test('① 驗收核心：390×844 與 360×740 開 /faq/，打開面板連問 2 題後不重疊、log 不壓扁、面板可捲動到底', async () => {
  const viewports = [
    { width: 390, height: 844, name: '390x844' },
    { width: 360, height: 740, name: '360x740' },
  ];

  for (const vp of viewports) {
    await navigateFaq(pageCdp, serverInfo.port, vp.width, vp.height);

    // 打開面板並連問 2 題（模擬阿男手機點主題按鈕連問兩題）
    await evalJs(
      pageCdp,
      `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        document.getElementById('help-geo-fab').click();
        await sleep(120);
        const chips = Array.from(document.querySelectorAll('.help-geo-chip'));
        const q1 = chips.find((c) => c.getAttribute('data-question') === '你們會保證排名嗎？') || chips[4];
        const q2 = chips.find((c) => c.getAttribute('data-question') === '健檢多少錢？') || chips[1];
        q1.click();
        for (let i = 0; i < 40 && document.querySelectorAll('.help-geo-bubble--bot').length < 1; i += 1) await sleep(50);
        q2.click();
        for (let i = 0; i < 40 && document.querySelectorAll('.help-geo-bubble--bot').length < 2; i += 1) await sleep(50);
        await sleep(120);
      })()`,
    );

    if (vp.name === '390x844' && process.env.HELP_GEO_SCREENSHOT) {
      const shot = await pageCdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(process.env.HELP_GEO_SCREENSHOT, Buffer.from(shot.data, 'base64'));
    }

    const report = await evalJs(pageCdp, INSPECT_LAYOUT);
    assert.equal(report.log.bubbleCount, 4, `${vp.name}: 連問 2 題應有 4 則對話泡泡（2 問 2 答）`);
    assertPanelHealthy(report, `/faq/ @${vp.name}`, {
      expectScrollable: true,
      expectFeedback: true,
    });
  }
});

test('② 邊界：null／空值／缺欄位（空輸入不送出、API 回 null／缺 answer／handoff／silent 時顯示轉真人且不重疊）', async () => {
  await navigateFaq(pageCdp, serverInfo.port, 360, 740);

  // 空值與純空白送出不應發送請求
  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('help-geo-fab').click();
      await sleep(80);
      const input = document.getElementById('help-geo-input');
      const form = document.getElementById('help-geo-form');
      input.value = '';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      input.value = '    ';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await sleep(120);
    })()`,
  );
  assert.equal(serverInfo.apiState.askCalls.length, 0, '空輸入或純空白不應發出 /api/help/ask');

  // API 依序回傳 null、缺 answer 的 {}、handoff:true、silent:true
  const edgePayloads = [null, { ok: true }, { ok: true, handoff: true, answer: '不該顯示' }, { ok: true, silent: true, answer: '不該顯示' }];
  let idx = 0;
  serverInfo.apiState.askHandler = (_req, res) => {
    const payload = edgePayloads[idx++];
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  };

  for (let i = 0; i < edgePayloads.length; i += 1) {
    await evalJs(
      pageCdp,
      `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const input = document.getElementById('help-geo-input');
        input.value = '邊界測試第 ${i + 1} 題';
        document.getElementById('help-geo-send').click();
        for (let k = 0; k < 40 && document.getElementById('help-geo-send').disabled; k += 1) await sleep(50);
        await sleep(80);
      })()`,
    );
    const report = await evalJs(pageCdp, INSPECT_LAYOUT);
    assertPanelHealthy(report, `空值/缺欄位 payload#${i + 1}`, {
      expectScrollable: false,
      expectHandoff: true,
    });
  }
  assert.equal(serverInfo.apiState.askCalls.length, edgePayloads.length);
});

test('③ 邊界：逾時或中斷（HTTP 500 與連線中斷）皆安全切轉真人、解除忙碌且不重疊', async () => {
  await navigateFaq(pageCdp, serverInfo.port, 390, 844);

  let mode = 'http500';
  serverInfo.apiState.askHandler = (req, res) => {
    if (mode === 'http500') {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'upstream_timeout' }));
      return;
    }
    req.socket.destroy();
  };

  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('help-geo-fab').click();
      await sleep(80);
      document.querySelector('.help-geo-chip').click();
      for (let k = 0; k < 40 && document.getElementById('help-geo-send').disabled; k += 1) await sleep(50);
      await sleep(80);
    })()`,
  );
  const rep500 = await evalJs(pageCdp, INSPECT_LAYOUT);
  assertPanelHealthy(rep500, 'HTTP 500 錯誤', { expectScrollable: false, expectHandoff: true });

  mode = 'abort';
  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.querySelectorAll('.help-geo-chip')[1].click();
      for (let k = 0; k < 40 && document.getElementById('help-geo-send').disabled; k += 1) await sleep(50);
      await sleep(80);
    })()`,
  );
  const repAbort = await evalJs(pageCdp, INSPECT_LAYOUT);
  assertPanelHealthy(repAbort, '連線強制中斷', { expectScrollable: false, expectHandoff: true });
  const sendDisabled = await evalJs(pageCdp, `document.getElementById('help-geo-send').disabled`);
  assert.equal(sendDisabled, false, '錯誤後送出按鈕必須恢復可點');
});

test('④ 邊界：寫入失敗（/api/help/feedback 回 503）仍顯示退路提示與轉真人，且所有區塊不重疊', async () => {
  await navigateFaq(pageCdp, serverInfo.port, 360, 740);
  serverInfo.apiState.feedbackHandler = (_req, res) => {
    res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, handoff: true }));
  };

  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('help-geo-fab').click();
      await sleep(80);
      const chips = document.querySelectorAll('.help-geo-chip');
      chips[4].click();
      for (let k = 0; k < 40 && document.querySelectorAll('.help-geo-bubble--bot').length < 1; k += 1) await sleep(50);
      chips[1].click();
      for (let k = 0; k < 40 && document.querySelectorAll('.help-geo-bubble--bot').length < 2; k += 1) await sleep(50);
      document.querySelector('[data-feedback="not_helped"]').click();
      await sleep(200);
    })()`,
  );

  const report = await evalJs(pageCdp, INSPECT_LAYOUT);
  assert.equal(serverInfo.apiState.feedbackCalls.length, 1);
  assert.ok(report.feedbackNote.includes('轉給阿男本人'), `寫入失敗應顯示退路提示，實際：${report.feedbackNote}`);
  assertPanelHealthy(report, 'feedback 503 寫入失敗', {
    expectScrollable: true,
    expectFeedback: true,
    expectHandoff: true,
  });
});

test('⑤ 邊界：重複與併發（請求中連點只送 1 次、連問多題與反覆開關面板仍不重疊）', async () => {
  await navigateFaq(pageCdp, serverInfo.port, 390, 844);

  serverInfo.apiState.askHandler = (_req, res, parsed) => {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          product: 'geo',
          kb_id: 'geo_delay',
          answer: `延遲回答：${parsed && parsed.message ? parsed.message : ''}。這是一段較長的回覆內容，驗證併發鎖定與多輪對話高度展開。`,
          source_url: 'https://anangeo.com/faq/',
          handoff: false,
        }),
      );
    }, 220);
  };

  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('help-geo-fab').click();
      await sleep(80);
      const chips = document.querySelectorAll('.help-geo-chip');
      // 併發連點 3 次（chip0 + chip1 + form submit），應該只有第 1 次生效
      chips[0].click();
      chips[1].click();
      document.getElementById('help-geo-input').value = '併發重複問題';
      document.getElementById('help-geo-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let k = 0; k < 50 && document.querySelectorAll('.help-geo-bubble--bot').length < 1; k += 1) await sleep(50);
      await sleep(120);
    })()`,
  );
  assert.equal(serverInfo.apiState.askCalls.length, 1, '請求忙碌期間重複點擊與送出不得併發多發請求');

  // 再續問 2 題並反覆開關面板
  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const chips = document.querySelectorAll('.help-geo-chip');
      chips[2].click();
      for (let k = 0; k < 50 && document.querySelectorAll('.help-geo-bubble--bot').length < 2; k += 1) await sleep(50);
      chips[3].click();
      for (let k = 0; k < 50 && document.querySelectorAll('.help-geo-bubble--bot').length < 3; k += 1) await sleep(50);
      // 關了再開兩次
      document.getElementById('help-geo-close').click();
      await sleep(60);
      document.getElementById('help-geo-fab').click();
      await sleep(80);
    })()`,
  );
  assert.equal(serverInfo.apiState.askCalls.length, 3);
  const report = await evalJs(pageCdp, INSPECT_LAYOUT);
  assert.equal(report.log.bubbleCount, 6);
  assertPanelHealthy(report, '併發＋3 題連問＋重開面板', {
    expectScrollable: true,
    expectFeedback: true,
  });
});

test('⑥ 邊界：格式變體（超長無空白網址與多行換行長文不破版、不橫向捲動、不重疊）', async () => {
  await navigateFaq(pageCdp, serverInfo.port, 360, 740);
  const longToken = 'a'.repeat(140);
  const multiLine = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 點：檢查結構化標記與公開頁面一致性（https://anangeo.com/guides/${longToken}）`).join('\n');

  serverInfo.apiState.askHandler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        product: 'geo',
        kb_id: 'geo_long',
        answer: multiLine,
        source_url: `https://anangeo.com/faq/?ref=${longToken}`,
        handoff: false,
      }),
    );
  };

  await evalJs(
    pageCdp,
    `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('help-geo-fab').click();
      await sleep(80);
      document.getElementById('help-geo-input').value = '超長格式變體測試_${longToken.slice(0, 60)}';
      document.getElementById('help-geo-send').click();
      for (let k = 0; k < 40 && document.querySelectorAll('.help-geo-bubble--bot').length < 1; k += 1) await sleep(50);
      await sleep(120);
    })()`,
  );

  const report = await evalJs(pageCdp, INSPECT_LAYOUT);
  assertPanelHealthy(report, '格式變體（超長無空白＋10 行長文）', {
    expectScrollable: true,
    expectFeedback: true,
  });
});
