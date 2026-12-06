// geo-desk-4（gd-04）：把 desk.json 排成一頁 HTML（五格、手機優先、可列印）。
//
// 只用契約裡的資料，不寫死任何店家的數字；樣式全部內嵌，不載外部字型、
// 樣式、腳本或圖片。缺欄的格直接標紅，不補 0、不假造內容。
//
// 用法：
//   import { renderDeskPage } from "./desk-page.js";
//   const html = renderDeskPage(desk); // 也可傳 { validation: validateDesk(desk) }

import { CELL_LABELS, validateDesk } from "./desk-contract.js";
import { assertDeskClean } from "./desk-forbidden.js";

const ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isInt = (v) => Number.isInteger(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isHttp = (v) => typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim());
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const share = (v) => (isInt(v) ? String(v) : String(Math.round(v * 10) / 10));

function cellData(desk, key) {
  return isObject(desk.cells) && isObject(desk.cells[key]) ? desk.cells[key] : {};
}

function cellShell(key, status, body, wide = false) {
  const red = status !== "green";
  const classes = ["cell"];
  if (red) classes.push("cell--red");
  if (wide) classes.push("cell--wide");
  return `<section class="${classes.join(" ")}" data-cell="${key}" data-status="${
    red ? "red" : "green"
  }" aria-labelledby="cell-${key}">
      <div class="cell__head">
        <h2 id="cell-${key}">${escapeHtml(CELL_LABELS[key])}</h2>
        <span class="flag ${red ? "flag--red" : "flag--green"}">${
          red ? "待補" : "本週完整"
        }</span>
      </div>
      ${red ? '<p class="hint">這一格資料未齊，先標紅，不補數字。</p>' : ""}
      ${body}
    </section>`;
}

function renderResearched(desk) {
  const c = cellData(desk, "researched");
  const parts = [];

  parts.push(
    `<p class="big">${
      isInt(c.question_count) && c.question_count > 0
        ? `${escapeHtml(c.question_count)} 題`
        : "題數待補"
    }</p>`,
  );
  parts.push('<p class="muted">本週重問的題數</p>');

  if (Array.isArray(c.platforms) && c.platforms.length > 0) {
    const chips = c.platforms
      .filter(isText)
      .map((p) => `<span class="chip">${escapeHtml(p)}</span>`)
      .join("");
    if (chips) parts.push(`<div class="chips">${chips}</div>`);
  } else {
    parts.push('<p class="empty">平台待補。</p>');
  }

  if (Array.isArray(c.top_needs) && c.top_needs.length > 0) {
    const rows = c.top_needs
      .filter((n) => isObject(n) && isText(n.category) && isNum(n.share))
      .map((n) => {
        const width = Math.max(0, Math.min(100, n.share));
        return `<li>
            <span class="bar__label">${escapeHtml(n.category)}</span>
            <span class="bar__track"><span class="bar__fill" style="width:${width}%"></span></span>
            <span class="bar__value">${escapeHtml(share(n.share))}%</span>
          </li>`;
      })
      .join("");
    if (rows) parts.push(`<ul class="bars">${rows}</ul>`);
  }

  if (isText(c.note)) parts.push(`<p class="note">${escapeHtml(c.note)}</p>`);
  return parts.join("\n      ");
}

