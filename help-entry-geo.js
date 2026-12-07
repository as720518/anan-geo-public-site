/*
 * help-entry-geo-1（2026-12-05）：anangeo.com 全站「小幫手」入口。
 *
 * 只做入口：對話與知識由共用小幫手大腦回答；沒有把握或連不上就請阿男本人回。
 * 對外一律叫「小幫手」，不自稱別的代稱；退款、客訴、追思、殺價照大腦規則轉真人。
 * 預設端點可用 window.HELP_BRAIN_URL 覆寫（部署時再決定）。
 *
 * 版面原則（驗收① 全頁不遮）：
 *   - 固定右下，手機左右各留 12px；面板最高 72vh、可捲動。
 *   - 自動偵測頁面底部的固定列（例如錢包頁的「回去」列），把按鈕與面板抬高，不壓住。
 *   - 面板預設關閉，點「回到頁面」或按 Esc 關閉；關閉後焦點回到浮動鈕。
 */
(function (root) {
  'use strict';

  var GEO_HELP_QUESTIONS = Object.freeze([
    { label: 'GEO 是什麼', question: 'GEO 是什麼？' },
    { label: '健檢多少錢', question: '健檢多少錢？' },
    { label: '健檢折抵', question: '健檢可以折抵升級嗎？' },
    { label: '觀察多久', question: '改造後要觀察多久？' },
    { label: '會保證排名嗎', question: '你們會保證排名嗎？' },
    { label: '可以刷卡嗎', question: '可以刷卡嗎？' },
    { label: '怎麼預約健檢', question: '怎麼預約健檢？' },
    { label: '體驗券期限', question: '體驗券可以用多久？' },
    { label: '怎麼刪資料', question: '怎麼刪除我的資料？' },
    { label: '跟阿男音樂', question: '你們跟阿男音樂有關係嗎？' },
  ]);

  var ASK_ENDPOINT = '/api/help/ask';
  var FEEDBACK_ENDPOINT = '/api/help/feedback';
  var HUMAN_URL = 'https://line.me/R/ti/p/@954pwtpz';
  var HUMAN_LABEL = '請阿男本人回我';
  var HELP_LABEL = '問小幫手';
  var HELP_LABEL_FIRST = '有問題先問小幫手';

  function fabLabel() {
    var pathname = String((root && root.location && root.location.pathname) || '/');
    if (/^\/(terms|pay|faq|privacy|guides)(\/|$)/.test(pathname)) return HELP_LABEL_FIRST;
    return HELP_LABEL;
  }

  var api = {
    GEO_HELP_QUESTIONS: GEO_HELP_QUESTIONS,
    HUMAN_URL: HUMAN_URL,
    ASK_ENDPOINT: ASK_ENDPOINT,
    FEEDBACK_ENDPOINT: FEEDBACK_ENDPOINT,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  var STYLE_ID = 'help-geo-style';
  var WIDGET_ID = 'help-geo-group';
  var PANEL_ID = 'help-geo-panel';
  var state = { lastQuestion: '', lastKbId: '', busy: false };

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.help-geo-group{position:fixed;right:16px;bottom:calc(16px + var(--help-geo-lift,0px) + env(safe-area-inset-bottom,0px));z-index:9;display:flex;align-items:center;gap:8px;font-family:var(--font-sans,"PingFang TC","Noto Sans TC",sans-serif);font-size:14px;line-height:1.3;}',
      '.help-geo-human,.help-geo-fab{box-sizing:border-box;min-height:44px;margin:0;padding:10px 14px;border-radius:999px;font:inherit;font-weight:700;cursor:pointer;white-space:nowrap;}',
      '.help-geo-human{display:inline-flex;align-items:center;justify-content:center;background:rgba(11,17,23,.92);color:#ecf1f6;border:1px solid rgba(236,241,246,.4);text-decoration:none;}',
      '.help-geo-human:hover,.help-geo-human:focus-visible{background:#0b1117;border-color:#34b399;}',
      '.help-geo-fab{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:#d9a74a;color:#0b1117;border:1px solid #d9a74a;box-shadow:0 8px 24px rgba(0,0,0,.35);}',
      '.help-geo-fab:hover,.help-geo-fab:focus-visible{background:#e7bd70;}',
      '.help-geo-human:focus-visible,.help-geo-fab:focus-visible,.help-geo-close:focus-visible,.help-geo-chip:focus-visible,.help-geo-send:focus-visible,.help-geo-input:focus-visible,.help-geo-feedback button:focus-visible{outline:3px solid #34b399;outline-offset:2px;}',
      '.help-geo-panel{position:fixed;right:16px;bottom:calc(72px + var(--help-geo-lift,0px) + env(safe-area-inset-bottom,0px));z-index:9;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;width:min(360px,calc(100vw - 24px));max-height:min(72vh,620px);overflow-y:auto;overscroll-behavior:contain;padding:16px;border:1px solid rgba(217,167,74,.45);border-radius:16px;background:#101820;color:#ecf1f6;box-shadow:0 18px 48px rgba(0,0,0,.5);font-family:var(--font-sans,"PingFang TC","Noto Sans TC",sans-serif);font-size:15px;line-height:1.55;}',
      '.help-geo-panel[hidden]{display:none!important;}',
      '.help-geo-panel>*{flex:none;}',
      '.help-geo-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;}',
      '.help-geo-eyebrow{margin:0 0 2px;color:#d9a74a;font-size:12px;font-weight:700;letter-spacing:.06em;}',
      '.help-geo-title{margin:0;font-size:19px;line-height:1.35;color:#ecf1f6;}',
      '.help-geo-close{flex:none;min-height:44px;padding:8px 12px;border:1px solid rgba(236,241,246,.35);border-radius:10px;background:#16222c;color:#ecf1f6;font:inherit;font-size:13px;font-weight:700;cursor:pointer;}',
      '.help-geo-log{display:flex;flex-direction:column;gap:8px;min-height:44px;}',
      '.help-geo-intro{margin:0;color:#c7d2dc;}',
      '.help-geo-bubble{margin:0;padding:9px 11px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere;}',
      '.help-geo-bubble--user{align-self:flex-end;max-width:88%;background:#24323d;color:#ecf1f6;}',
      '.help-geo-bubble--bot{background:#16222c;border:1px solid rgba(52,179,153,.35);}',
      '.help-geo-source{display:block;margin:6px 0 0;font-size:12px;color:#9fb0c0;overflow-wrap:anywhere;}',
      '.help-geo-source a{color:#7fe0cc;}',
      '.help-geo-chips{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0;padding:0;list-style:none;}',
      '.help-geo-chip{box-sizing:border-box;width:100%;min-height:44px;margin:0;padding:8px 10px;border:1px solid rgba(217,167,74,.45);border-radius:10px;background:#16222c;color:#ecf1f6;font:inherit;font-size:13px;font-weight:600;text-align:left;cursor:pointer;}',
      '.help-geo-chip:hover,.help-geo-chip:focus-visible{background:#1d2c38;border-color:#d9a74a;}',
      '.help-geo-form{display:flex;flex-direction:column;gap:6px;margin:0;}',
      '.help-geo-label{font-size:12px;font-weight:700;color:#c7d2dc;}',
      '.help-geo-row{display:flex;gap:8px;}',
      '.help-geo-input{box-sizing:border-box;flex:1;min-width:0;min-height:44px;padding:9px 11px;border:1px solid rgba(236,241,246,.35);border-radius:10px;background:#0b1117;color:#ecf1f6;font:inherit;}',
      '.help-geo-send{flex:none;min-height:44px;padding:9px 14px;border:1px solid #34b399;border-radius:10px;background:#34b399;color:#0b1117;font:inherit;font-weight:700;cursor:pointer;}',
      '.help-geo-note{margin:0;font-size:12px;color:#9fb0c0;}',
      '.help-geo-feedback{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:13px;color:#c7d2dc;}',
      '.help-geo-feedback[hidden]{display:none!important;}',
      '.help-geo-feedback button{min-height:40px;padding:7px 11px;border:1px solid rgba(236,241,246,.35);border-radius:9px;background:#16222c;color:#ecf1f6;font:inherit;font-size:13px;cursor:pointer;}',
      '.help-geo-feedback-note{font-size:12px;color:#7fe0cc;}',
      '.help-geo-handoff{margin:0;padding:10px 12px;border:1px solid rgba(52,179,153,.45);border-radius:12px;background:rgba(52,179,153,.1);}',
      '.help-geo-handoff[hidden]{display:none!important;}',
      '.help-geo-handoff p{margin:0 0 8px;}',
      '.help-geo-line{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:9px 14px;border-radius:999px;background:#06c755;color:#fff;font-weight:700;text-decoration:none;}',
      '@media (max-width:380px){.help-geo-group{right:12px;gap:6px;font-size:13px;}.help-geo-human,.help-geo-fab{padding:9px 11px;}.help-geo-panel{right:12px;width:calc(100vw - 24px);}}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === 'className') node.className = attrs[key];
        else if (key === 'textContent') node.textContent = attrs[key];
        else node.setAttribute(key, attrs[key]);
      });
    }
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function buildWidget() {
    var group = el('div', { id: WIDGET_ID, className: 'help-geo-group' });
    var human = el('a', {
      className: 'help-geo-human',
      href: HUMAN_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
    }, HUMAN_LABEL);
    var fab = el('button', {
      type: 'button',
      className: 'help-geo-fab',
      id: 'help-geo-fab',
      'aria-expanded': 'false',
      'aria-controls': PANEL_ID,
    }, '💬 ' + fabLabel());
    group.appendChild(human);
    group.appendChild(fab);

    var panel = el('section', {
      className: 'help-geo-panel',
      id: PANEL_ID,
      role: 'dialog',
      'aria-modal': 'false',
      'aria-labelledby': 'help-geo-title',
      hidden: 'hidden',
    });

    var head = el('header', { className: 'help-geo-head' });
    var headText = el('div');
    headText.appendChild(el('p', { className: 'help-geo-eyebrow' }, '自動回覆小幫手'));
    headText.appendChild(el('h2', { className: 'help-geo-title', id: 'help-geo-title' }, '想問哪一項？'));
    var close = el('button', { type: 'button', className: 'help-geo-close', id: 'help-geo-close' }, '回到頁面');
    head.appendChild(headText);
    head.appendChild(close);

    var log = el('div', { className: 'help-geo-log', id: 'help-geo-log', role: 'log', 'aria-live': 'polite' });
    log.appendChild(el('p', { className: 'help-geo-intro' }, '自動回覆小幫手：先點一個主題，或直接打你的問題。有官方資料的會附來源；沒有把握的，會幫你轉給阿男本人。'));

    var chips = el('div', { className: 'help-geo-chips', id: 'help-geo-chips', 'aria-label': '常見主題' });
    GEO_HELP_QUESTIONS.forEach(function (item) {
      var chip = el('button', {
        type: 'button',
        className: 'help-geo-chip',
        'data-question': item.question,
      }, item.label);
      chips.appendChild(chip);
    });

    var form = el('form', { className: 'help-geo-form', id: 'help-geo-form' });
    form.appendChild(el('label', { className: 'help-geo-label', for: 'help-geo-input' }, '你的問題'));
    var row = el('div', { className: 'help-geo-row' });
    row.appendChild(el('input', {
      className: 'help-geo-input',
      id: 'help-geo-input',
      name: 'question',
      type: 'text',
      maxlength: '300',
      autocomplete: 'off',
      placeholder: '例如：健檢多少錢？',
    }));
    row.appendChild(el('button', { type: 'submit', className: 'help-geo-send', id: 'help-geo-send' }, '送出'));
    form.appendChild(row);

    var note = el('p', { className: 'help-geo-note' }, '真人回覆時間：週一至週五 10:00–18:00。退款、客訴或追思的事，請直接找阿男本人。');

    var feedback = el('div', { className: 'help-geo-feedback', id: 'help-geo-feedback', hidden: 'hidden' });
    feedback.appendChild(el('span', null, '這則有幫到你嗎？'));
    feedback.appendChild(el('button', { type: 'button', 'data-feedback': 'helpful' }, '有幫到我'));
    feedback.appendChild(el('button', { type: 'button', 'data-feedback': 'not_helped' }, '還是不會'));
    feedback.appendChild(el('span', { className: 'help-geo-feedback-note', id: 'help-geo-feedback-note', role: 'status', 'aria-live': 'polite' }));

    var handoff = el('div', { className: 'help-geo-handoff', id: 'help-geo-handoff', hidden: 'hidden' });
    handoff.appendChild(el('p', null, '先幫你轉給阿男本人，他看到會回你。'));
    handoff.appendChild(el('a', {
      className: 'help-geo-line',
      href: HUMAN_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
    }, HUMAN_LABEL));

    panel.appendChild(head);
    panel.appendChild(log);
    panel.appendChild(chips);
    panel.appendChild(form);
    panel.appendChild(note);
    panel.appendChild(feedback);
    panel.appendChild(handoff);

    return { group: group, fab: fab, panel: panel, log: log, chips: chips, form: form, input: row.querySelector('input'), close: close, feedback: feedback, feedbackNote: feedback.querySelector('.help-geo-feedback-note'), handoff: handoff };
  }

  function updateLift() {
    var height = window.innerHeight || 0;
    var lift = 0;
    var nodes = document.querySelectorAll('body *');
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (node.closest && (node.closest('.help-geo-group') || node.closest('.help-geo-panel'))) continue;
      var rect = node.getBoundingClientRect();
      if (rect.height < 20 || rect.height > height * 0.45) continue;
      if (rect.width < 40) continue;
      if (rect.bottom < height - 2 || rect.top > height - 4) continue;
      if (rect.top < height * 0.4) continue;
      var cs = window.getComputedStyle(node);
      if (!cs || cs.position !== 'fixed') continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      lift = Math.max(lift, Math.round(height - rect.top + 8));
    }
    document.documentElement.style.setProperty('--help-geo-lift', lift + 'px');
  }

  function init() {
    injectStyle();
    var built = buildWidget();
    document.body.appendChild(built.group);
    document.body.appendChild(built.panel);

    var lastFocus = null;
    function open() {
      lastFocus = document.activeElement;
      updateLift();
      built.panel.hidden = false;
      built.fab.setAttribute('aria-expanded', 'true');
      try {
        built.input.focus({ preventScroll: true });
      } catch (err) {
        built.input.focus();
      }
      built.panel.scrollTop = 0;
    }
    function close() {
      built.panel.hidden = true;
      built.fab.setAttribute('aria-expanded', 'false');
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
      else built.fab.focus();
    }

    function showHandoff() {
      built.handoff.hidden = false;
    }

    function appendUser(question) {
      var bubble = el('div', { className: 'help-geo-bubble help-geo-bubble--user' }, question);
      built.log.appendChild(bubble);
      built.log.scrollTop = built.log.scrollHeight;
    }

    function appendAnswer(question, data) {
      state.lastQuestion = question;
      state.lastKbId = data && data.kb_id ? String(data.kb_id) : '';
      var bubble = el('div', { className: 'help-geo-bubble help-geo-bubble--bot' }, '自動回覆小幫手：\n' + String(data.answer));
      if (data && data.source_url) {
        var source = el('span', { className: 'help-geo-source' });
        source.appendChild(document.createTextNode('來源：'));
        var link = el('a', { href: String(data.source_url), target: '_blank', rel: 'noopener noreferrer' }, String(data.source_url));
        source.appendChild(link);
        bubble.appendChild(source);
      }
      built.log.appendChild(bubble);
      built.feedback.hidden = false;
      built.feedbackNote.textContent = '';
      var helpful = built.feedback.querySelector('[data-feedback="helpful"]');
      var notHelped = built.feedback.querySelector('[data-feedback="not_helped"]');
      helpful.disabled = false;
      notHelped.disabled = false;
      built.log.scrollTop = built.log.scrollHeight;
    }

    function setBusy(busy) {
      state.busy = busy;
      var send = built.form.querySelector('button[type="submit"]');
      if (send) send.disabled = busy;
      Array.prototype.forEach.call(built.panel.querySelectorAll('.help-geo-chip'), function (chip) {
        chip.disabled = busy;
      });
    }

    async function ask(raw) {
      var question = String(raw || '').trim();
      if (!question || state.busy) return;
      appendUser(question);
      built.input.value = '';
      built.feedback.hidden = true;
      built.handoff.hidden = true;
      setBusy(true);
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 12000) : null;
      try {
        var res = await fetch(ASK_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ product: 'geo', message: question }),
          signal: controller ? controller.signal : undefined,
        });
        if (!res || !res.ok) throw new Error('bad_status');
        var data = await res.json();
        if (!data || data.handoff === true || data.silent === true || !data.answer) {
          showHandoff();
          return;
        }
        appendAnswer(question, data);
      } catch (err) {
        showHandoff();
      } finally {
        if (timer) clearTimeout(timer);
        setBusy(false);
      }
    }

    function sendFeedback(helpful) {
      if (state.busy) return;
      var question = state.lastQuestion;
      if (!question) return;
      state.busy = true;
      var payload = { product: 'geo', message: question, kb_id: state.lastKbId, helpful: helpful === true };
      fetch(FEEDBACK_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(function (res) {
        if (!res || !res.ok) throw new Error('bad_status');
        built.feedbackNote.textContent = helpful ? '謝謝，記下來了。' : '已記下來，會請阿男本人回你。';
        if (!helpful) showHandoff();
      }).catch(function () {
        built.feedbackNote.textContent = helpful ? '謝謝。' : '先幫你轉給阿男本人。';
        if (!helpful) showHandoff();
      }).finally(function () {
        state.busy = false;
      });
      built.feedback.querySelectorAll('button').forEach(function (button) { button.disabled = true; });
    }

    built.fab.addEventListener('click', function () {
      if (built.panel.hidden) open();
      else close();
    });
    built.close.addEventListener('click', close);
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !built.panel.hidden) close();
    });
    built.form.addEventListener('submit', function (event) {
      event.preventDefault();
      ask(built.input.value);
    });
    built.chips.addEventListener('click', function (event) {
      var chip = event.target && event.target.closest ? event.target.closest('[data-question]') : null;
      if (chip) ask(chip.getAttribute('data-question'));
    });
    built.feedback.addEventListener('click', function (event) {
      var button = event.target && event.target.closest ? event.target.closest('[data-feedback]') : null;
      if (!button || button.disabled) return;
      sendFeedback(button.getAttribute('data-feedback') === 'helpful');
    });

    document.addEventListener('click', function (event) {
      var opener = event.target && event.target.closest ? event.target.closest('[data-help-open]') : null;
      if (!opener) return;
      event.preventDefault();
      open();
    });

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(updateLift, 150);
    });
    updateLift();
    setTimeout(updateLift, 300);

    root.HelpEntryGeo = {
      open: open,
      close: close,
      questions: GEO_HELP_QUESTIONS.map(function (item) { return item.question; }),
    };
  }

  init();
})(typeof globalThis !== 'undefined' ? globalThis : this);
