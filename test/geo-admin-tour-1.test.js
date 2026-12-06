import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const html = readFileSync(resolve(ROOT, "admin/index.html"), "utf8");
const adminJs = readFileSync(resolve(ROOT, "admin/admin.js"), "utf8");
const adminCss = readFileSync(resolve(ROOT, "admin/admin.css"), "utf8");

const TOUR_START = "/* GEO-ADMIN-TOUR-START */";
const TOUR_END = "/* GEO-ADMIN-TOUR-END */";

function extractTourBlock() {
  const start = adminJs.indexOf(TOUR_START);
  const end = adminJs.indexOf(TOUR_END);
  assert.ok(start >= 0, "admin.js 應有教學區塊起點標記");
  assert.ok(end > start, "admin.js 應有教學區塊終點標記");
  return adminJs.slice(start, end + TOUR_END.length);
}

/**
 * 在最小沙箱載入教學區塊，只取純邏輯（步驟資料與儲存函式）。
 * 不模擬完整後台 DOM，避免測試耦合其他功能。
 */
function loadTour({ storageThrows = false, partner = false } = {}) {
  const store = new Map();
  const localStorage = storageThrows
    ? {
        getItem() {
          throw new Error("storage blocked");
        },
        setItem() {
          throw new Error("storage blocked");
        },
      }
    : {
        getItem(key) {
          return store.has(key) ? store.get(key) : null;
        },
        setItem(key, value) {
          store.set(key, String(value));
        },
      };

  const classList = {
    contains(name) {
      return partner && name === "role-partner";
    },
  };

  const sandbox = {
    window: { localStorage },
    document: {
      body: { classList },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${extractTourBlock()}
;globalThis.__tour = {
  steps: GEO_TOUR_STEPS,
  storageKey: GEO_TOUR_STORAGE_KEY,
  get: geoAdminTourStorageGet,
  set: geoAdminTourStorageSet,
  visible: geoAdminTourVisibleSteps,
};`,
    sandbox
  );
  return sandbox.__tour;
}

function navButtonHtml(tab) {
  const marker = `data-tab="${tab}"`;
  const start = html.indexOf(marker);
  assert.ok(start >= 0, `index.html 底部應有 data-tab="${tab}" 按鈕`);
  const end = html.indexOf("</button>", start);
  return html.slice(start, end);
}

function cssRule(selector) {
  const start = adminCss.indexOf(`${selector} {`);
  assert.ok(start >= 0, `admin.css 應有 ${selector} 規則`);
  const end = adminCss.indexOf("}", start);
  return adminCss.slice(start, end);
}

/** 取某個選擇區塊的宣告內容（不含選擇器與大括號）。 */
function ruleBody(source, selector) {
  const start = source.indexOf(`${selector} {`);
  if (start < 0) return null;
  const end = source.indexOf("}", start);
  return source.slice(start + selector.length + 2, end);
}

/** 找 max-width 媒體查詢中含有 needle 的那一段內容。 */
function findMediaBlock(maxWidth, needle = ".geo-tour") {
  const marker = `@media (max-width: ${maxWidth}px)`;
  let idx = adminCss.indexOf(marker);
  while (idx >= 0) {
    const open = adminCss.indexOf("{", idx);
    let depth = 0;
    let end = open;
    for (; end < adminCss.length; end += 1) {
      if (adminCss[end] === "{") depth += 1;
      else if (adminCss[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const block = adminCss.slice(open + 1, end);
    if (block.includes(needle)) return block;
    idx = adminCss.indexOf(marker, idx + marker.length);
  }
  return null;
}

function declaredPx(source, selector, prop) {
  const body = ruleBody(source, selector);
  if (body === null) return null;
  const match = body.match(new RegExp(`${prop}:\\s*([\\d.]+)px`));
  return match ? Number(match[1]) : null;
}

test("教學共 6 步，標題與 data-tab 依序對應底部 6 個分頁", () => {
  const tour = loadTour();
  assert.equal(tour.steps.length, 6);

  const expected = [
    { tab: "overview", label: "總覽" },
    { tab: "leads", label: "Email名單" },
    { tab: "audit", label: "手機健檢/PK" },
    { tab: "posts", label: "官網貼文" },
    { tab: "points", label: "靈感點/VIP" },
    { tab: "reports", label: "報告設定" },
  ];

  assert.deepEqual(
    Array.from(tour.steps, (step) => step.tab),
    expected.map((item) => item.tab)
  );

  for (const [index, step] of tour.steps.entries()) {
    assert.equal(typeof step.title, "string");
    assert.ok(step.title.length >= 6, `第 ${index + 1} 步要有白話標題`);
    const body = Array.isArray(step.body) ? step.body.join("") : String(step.body || "");
    assert.ok(body.length >= 40, `第 ${index + 1} 步要有足夠說明`);
    assert.equal(step.label, expected[index].label);
    assert.ok(
      navButtonHtml(step.tab).includes(`<span>${expected[index].label}</span>`),
      `第 ${index + 1} 步標籤要對應底部按鈕文字`
    );
  }
});

test("右上角有「❓ 教學」按鈕，且有教學卡片容器", () => {
  assert.match(html, /id="tour-open-btn"/);
  assert.match(html, /❓\s*教學/);
  assert.match(html, /id="geo-tour"/);
  assert.match(html, /id="geo-tour-title"/);
  assert.match(html, /id="geo-tour-body"/);
  assert.match(html, /id="geo-tour-prev"/);
  assert.match(html, /id="geo-tour-next"/);
  assert.match(html, /id="geo-tour-skip"/);
});

test("localStorage 被封鎖時，讀寫都不丟錯", () => {
  const tour = loadTour({ storageThrows: true });
  assert.equal(tour.get(tour.storageKey), null);
  assert.doesNotThrow(() => tour.set(tour.storageKey, "1"));
});

test("第一次登入會自動開啟教學，看過後不再自動跳", () => {
  assert.match(adminJs, /function geoAdminTourMaybeAutoStart\(/);
  assert.match(adminJs, /geoAdminTourSeenV1/);
  assert.match(
    adminJs,
    /function showAppView\(\)[\s\S]{0,800}geoAdminTourMaybeAutoStart\(\)/,
    "登入顯示主畫面後應嘗試自動開啟教學"
  );
  assert.match(
    adminJs,
    /function geoAdminTourClose\([\s\S]{0,900}geoAdminTourStorageSet\(/,
    "關閉或跳過教學時要記住已看過"
  );
});

test("夥伴身分只顯示看得到的健檢分頁步驟", () => {
  const partnerTour = loadTour({ partner: true });
  assert.deepEqual(
    Array.from(partnerTour.visible(), (step) => step.tab),
    ["audit"]
  );
  const adminTour = loadTour();
  assert.equal(adminTour.visible().length, 6);
});

test("靈感點步驟說明怎麼發體驗券、在哪看誰用了", () => {
  const points = loadTour().steps.find((step) => step.tab === "points");
  const text = Array.isArray(points.body) ? points.body.join("") : String(points.body);
  assert.match(text, /體驗券/);
  assert.match(text, /複製/);
  assert.match(text, /最近發出的體驗券/);
  assert.match(text, /已核銷/);
});

test("教學文字不出現「優惠、折扣、限時」", () => {
  const allText = loadTour()
    .steps.map((step) => [step.title, step.label, ...(Array.isArray(step.body) ? step.body : [step.body])].join(""))
    .join("");
  assert.doesNotMatch(allText, /優惠|折扣|限時/);
});

test("教學卡片字級至少 18px、按鈕至少 56px 高", () => {
  const bodyRule = cssRule(".geo-tour-body p");
  const bodySize = Number((bodyRule.match(/font-size:\s*([\d.]+)px/) || [])[1]);
  assert.ok(bodySize >= 18, `教學內文字級應 >= 18px，實際 ${bodySize}px`);

  const btnRule = cssRule(".geo-tour-btn");
  const btnHeight = Number((btnRule.match(/min-height:\s*([\d.]+)px/) || [])[1]);
  assert.ok(btnHeight >= 56, `教學按鈕高度應 >= 56px，實際 ${btnHeight}px`);
});

test("教學卡內所有字（步驟計數、標題、內文、按鈕）都至少 18px", () => {
  const targets = [".geo-tour-step-count", ".geo-tour-title", ".geo-tour-body p", ".geo-tour-btn"];
  for (const selector of targets) {
    const size = declaredPx(adminCss, selector, "font-size");
    assert.ok(size !== null, `admin.css 應有 ${selector} 的 font-size`);
    assert.ok(size >= 18, `${selector} 字級應 >= 18px，實際 ${size}px`);
  }
});

test("手機媒體查詢（≤420px）教學卡字級仍全部 ≥18px（不再降到 17px）", () => {
  const mobile = findMediaBlock(420);
  assert.ok(mobile, "admin.css 應有 max-width:420px 的教學媒體查詢");
  const targets = [".geo-tour-step-count", ".geo-tour-title", ".geo-tour-body p", ".geo-tour-btn"];
  for (const selector of targets) {
    // 媒體查詢沒重寫就沿用基礎規則，所以取兩邊較「小」的那個值來檢查。
    const baseSize = declaredPx(adminCss, selector, "font-size");
    const mobileSize = declaredPx(mobile, selector, "font-size");
    const effective = mobileSize === null ? baseSize : mobileSize;
    assert.ok(effective !== null, `${selector} 應有字級（基礎或手機）`);
    assert.ok(effective >= 18, `${selector} 手機實際字級應 >= 18px，實際 ${effective}px`);
  }
});

test("第 3 步照真實流程：先搜尋對手、帶入對比，最後才填客戶網址按開始健檢", () => {
  const audit = loadTour().steps.find((step) => step.tab === "audit");
  const text = audit.body.join("");
  assert.match(text, /搜尋對手/, "要叫使用者先按「搜尋對手」");
  assert.match(text, /帶入健檢／比對/);
  assert.match(text, /客戶網站網址（必填）/, "要說清楚客戶網址填在哪個欄位");
  assert.match(text, /開始雲端健檢並產出簡報/, "站長畫面的按鈕名稱");
  assert.doesNotMatch(text, /一次比較自己和對手/, "「帶入健檢／比對」只會檢測勾選的同業，不會檢測自己");

  const order = ["搜尋對手", "帶入健檢／比對", "客戶網站網址（必填）", "開始雲端健檢並產出簡報"].map(
    (keyword) => text.indexOf(keyword)
  );
  for (let i = 0; i < order.length; i += 1) {
    assert.ok(order[i] >= 0, `第 3 步缺少「${["搜尋對手", "帶入健檢／比對", "客戶網站網址（必填）", "開始雲端健檢並產出簡報"][i]}」`);
  }
  assert.deepEqual([...order].sort((a, b) => a - b), order, "第 3 步的順序要跟畫面操作一致");
});

test("夥伴版教學講的按鈕名稱，和夥伴畫面上的按鈕一致", () => {
  const partnerStep = loadTour({ partner: true }).visible()[0];
  const partnerText = (partnerStep.partnerBody || partnerStep.body).join("");
  const screenButton = adminJs.match(/els\.auditSubmit\.textContent = "(開始 10 秒健檢並產出簡報)"/);
  assert.ok(screenButton, "admin.js 夥伴模式應把送出鈕改成「開始 10 秒健檢並產出簡報」");
  assert.ok(
    partnerText.includes(screenButton[1]),
    `夥伴教學要講畫面上的「${screenButton[1]}」，實際：${partnerText.slice(0, 60)}…`
  );
  assert.doesNotMatch(partnerText, /開始雲端健檢並產出簡報/, "夥伴畫面沒有「開始雲端健檢並產出簡報」這顆按鈕");
});

test("第 4 步手機單欄寫「下方」，不再叫使用者看右邊", () => {
  const posts = loadTour().steps.find((step) => step.tab === "posts");
  const text = posts.body.join("");
  assert.match(text, /下方/, "手機是單欄，預覽在按鈕下方");
  assert.doesNotMatch(text, /右邊會即時預覽|先看右邊預覽/);
});

test("360px 寬時「❓ 教學」按鈕不會蓋住頂列標題", () => {
  // 1) 標題必須可縮且裁切，文字再長也只能出現省略號，不會畫到按鈕區。
  const titles = ruleBody(adminCss, ".topbar-titles");
  const name = ruleBody(adminCss, ".topbar-name");
  assert.ok(titles && name, "admin.css 應有 .topbar-titles 與 .topbar-name 規則");
  assert.match(titles, /min-width:\s*0/, "標題容器要能縮");
  assert.match(name, /min-width:\s*0/, "標題要能縮到比文字更窄");
  assert.match(name, /overflow:\s*hidden/, "標題超出時要裁切，不可溢出到按鈕");
  assert.match(name, /text-overflow:\s*ellipsis/, "標題超出時顯示省略號");

  // 2) 算術檢查（360px，取最保守的固定寬度）：扣掉內距、圖示、右側三顆按鈕後，
  //    標題至少還有 48px；不足的部分由省略號吸收，不會與按鈕重疊。
  const horizontalPadding = 16 * 2;
  const brandToActionsGap = 10;
  const brandIcon = 30 + 10; // icon.svg 30px + gap
  const tourButton = 14 * 5 + 24 + 2; // 5 個字元（含空白）＋左右內距＋邊框
  const refreshButton = 38;
  const logoutButton = 13 * 2 + 24 + 2;
  const actionGaps = 8 * 2;
  const actionsWidth = tourButton + refreshButton + logoutButton + actionGaps;
  const titleRoom = 360 - horizontalPadding - brandToActionsGap - brandIcon - actionsWidth;

  assert.ok(titleRoom > 0, `360px 時按鈕區已吃掉整個標題空間（剩 ${titleRoom}px）`);
  assert.ok(titleRoom >= 48, `360px 時標題可用寬應 >= 48px，實際 ${titleRoom}px`);
});