function renderPublished(desk) {
  const c = cellData(desk, "published");
  const items = Array.isArray(c.items) ? c.items : [];
  if (items.length === 0) {
    return `<p class="empty">${escapeHtml(
      isText(c.note) ? c.note : "本週沒有可列項目。",
    )}</p>`;
  }

  const rows = items
    .filter(isObject)
    .map((item) => {
      const title = isText(item.title) ? item.title : "（未填標題）";
      const titleHtml = isHttp(item.url)
        ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            title,
          )}</a>`
        : escapeHtml(title);
      const meta = [];
      if (isText(item.channel)) meta.push(escapeHtml(item.channel));
      if (isText(item.source_type)) meta.push(escapeHtml(item.source_type));
      if (isInt(item.count) && item.count > 1) meta.push(`${escapeHtml(item.count)} 篇`);
      if (isText(item.published_at)) meta.push(escapeHtml(item.published_at));
      return `<li>
          <p class="post__title">${titleHtml}</p>
          ${meta.length ? `<p class="post__meta">${meta.join("・")}</p>` : ""}
        </li>`;
    })
    .join("");

  return `<ul class="posts">${rows}</ul>`;
}

function renderRate(label, rate) {
  if (!isObject(rate) || !isInt(rate.current) || !isInt(rate.previous) || !isInt(rate.of) || rate.of <= 0) {
    return "";
  }
  const now = pct(rate.current, rate.of);
  const before = pct(rate.previous, rate.of);
  const diff = rate.current - rate.previous;
  const sign = diff > 0 ? `+${diff}` : String(diff);
  return `<div class="rate">
        <span class="rate__name">${escapeHtml(label)}</span>
        <span class="rate__now">${escapeHtml(rate.current)}／${escapeHtml(rate.of)}</span>
        <span class="rate__pct">${escapeHtml(now)}%</span>
        <span class="rate__prev">上週 ${escapeHtml(rate.previous)}／${escapeHtml(rate.of)}（${escapeHtml(
          before,
        )}%）・${escapeHtml(sign)}</span>
      </div>`;
}

function renderAnswers(desk) {
  const c = cellData(desk, "answers");
  if (c.status === "na") {
    return `<p class="na">N/A</p>
      <p class="note">${escapeHtml(
        isText(c.note) ? c.note : "本週或上週缺監測資料，先不比較。",
      )}</p>`;
  }

  const rows = [
    renderRate("L1 提及", c.l1_mention),
    renderRate("L2 推薦", c.l2_recommend),
  ].filter(Boolean);
  if (rows.length === 0) return '<p class="empty">回答資料待補。</p>';

  return `<div class="rates">${rows.join("")}</div>
      <p class="note">分母是${escapeHtml(
        isText(c.dedupe_rule) ? c.dedupe_rule : "同週×平台×題去重",
      )}後、兩週共同的題數${isText(c.note) ? `；${escapeHtml(c.note)}` : "。"}
      </p>`;
}

function renderInquiries(desk) {
  const c = cellData(desk, "inquiries");
  if (c.status !== "connected") {
    return `<p class="na">N/A</p>
      <p class="note">${escapeHtml(
        isText(c.note) ? c.note : "尚未接通詢問資料，不填 0。",
      )}</p>`;
  }

  const sources = Array.isArray(c.sources) ? c.sources.filter(isObject) : [];
  if (!isInt(c.count_30d) || sources.length === 0) {
    return '<p class="empty">詢問資料待補。</p>';
  }

  const rows = sources
    .filter((s) => isText(s.name) && isInt(s.count) && s.count >= 0)
    .map(
      (s) =>
        `<li><span>${escapeHtml(s.name)}</span><span>${escapeHtml(s.count)} 則</span></li>`,
    )
    .join("");
  return `<p class="big">${escapeHtml(c.count_30d)} 則</p>
      <p class="muted">近 30 天去重</p>
      ${rows ? `<ul class="sources">${rows}</ul>` : ""}`;
}

function renderNext(desk) {
  const c = cellData(desk, "next");
  const actions = Array.isArray(c.actions) ? c.actions.filter(isObject) : [];
  if (actions.length === 0) return '<p class="empty">下一步待補。</p>';

  const rows = actions
    .map((a) => {
      const who = [isText(a.owner) ? a.owner : "", isText(a.due) ? a.due : ""]
        .filter(Boolean)
        .join("・");
      return `<li>
          <p class="action">${escapeHtml(isText(a.action) ? a.action : "（未填內容）")}</p>
          ${who ? `<p class="who">${escapeHtml(who)}</p>` : ""}
        </li>`;
    })
    .join("");
  return `<ol class="actions">${rows}</ol>`;
}

function renderHeader(desk) {
  const t = isObject(desk.tenant) ? desk.tenant : {};
  const name = isText(t.name) ? t.name : "店家工作台";
  const place = isText(t.district) ? t.district : "";
  const period = isObject(t.period) ? t.period : {};
  const range =
    isText(period.start) && isText(period.end) ? `${period.start}～${period.end}` : "本期待補";
  return `<header class="hero">
      <p class="kicker">每週工作台</p>
      <h1>${escapeHtml(name)}</h1>
      <p class="meta">${[place ? escapeHtml(place) : "", escapeHtml(range)]
        .filter(Boolean)
        .join("・")}</p>
      ${desk.sample === true ? '<p class="sample">範例資料，不是店家實績</p>' : ""}
    </header>`;
}

function renderFooter(desk) {
  const t = isObject(desk.tenant) ? desk.tenant : {};
  const bits = [];
  if (isText(t.generated_at)) bits.push(`資料產生：${escapeHtml(t.generated_at)}`);
  if (isText(t.source_note)) bits.push(escapeHtml(t.source_note));
  bits.push("本頁只列可查證事實與去重統計，不保證排名。");
  return `<footer class="foot">${bits.map((b) => `<p>${b}</p>`).join("")}</footer>`;
}

const STYLE = `
    :root {
      color-scheme: light;
      --ink: #1b1a17;
      --muted: #6b675f;
      --line: #e4ded2;
      --paper: #fbf9f4;
      --card: #ffffff;
      --gold: #8a6420;
      --green: #1f6b45;
      --green-bg: #e6f3eb;
      --red: #a12a2a;
      --red-bg: #fbeaea;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--paper);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC",
        "PingFang TC", "Microsoft JhengHei", sans-serif;
      line-height: 1.65;
      -webkit-text-size-adjust: 100%;
    }
    .wrap { max-width: 760px; margin: 0 auto; padding: 16px 14px 40px; }
    .hero { padding: 14px 4px 18px; border-bottom: 3px solid var(--gold); }
    .kicker { margin: 0 0 4px; color: var(--gold); font-size: 0.85rem; letter-spacing: 0.18em; }
    h1 { margin: 0 0 6px; font-size: 1.7rem; line-height: 1.3; }
    .meta { margin: 0; color: var(--muted); font-size: 0.95rem; }
    .sample {
      display: inline-block; margin: 10px 0 0; padding: 4px 10px;
      border: 1px dashed var(--gold); border-radius: 999px;
      color: var(--gold); font-size: 0.82rem;
    }
    .cell {
      margin: 14px 0; padding: 16px 16px 18px;
      background: var(--card); border: 1px solid var(--line); border-radius: 14px;
      box-shadow: 0 1px 0 rgba(0, 0, 0, 0.03);
    }
    .cell--red { border-color: #e5b4b4; background: #fffdfb; }
    .cell__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    h2 { margin: 0; font-size: 1.15rem; }
    .flag { flex: none; padding: 2px 9px; border-radius: 999px; font-size: 0.76rem; font-weight: 700; }
    .flag--green { color: var(--green); background: var(--green-bg); }
    .flag--red { color: var(--red); background: var(--red-bg); }
    .hint { margin: 8px 0 0; color: var(--red); font-size: 0.86rem; }
    .big { margin: 12px 0 0; font-size: 2rem; font-weight: 800; line-height: 1.2; }
    .muted { margin: 0; color: var(--muted); font-size: 0.86rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
    .chip {
      padding: 3px 10px; border: 1px solid var(--line); border-radius: 999px;
      background: #f7f4ec; font-size: 0.82rem;
    }
    .bars { list-style: none; margin: 16px 0 0; padding: 0; }
    .bars li {
      display: grid; grid-template-columns: 5.4em 1fr 3.2em;
      align-items: center; gap: 8px; margin: 8px 0;
    }
    .bar__label { font-size: 0.88rem; }
    .bar__track { height: 8px; border-radius: 999px; background: #eee8dc; overflow: hidden; }
    .bar__fill { display: block; height: 100%; border-radius: 999px; background: var(--gold); }
    .bar__value { text-align: right; color: var(--muted); font-size: 0.84rem; }
    .posts, .actions, .sources { margin: 12px 0 0; padding-left: 1.2em; }
    .posts { list-style: none; padding-left: 0; }
    .posts li { padding: 10px 0; border-top: 1px solid var(--line); }
    .posts li:first-child { border-top: 0; padding-top: 0; }
    .post__title { margin: 0; font-weight: 700; }
    .post__title a { color: var(--ink); text-decoration-color: var(--gold); }
    .post__meta { margin: 2px 0 0; color: var(--muted); font-size: 0.82rem; }
    .rate { display: grid; grid-template-columns: 5.2em 1fr auto; align-items: baseline; gap: 4px 10px; margin-top: 12px; }
    .rate__name { font-weight: 700; font-size: 0.9rem; }
    .rate__now { font-size: 1.45rem; font-weight: 800; }
    .rate__pct { font-size: 1.45rem; font-weight: 800; }
    .rate__prev { grid-column: 2 / -1; color: var(--muted); font-size: 0.82rem; }
    .na { margin: 12px 0 0; font-size: 2rem; font-weight: 800; color: var(--muted); }
    .note, .empty { margin: 10px 0 0; color: var(--muted); font-size: 0.86rem; }
    .sources li { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; border-top: 1px solid var(--line); }
    .sources li:first-child { border-top: 0; }
    .actions li { margin: 10px 0; }
    .action { margin: 0; font-weight: 700; }
    .who { margin: 2px 0 0; color: var(--muted); font-size: 0.82rem; }
    .foot { margin-top: 26px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: 0.78rem; }
    .foot p { margin: 4px 0; }
    @media (min-width: 640px) {
      .wrap { padding: 28px 24px 56px; }
      h1 { font-size: 2rem; }
      .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
      .cell { margin: 0; }
      .cell--wide { grid-column: 1 / -1; }
    }
    @media print {
      body { background: #fff; }
      .wrap { max-width: none; padding: 0; }
      .cell { break-inside: avoid; box-shadow: none; border: 1px solid #bbb; }
      .grid { display: block; }
      .cell { margin: 10px 0; }
      .post__title a { color: #000; }
      .post__title a::after { content: " (" attr(href) ")"; font-weight: 400; word-break: break-all; }
    }
`;

export function renderDeskPage(desk, options = {}) {
  const doc = isObject(desk) ? desk : {};
  // 命中禁字就丟錯、不產頁（gd-11）。錯字留給寫的人改，程式不改寫內容。
  assertDeskClean(doc);
  const validation = options.validation || validateDesk(doc);
  const statuses = new Map(validation.cells.map((cell) => [cell.key, cell.status]));
  const statusOf = (key) => statuses.get(key) || "red";

  const main = [
    cellShell("researched", statusOf("researched"), renderResearched(doc), true),
    cellShell("published", statusOf("published"), renderPublished(doc), true),
    cellShell("answers", statusOf("answers"), renderAnswers(doc)),
    cellShell("inquiries", statusOf("inquiries"), renderInquiries(doc)),
    cellShell("next", statusOf("next"), renderNext(doc), true),
  ].join("\n    ");

  const t = isObject(doc.tenant) ? doc.tenant : {};
  const name = isText(t.name) ? t.name : "店家工作台";

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${escapeHtml(name)}｜每週工作台</title>
  <style>${STYLE}  </style>
</head>
<body>
  <div class="wrap">
    ${renderHeader(doc)}
    <main class="grid">
    ${main}
    </main>
    ${renderFooter(doc)}
  </div>
</body>
</html>
`;
}
