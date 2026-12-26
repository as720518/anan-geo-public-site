/**
 * 靈感點錢包前端（wallet-v1）
 * - 身分：信箱驗證碼登入後，伺服器發 HttpOnly cookie；本檔不碰會話內容
 * - 換券只送「品項」與「這一次按鈕的識別鍵」；同一次操作重送用同一把鍵，所以連按不會重複扣點
 * - 畫面一律用 textContent 組，不把伺服器文字當網頁語法
 */
(function () {
  "use strict";

  var API = "/api/wallet";
  var state = {
    email: "",
    busy: false,
    view: null,
    pendingKeys: {}, // 品項 → 這一次操作的識別鍵（成功或確定失敗才丟掉）
    confirmSku: "",
    entryCode: readEntryCode(), // 網址 ?voucher= 帶來的券號（只放記憶體，不存瀏覽器儲存區）
    wantEntry: false,
    back: readBackTarget(), // 網址 ?from= 帶來的「從哪裡來」（只放記憶體，登入前後不會掉）
    backTimer: 0,
    unsure: {}, // 品項或券號 → 送出過但不知道有沒有成功（成功才丟掉）
    tab: "shop", // 商店頁現在看哪一頁：shop、mine、ledger
    filter: "", // 商店分類；空的是全部
    shareToken: 0, // geo-share-1：這一次讀推薦連結的編號
    shareFor: "", // 推薦連結讀的是誰的（同一個人只讀一次）
    shareWatch: null,
    shareRef: "", // 畫面上這兩條連結帶的碼
    shareButtons: [], // 兩條連結的按鈕，回到這一頁確認是誰之前先停用
    shareLanding: false, // 從分享面板按登入過來，還在等連結排好位置
    doneToken: 0, // 目前結果畫面的編號，避免晚到的資料改到別張結果
  };

  // voucher-hub-1：各產品的「兌換體驗券」入口都連到這頁；網址可帶 ?voucher=券號
  function readEntryCode() {
    try {
      var raw = new URL(window.location.href).searchParams.get("voucher") || "";
      raw = raw.trim().toUpperCase().replace(/\s+/g, "");
      return /^VIP-?[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(raw) ? raw : "";
    } catch (e) {
      return "";
    }
  }

  // 下一步連結只放行自家做歌頁、名片與 LINE（結尾的斜線不能省，少了會放行相似網域）
  var NEXT_URL_PREFIXES = ["https://www.cccnan.art/", "https://card.anangeo.com/", "https://line.me/"];

  function safeNextUrl(url) {
    var text = String(url || "");
    for (var i = 0; i < NEXT_URL_PREFIXES.length; i += 1) {
      if (text.indexOf(NEXT_URL_PREFIXES[i]) === 0) return text;
    }
    return "";
  }

  // ps-01
  // ---------- 回去的按鈕 ----------
  // ?from= 只收下面這幾個固定代號，要去的網址全部寫死在這裡；網址上帶來的任何網址一概不看（防釣魚轉址）。
  function readBackTarget() {
    var fallback = { from: "", label: "完成", contact: "@954pwtpz" };
    try {
      var sp = new URL(window.location.href).searchParams;
      var froms = sp.getAll("from");
      if (froms.length !== 1) return fallback;
      switch (froms[0]) {
        case "namecard": {
          // 與名片程式同規則：小寫英數與 -，頭尾不能是 -，最多 24 字
          var cards = sp.getAll("card");
          var card = cards.length === 1 ? cards[0].toLowerCase() : "";
          if (!/^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])?$/.test(card)) return fallback;
          return {
            from: "namecard",
            label: "回到名片",
            contact: fallback.contact,
            url: "https://card.anangeo.com/c/" + card,
            lineUrl: "https://liff.line.me/2012818374-2qQkocoO/c/" + card,
          };
        }
        case "line_menu":
          return { from: "line_menu", label: "完成，回到 LINE", contact: fallback.contact };
        case "music_line":
          return { from: "music_line", label: "完成，回到 LINE", contact: "@250ruauk" };
        case "song":
          return { from: "song", label: "回到我的歌", contact: "@250ruauk", url: "https://www.cccnan.art/work/song/my/" };
        case "geo":
          return { from: "geo", label: "回到 GEO", contact: fallback.contact, url: "https://anangeo.com/" };
        default:
          return fallback;
      }
    } catch (e) {
      return fallback;
    }
  }

  function isLineBrowser() {
    return /\bLine\//.test(String((window.navigator && window.navigator.userAgent) || ""));
  }

  function isInLiff() {
    try {
      return Boolean(window.liff && typeof window.liff.isInClient === "function" && window.liff.isInClient() === true);
    } catch (e) {
      return false;
    }
  }

  function showClosePanel(show) {
    $("close-text").textContent = isLineBrowser() ? "按右上角 ✕ 就會回到 LINE。" : "直接關掉這個分頁就好。";
    if (show) closeDone();
    $("close-panel").hidden = !show;
    if (show) $("btn-close-dismiss").focus();
  }

  function goBack() {
    if (state.busy) return;
    var target = state.back;
    // 從名片、歌、官網來：一律導回固定網址，不呼叫關閉（名片 LIFF 可能被一起關掉）
    if (target.url) {
      window.location.assign(target.lineUrl && (isInLiff() || isLineBrowser()) ? target.lineUrl : target.url);
      return;
    }
    if (isInLiff()) {
      try {
        window.liff.closeWindow();
        return;
      } catch (e) {
        // 關不掉就走下面的退路
      }
    }
    if (window.history.length > 1) {
      clearTimeout(state.backTimer);
      // 有些瀏覽器退不動也不會說，等一下還在就給說明，不讓人按了沒反應
      state.backTimer = setTimeout(function () {
        showClosePanel(true);
      }, 1200);
      window.history.back();
      return;
    }
    showClosePanel(true);
  }

  function setupBack() {
    $("btn-back").textContent = state.back.label;
    $("btn-back").addEventListener("click", goBack);
    $("btn-close-dismiss").addEventListener("click", function () {
      showClosePanel(false);
      $("btn-back").focus();
    });
    // 真的離開了就取消提示；之後按上一頁回來時也不會突然跳出「可以關掉」
    window.addEventListener("pagehide", function () {
      clearTimeout(state.backTimer);
      $("close-panel").hidden = true;
      if (!state.busy) closeDone(); // 按上一頁回來不會再跳一次結果畫面
    });
    var contact = $("contact-link");
    contact.href = "https://line.me/R/ti/p/" + state.back.contact;
    contact.textContent = "LINE " + state.back.contact;
    $("link-items").addEventListener("click", function () {
      setTab("shop");
      $("h-items").scrollIntoView({ behavior: "smooth" });
    });
  }
  // ps-01 end

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  // stay：只換字，不把畫面捲到提示那裡
  function showNotice(text, kind, stay) {
    var box = $("notice");
    if (!text) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    box.className = "notice" + (kind === "error" ? " notice-error" : kind === "ok" ? " notice-ok" : "");
    box.textContent = text;
    box.hidden = false;
    if (!stay && typeof box.scrollIntoView === "function") {
      box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function showView(name) {
    $("view-loading").hidden = name !== "loading";
    $("view-login").hidden = name !== "login";
    $("view-wallet").hidden = name !== "wallet";
  }

  function fmtDate(sec) {
    if (!sec) return "";
    try {
      return new Date(sec * 1000).toLocaleDateString("zh-TW", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch (e) {
      return new Date(sec * 1000).toISOString().slice(0, 10);
    }
  }

  function makeKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    var out = "";
    for (var i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  }

  function api(path, method, body) {
    var opts = {
      method: method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    };
    if (method !== "GET") {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body || {});
    }
    return fetch(API + path, opts)
      .then(function (resp) {
        return resp
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            return { status: resp.status, data: data || {} };
          });
      })
      .catch(function () {
        return { status: 0, data: { ok: false, code: "NETWORK", error: "網路不穩，請再試一次。" } };
      });
  }

  function setBusy(busy) {
    state.busy = busy;
    var buttons = document.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i += 1) {
      if (busy) {
        buttons[i].setAttribute("data-was-disabled", buttons[i].disabled ? "1" : "0");
        buttons[i].disabled = true;
      } else if (buttons[i].hasAttribute("data-was-disabled")) {
        buttons[i].disabled = buttons[i].getAttribute("data-was-disabled") === "1";
        buttons[i].removeAttribute("data-was-disabled");
      }
    }
  }

  // ---------- 畫面 ----------

  function renderExpiring(expiring) {
    var box = $("expiring");
    var list = $("expiring-list");
    clear(list);
    var lots = (expiring && expiring.lots) || [];
    var soon = Number((expiring && expiring.soon_points) || 0);
    var days = Number((expiring && expiring.soon_days) || 30);
    box.className = "expiring" + (soon > 0 ? " is-soon" : "");
    if (soon > 0) {
      $("expiring-title").textContent = "即將到期：" + soon + " 點";
      $("expiring-text").textContent = days + " 天內會到期，記得先用掉。";
    } else if (lots.length > 0) {
      $("expiring-title").textContent = "即將到期：目前沒有";
      $("expiring-text").textContent = "有期限的回饋點如下，到期日前要用完。";
    } else {
      $("expiring-title").textContent = "即將到期：目前沒有";
      $("expiring-text").textContent = "你的點數現在都沒有到期日。";
    }
    lots.forEach(function (lot) {
      var li = el("li");
      li.appendChild(el("span", "", lot.remaining_points + " 點"));
      li.appendChild(el("span", "muted", fmtDate(lot.expires_at) + " 到期"));
      list.appendChild(li);
    });
  }

  function renderItems(view) {
    var box = $("items");
    clear(box);
    var total = Number(view.balance.free_points || 0) + Number(view.balance.paid_points || 0);
    (view.items || []).forEach(function (item) {
      var card = el("div", "item");
      var head = el("div", "item-head");
      head.appendChild(el("span", "item-name", item.name));
      head.appendChild(el("span", "item-cost", item.cost + " 點"));
      card.appendChild(head);
      card.appendChild(el("p", "item-how", item.how_to_use));

      if (state.confirmSku === item.sku_code) {
        var confirmBox = el("div", "confirm-box");
        confirmBox.appendChild(el("p", "", "確定用 " + item.cost + " 點換這張券嗎？換了不能退回點數。"));
        var yes = el("button", "btn btn-primary", "確定，用 " + item.cost + " 點換");
        yes.type = "button";
        yes.addEventListener("click", function () {
          doRedeem(item);
        });
        var no = el("button", "btn btn-ghost", "先不要");
        no.type = "button";
        no.addEventListener("click", function () {
          state.confirmSku = "";
          renderItems(state.view);
        });
        confirmBox.appendChild(yes);
        confirmBox.appendChild(no);
        card.appendChild(confirmBox);
      } else {
        var enough = total >= item.cost;
        var btn = el("button", "btn " + (enough ? "btn-primary" : "btn-ghost"), enough ? "用 " + item.cost + " 點換" : "還差 " + (item.cost - total) + " 點");
        btn.type = "button";
        btn.disabled = !enough;
        btn.addEventListener("click", function () {
          showNotice("");
          state.confirmSku = item.sku_code;
          renderItems(state.view);
        });
        card.appendChild(btn);
      }
      box.appendChild(card);
    });
    if (!view.items || view.items.length === 0) {
      box.appendChild(el("p", "muted", "目前沒有可以換的項目。"));
    }
  }

  // ps-05
  // ---------- 點數商店 ----------
  // 名稱、價格、夠不夠、換完剩幾點全部照伺服器給的畫；這裡只決定怎麼排、哪一種卡。
  // 「帶你去用」伺服器只給固定代號，網址寫死在這裡；不認得的代號就沒有連結。
  var GO_URLS = {
    song_my: "https://www.cccnan.art/work/song/my/",
    geo_check: "https://anangeo.com/#live-check",
    geo_line: "https://line.me/R/oaMessage/" + encodeURIComponent("@954pwtpz") + "/?" + encodeURIComponent("我的點數"),
  };
  var TAB_NAMES = { song: "歌", namecard: "名片", secretary: "小秘書" };
  var BASE_TABS = ["song", "namecard", "geo"];

  function own(map, key) {
    return typeof key === "string" && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : "";
  }

  function shopList() {
    return state.view && Array.isArray(state.view.shop) ? state.view.shop : null;
  }

  function setTab(name) {
    state.tab = name;
    $("view-wallet").setAttribute("data-tab", name);
    ["shop", "mine", "ledger"].forEach(function (t) {
      $("tab-" + t).setAttribute("aria-pressed", String(t === name));
    });
    openPage(name);
  }

  function openDialog(dlg) {
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");
  }

  function closeDialog(dlg) {
    if (typeof dlg.close === "function") dlg.close();
    else dlg.removeAttribute("open");
  }

  function closeSheet() {
    var dlg = state.sheet;
    if (!dlg) return;
    state.sheet = null;
    closeDialog(dlg);
    $("items").removeChild(dlg);
  }

  // 回饋點、創作點各幾點；只有回饋點時就只寫一個數字
  function shortBalance(balance) {
    return balance.paid_points ? leftText(balance) : " " + balance.free_points + " 點";
  }

  function costText(item) {
    if (item.cost !== null) return item.cost + " 點";
    return item.cost_max ? item.cost_min + "～" + item.cost_max + " 點" : item.cost_min + " 點起";
  }

  // 「某處「我的點數」」這種寫法，按鈕上只寫引號前面的地方；英文旁邊空一格
  function goLabel(item) {
    var place = item.where_to_use.split("「")[0].trim();
    if (!place) return "去用 " + costText(item) + "換";
    return "去" + (/^[\x21-\x7e]/.test(place) ? " " : "") + place + (/[\x21-\x7e]$/.test(place) ? " " : "") + "用 " + costText(item) + "換";
  }

  function addEarn(card, item) {
    var have = Math.max(0, item.cost_min - item.short_by);
    var bar = el("progress");
    bar.max = item.cost_min;
    bar.value = have;
    bar.setAttribute("aria-label", "已經有 " + have + " 點，要 " + item.cost_min + " 點");
    card.appendChild(bar);
    card.appendChild(el("p", "shop-short", "還差 " + item.short_by + " 點"));
    var btn = el("button", "btn btn-ghost", "看怎麼拿點");
    btn.type = "button";
    btn.addEventListener("click", function () {
      if (state.busy) return;
      openDialog($("earn-panel"));
      $("earn-title").focus();
    });
    card.appendChild(btn);
  }

  function buildShopCard(item) {
    var card = el("div", "shop-card is-" + item.mode);
    var head = el("div", "shop-head");
    head.appendChild(el("span", "shop-icon icon-" + String(item.icon).replace(/[^a-z0-9_-]/g, "")));
    head.appendChild(el("span", "shop-name", item.name));
    head.appendChild(el("span", "shop-cost", costText(item)));
    card.appendChild(head);
    card.appendChild(el("p", "", item.plain_desc));

    if (item.mode === "soon") {
      var soon = el("button", "btn btn-soon", "即將開放");
      soon.type = "button";
      soon.disabled = true;
      card.appendChild(soon);
      return card;
    }
    card.appendChild(el("p", "shop-note", "在哪裡用：" + item.where_to_use));
    // 馬上換的注意事項寫在確認卡；其他兩種沒有確認卡，直接寫在卡片上
    if (item.mode !== "voucher") {
      item.confirm_notes.forEach(function (note) {
        card.appendChild(el("p", "shop-note", note));
      });
    }
    if (item.mode === "info") return card;

    if (item.blocked_reason === "insufficient_points") {
      addEarn(card, item);
      return card;
    }
    if (item.blocked_reason === "account_frozen") {
      card.appendChild(el("p", "shop-short", "這個帳戶現在不能用點數，請加 LINE " + state.back.contact + " 找阿男。"));
      return card;
    }
    if (item.blocked_reason !== null || item.cost === null || !item.after_balance) {
      card.appendChild(el("p", "shop-short", "現在不能換。"));
      return card;
    }
    card.appendChild(el("p", "shop-after", "你有" + shortBalance(state.view.balance) + "，換完剩" + shortBalance(item.after_balance)));
    if (item.mode === "voucher") {
      var btn = el("button", "btn btn-primary", "用 " + costText(item) + "換");
      btn.type = "button";
      btn.addEventListener("click", function () {
        if (!state.busy) openSheet(item);
      });
      card.appendChild(btn);
      return card;
    }
    var url = own(GO_URLS, item.go_target);
    if (url) {
      var link = el("a", "btn btn-ghost", goLabel(item));
      link.href = url;
      link.rel = "noopener";
      card.appendChild(link);
    }
    return card;
  }

  // 確認卡：從底部升起；原生對話框會擋住後面，不會誤按到別的卡
  function openSheet(item) {
    closeSheet();
    showNotice("");
    var dlg = el("dialog", "sheet");
    var title = el("h2", "", "用 " + costText(item) + "換「" + item.name + "」");
    title.id = "sheet-title";
    title.setAttribute("tabindex", "-1");
    dlg.setAttribute("aria-labelledby", "sheet-title");
    dlg.appendChild(title);
    var line = function (text, cls) {
      dlg.appendChild(el("p", cls || "", text));
    };
    if (state.unsure[item.sku_code]) {
      line("上一筆還不確定有沒有換好。按「確定換」會接著確認同一筆，最多只扣一次。", "sheet-warn");
    } else {
      var same = (state.view.vouchers || []).filter(function (v) {
        return v.sku_code === item.sku_code && v.status === "active";
      }).length;
      if (same) line("你還有 " + same + " 張沒用，要再換一張嗎？", "sheet-warn");
      var now = state.view.balance;
      var spend = [];
      if (now.free_points !== item.after_balance.free_points) spend.push("回饋點 " + (now.free_points - item.after_balance.free_points));
      if (now.paid_points !== item.after_balance.paid_points) spend.push("創作點 " + (now.paid_points - item.after_balance.paid_points));
      line("扣：" + spend.join("、"));
      line("換完剩：" + leftText(item.after_balance));
    }
    line("在哪裡用：" + item.where_to_use);
    if (item.valid_days) line(fmtDate(nowSec() + item.valid_days * 86400) + " 前用完。");
    item.confirm_notes.forEach(function (note) {
      line(note);
    });
    var actions = el("div", "sheet-actions");
    var no = el("button", "btn btn-ghost", "再想想");
    no.type = "button";
    no.addEventListener("click", function () {
      if (!state.busy) closeSheet();
    });
    var yes = el("button", "btn btn-primary", "確定換");
    yes.type = "button";
    yes.addEventListener("click", function () {
      if (state.busy) return;
      yes.textContent = "處理中…";
      doRedeem(item);
    });
    actions.appendChild(no);
    actions.appendChild(yes);
    dlg.appendChild(actions);
    dlg.addEventListener("cancel", function (ev) {
      ev.preventDefault();
      if (!state.busy) closeSheet();
    });
    // 有些手機的返回鍵會直接關掉對話框；畫面跟著收乾淨，送出中的那一筆照常等結果
    dlg.addEventListener("close", function () {
      if (state.sheet === dlg) closeSheet();
    });
    $("items").appendChild(dlg);
    state.sheet = dlg;
    openDialog(dlg);
    // 從頭看起（不然會自動停在最下面的按鈕，字大時看不到扣幾點）
    title.focus();
    dlg.scrollTop = 0;
  }

  function renderShop(view) {
    closeSheet();
    $("bar-free").textContent = String(view.balance.free_points);
    $("bar-paid").textContent = String(view.balance.paid_points);
    var soon = view.expiring && view.expiring.soon_notice;
    $("bar-expiring").textContent = (soon && soon.text) || "";
    $("bar-expiring").hidden = !(soon && soon.text);

    var list = view.shop;
    var tabs = BASE_TABS.slice();
    list.forEach(function (item) {
      if (item.tab && tabs.indexOf(item.tab) < 0) tabs.push(item.tab);
    });
    if (tabs.indexOf(state.filter) < 0) state.filter = "";
    var filters = $("shop-filters");
    clear(filters);
    [""].concat(tabs).forEach(function (code) {
      var btn = el("button", "", code ? own(TAB_NAMES, code) || code.toUpperCase() : "全部");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(code === state.filter));
      btn.addEventListener("click", function () {
        if (state.busy) return;
        state.filter = code;
        renderShop(state.view);
        $("shop-filters").children[[""].concat(tabs).indexOf(code)].focus();
      });
      filters.appendChild(btn);
    });

    var box = $("items");
    clear(box);
    var shown = list.filter(function (item) {
      return (!state.filter || item.tab === state.filter) && /^(voucher|go|info|soon)$/.test(item.mode);
    });
    shown.forEach(function (item) {
      box.appendChild(buildShopCard(item));
    });
    if (!shown.length) box.appendChild(el("p", "muted", "這一類還沒有可以換的項目，先看看別的。"));
  }

  // 伺服器有給 shop 才換成商店頁；沒給就是舊畫面
  function renderItemsOrShop(view) {
    var on = Boolean(shopList());
    $("view-wallet").className = on ? "is-shop" : "";
    ["shop-bar", "shop-tabs", "shop-filters"].forEach(function (id) {
      $(id).hidden = !on;
    });
    if (!on) {
      closeSheet();
      renderItems(view);
      return;
    }
    if (!state.shopReady) {
      state.shopReady = true;
      $("h-items").textContent = "點數商店";
      $("h-entry").textContent = "有券號？";
      $("h-vouchers").textContent = "我換到的";
      $("shop-entry-slot").appendChild($("voucher"));
    }
    setTab(state.tab);
    renderShop(view);
  }

  function setupShop() {
    ["shop", "mine", "ledger"].forEach(function (name) {
      $("tab-" + name).addEventListener("click", function () {
        setTab(name);
      });
    });
    $("bar-detail").addEventListener("click", function () {
      setTab("ledger");
      $("h-ledger").scrollIntoView({ behavior: "smooth" });
    });
    $("btn-earn-close").addEventListener("click", function () {
      closeDialog($("earn-panel"));
    });
  }
  // ps-05 end

  var STATUS_TEXT = { active: "可以用", redeemed: "已使用", expired: "已過期", revoked: "已作廢" };

  function copyText(text, btn, onFail) {
    var fail = onFail || function () {
      showNotice("複製沒成功，請長按券號自己複製。", "error");
    };
    var done = function () {
      var old = btn.textContent;
      btn.textContent = "已複製";
      setTimeout(function () {
        btn.textContent = old;
      }, 1800);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(done, fail);
    } else {
      fail();
    }
  }

  function renderVouchers(view) {
    var box = $("vouchers");
    clear(box);
    if (shopList()) return; // 商店打開時由 ps-06 的「我換到的」畫
    var list = view.vouchers || [];
    if (list.length === 0) {
      box.appendChild(el("p", "muted", "還沒有換過券。"));
      return;
    }
    list.forEach(function (v) {
      var usable = v.status === "active";
      var card = el("div", "voucher" + (usable ? "" : " is-done"));
      var head = el("div", "item-head");
      head.appendChild(el("span", "item-name", v.name));
      head.appendChild(el("span", "chip" + (usable ? " chip-ok" : ""), STATUS_TEXT[v.status] || v.status));
      card.appendChild(head);
      if (!v.code) {
        card.appendChild(el("p", "voucher-meta", "券號暫時無法顯示，請加 LINE " + state.back.contact + " 找阿男。"));
        box.appendChild(card);
        return;
      }
      card.appendChild(el("div", "voucher-code", v.code));
      if (usable) {
        card.appendChild(el("p", "voucher-meta", "請在 " + fmtDate(v.expires_at) + " 前使用。"));
        card.appendChild(el("p", "voucher-meta", v.how_to_use));
        var copyBtn = el("button", "btn btn-ghost", "複製券號");
        copyBtn.type = "button";
        copyBtn.addEventListener("click", function () {
          copyText(v.code, copyBtn);
        });
        card.appendChild(copyBtn);
      } else {
        card.appendChild(el("p", "voucher-meta", fmtDate(v.exchanged_at) + " 用 " + v.points_spent + " 點換的"));
      }
      box.appendChild(card);
    });
  }

  function deltaText(n) {
    return (n > 0 ? "+" : "−") + Math.abs(n);
  }

  function renderLedger(view) {
    var list = $("ledger");
    clear(list);
    if (shopList()) return; // 商店打開時由 ps-06 的明細畫
    var rows = view.ledger || [];
    if (rows.length === 0) {
      list.appendChild(el("li", "muted", "還沒有任何紀錄。"));
      return;
    }
    rows.forEach(function (row) {
      var li = el("li");
      var top = el("div", "ledger-top");
      top.appendChild(el("span", "ledger-title", row.title));
      var parts = [];
      if (row.delta_free) parts.push({ n: row.delta_free, label: "回饋點" });
      if (row.delta_paid) parts.push({ n: row.delta_paid, label: "創作點" });
      var net = Number(row.delta_free || 0) + Number(row.delta_paid || 0);
      top.appendChild(el("span", "ledger-delta " + (net >= 0 ? "is-plus" : "is-minus"), deltaText(net)));
      li.appendChild(top);
      var sub = fmtDate(row.created_at);
      if (parts.length > 0) {
        sub +=
          "・" +
          parts
            .map(function (p) {
              return p.label + " " + deltaText(p.n);
            })
            .join("、");
      }
      sub += "・之後剩 回饋點 " + row.balance_free_after + "、創作點 " + row.balance_paid_after;
      li.appendChild(el("div", "ledger-sub", sub));
      list.appendChild(li);
    });
  }

  // ps-06
  // ---------- 明細與我換到的：點到那一頁才讀，一頁 20 筆，可往前翻 ----------
  // seq 是「第幾次重來」：換分類、重讀、登出都加一，晚到的舊結果就不會畫上來
  var LEDGER_FILTERS = [["", "全部"], ["earn", "拿到"], ["spend", "用掉"], ["expire", "到期"]];
  var EMPTY_TEXT = { "": "還沒有任何紀錄。", earn: "還沒有拿到點數的紀錄。", spend: "還沒有用掉點數的紀錄。", expire: "沒有到期或收回的紀錄。" };
  var MINE_TEXT = { granted: "已放進錢包", pending_apply: "待套用", applied: "已套用", preparing: "準備中" };
  var pages = { ledger: newPage("ledger"), mine: newPage("mine") };

  function newPage(name) {
    return { name: name, box: name === "ledger" ? "ledger" : "vouchers", kind: "", seq: 0, loaded: false, loading: false, next: "" };
  }

  function fmtFull(sec) {
    return new Date((Number(sec) + 8 * 3600) * 1000).toISOString().slice(0, 4) + "/" + fmtDateTime(sec); // 台北時間
  }

  function resetPage(page) {
    page.seq += 1;
    page.loaded = false;
    page.loading = false;
    page.next = "";
    clear($(page.box));
    $(page.name + "-status").textContent = "";
    $(page.name + "-more").hidden = true;
  }

  // 換人、登出、登入過期：畫面上的紀錄全部清掉
  function clearPages() {
    resetPage(pages.ledger);
    resetPage(pages.mine);
    pages.ledger.kind = "";
  }

  // 錢包重讀過（換完、按重新整理）：舊的紀錄作廢，正在看的那一頁馬上重讀
  function refreshPages() {
    var kind = pages.ledger.kind;
    clearPages();
    pages.ledger.kind = kind;
    $("ledger-filters").hidden = !shopList();
    openPage(state.tab);
  }

  function openPage(name) {
    var page = own(pages, name);
    if (!page || !shopList() || page.loaded || page.loading) return;
    if (name === "ledger") renderLedgerFilters();
    loadPage(page);
  }

  function renderLedgerFilters() {
    var box = $("ledger-filters");
    box.hidden = false;
    clear(box);
    LEDGER_FILTERS.forEach(function (f, i) {
      var btn = el("button", "", f[1]);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(f[0] === pages.ledger.kind));
      btn.addEventListener("click", function () {
        if (state.busy) return;
        pages.ledger.kind = f[0];
        resetPage(pages.ledger);
        openPage("ledger");
        $("ledger-filters").children[i].focus();
      });
      box.appendChild(btn);
    });
  }

  function loadPage(page) {
    if (page.loading) return;
    page.loading = true;
    var seq = page.seq;
    var status = $(page.name + "-status");
    var moreBtn = $(page.name + "-more");
    var q = [];
    if (page.kind) q.push("kind=" + encodeURIComponent(page.kind));
    if (page.next) q.push("before=" + encodeURIComponent(page.next));
    status.textContent = "讀取中…";
    api("/" + page.name + (q.length ? "?" + q.join("&") : ""), "GET").then(function (res) {
      if (seq !== page.seq) return;
      page.loading = false;
      status.textContent = "";
      if (res.status === 401 && res.data.code === "AUTH_REQUIRED") {
        loadWallet({ expiredHint: true });
        return;
      }
      if (res.status === 200 && res.data.ok && Array.isArray(res.data.rows)) {
        // 上次讀不到時先顯示的舊資料，換成正式的
        if (!page.loaded) clear($(page.box));
        var turned = page.loaded;
        page.loaded = true;
        page.next = res.data.next_before || "";
        addRows(page, res.data.rows, turned);
        moreBtn.textContent = "再看更早的";
        moreBtn.hidden = !page.next;
        if (!$(page.box).children.length) status.textContent = page.name === "mine" ? "還沒有換過東西。" : EMPTY_TEXT[page.kind];
        return;
      }
      // 讀不到：已經看到的留著，可以再試；第一頁就讀不到，先顯示打開錢包時拿到的
      if (!page.loaded && !$(page.box).children.length && !page.kind) addRows(page, oldRows(page), false);
      status.textContent = page.loaded ? "更早的紀錄暫時讀不到。" : "完整的紀錄暫時讀不到，先看最近的。";
      moreBtn.textContent = "再試一次";
      moreBtn.hidden = false;
    });
  }

  function oldRows(page) {
    if (page.name === "ledger") {
      return (state.view.ledger || []).map(function (r) {
        return Object.assign({ item: r.title, kind: r.tx_type === "spend_redeem" ? "spend" : "" }, r);
      });
    }
    return (state.view.vouchers || []).map(function (v) {
      return Object.assign({ source: "points" }, v);
    });
  }

  function addRows(page, rows, focusFirst) {
    var box = $(page.box);
    rows.forEach(function (row, i) {
      var node = page.name === "ledger" ? ledgerNode(row) : mineNode(row);
      box.appendChild(node);
      // 翻頁後停在新的第一筆，用鍵盤或報讀的人接得下去
      if (i === 0 && focusFirst) {
        node.setAttribute("tabindex", "-1");
        node.focus();
      }
    });
  }

  function poolText(row) {
    var parts = [];
    var net = Number(row.delta_free || 0) + Number(row.delta_paid || 0);
    [["回饋點", row.delta_free], ["創作點", row.delta_paid]].forEach(function (p) {
      if (p[1]) parts.push(p[0] + " " + Math.abs(p[1]));
    });
    if (!parts.length) return "點數沒有變";
    return (net < 0 ? "扣" : "進") + parts.join("、");
  }

  function ledgerNode(row) {
    var net = Number(row.delta_free || 0) + Number(row.delta_paid || 0);
    var li = el("li");
    var top = el("div", "ledger-top");
    top.appendChild(el("span", "ledger-title", row.item));
    top.appendChild(el("span", "ledger-delta " + (net >= 0 ? "is-plus" : "is-minus"), net ? deltaText(net) : "0"));
    li.appendChild(top);
    if (row.detail) li.appendChild(el("div", "ledger-line", "備註：" + row.detail));
    li.appendChild(el("div", "ledger-line", fmtFull(row.created_at)));
    li.appendChild(el("div", "ledger-line", poolText(row)));
    li.appendChild(el("div", "ledger-line", "剩" + leftText({ free_points: row.balance_free_after, paid_points: row.balance_paid_after })));
    return li;
  }

  function mineNode(row) {
    var usable = row.status === "active";
    var waiting = row.status === "pending_apply" || row.status === "preparing";
    var card = el("div", "voucher" + (usable || waiting ? "" : " is-done"));
    var line = function (text) {
      if (text) card.appendChild(el("p", "voucher-meta", text));
    };
    var head = el("div", "item-head");
    head.appendChild(el("span", "item-name", row.name));
    head.appendChild(el("span", "chip" + (usable ? " chip-ok" : waiting ? " chip-wait" : ""), own(STATUS_TEXT, row.status) || own(MINE_TEXT, row.status) || "已兌換"));
    card.appendChild(head);
    if (row.code) card.appendChild(el("div", "voucher-code", row.code));
    else if (row.code_hint) line("券號 " + row.code_hint);
    if (row.exchanged_at) line(fmtFull(row.exchanged_at) + (row.points_spent ? " 用 " + row.points_spent + " 點換的" : " 兌換"));
    if (row.applied_at) line(fmtFull(row.applied_at) + " 套用到名片");
    if (usable && row.expires_at) line("請在 " + fmtDate(row.expires_at) + " 前使用。");
    if (usable || row.source === "entry") line(row.how_to_use);
    if (row.status === "preparing") line("點數已扣，券還在準備，請稍後按「重新整理」。");
    if (usable && !row.code) line("券號暫時無法顯示，請加 LINE " + state.back.contact + " 找阿男。");
    if (usable && row.code) {
      var copyBtn = el("button", "btn btn-ghost", "複製券號");
      copyBtn.type = "button";
      copyBtn.addEventListener("click", function () {
        copyText(row.code, copyBtn);
      });
      card.appendChild(copyBtn);
    }
    if (row.status === "pending_apply") {
      var link = el("a", "btn btn-primary", "去名片套用");
      link.href = "https://card.anangeo.com/";
      link.rel = "noopener";
      card.appendChild(link);
    }
    return card;
  }

  function setupPages() {
    ["ledger", "mine"].forEach(function (name) {
      $(name + "-more").addEventListener("click", function () {
        if (!state.busy) loadPage(pages[name]);
      });
    });
  }
  // ps-06 end

  // ps-02
  // ---------- 全螢幕結果畫面 ----------
  // kind：ok 兌換成功（打勾）、info 已經兌過、next 還差一步、wait 還在確認、unsure 不確定
  function openDone(opts) {
    closeSheet();
    $("done-panel").className = "done-panel is-" + opts.kind + (opts.play ? " is-play" : "");
    $("done-title").textContent = opts.title;
    $("done-name").textContent = opts.name || "";
    $("done-name").hidden = !opts.name;
    var lines = $("done-lines");
    var actions = $("done-actions");
    clear(lines);
    (opts.lines || []).forEach(function (line) {
      if (!line) return;
      if (typeof line === "string") {
        lines.appendChild(el("p", "", line));
        return;
      }
      // 券號與複製
      var row = el("p", "done-code-row");
      row.appendChild(el("span", "", line.label + " "));
      row.appendChild(el("strong", "done-code", line.code));
      var copyBtn = el("button", "btn btn-ghost done-copy", "複製券號");
      copyBtn.type = "button";
      copyBtn.addEventListener("click", function () {
        copyText(line.code, copyBtn, function () {
          copyBtn.textContent = "請長按券號自己複製";
        });
      });
      lines.appendChild(row);
      lines.appendChild(copyBtn);
    });
    // 只是補上剛讀到的明細：按鈕不重畫，正要按的人才不會按空
    if (opts.linesOnly) return state.doneToken;
    clear(actions);
    (opts.actions || []).forEach(function (a, i) {
      var btn = el(a.href ? "a" : "button", "btn " + (i === 0 ? "btn-primary" : "btn-ghost"), a.label);
      if (a.href) {
        btn.href = a.href;
        btn.rel = "noopener";
      } else {
        btn.type = "button";
        btn.addEventListener("click", a.run);
      }
      actions.appendChild(btn);
    });
    var wasOpen = $("done-panel").hidden === false;
    $("page").setAttribute("inert", "");
    $("back-bar").setAttribute("inert", "");
    $("done-panel").hidden = false;
    if (!wasOpen) $("done-panel").scrollTop = 0;
    if (!wasOpen || opts.focus) $("done-title").focus();
    state.doneToken += 1;
    return state.doneToken;
  }

  function closeDone() {
    closeSheet();
    state.doneToken += 1;
    $("done-panel").hidden = true;
    $("done-panel").className = "done-panel";
    ["done-title", "done-name"].forEach(function (id) {
      $(id).textContent = "";
    });
    clear($("done-lines"));
    clear($("done-actions"));
    $("page").removeAttribute("inert");
    $("back-bar").removeAttribute("inert");
  }

  function doneActions(next) {
    var list = [
      { label: "回到剛才的地方", run: goBack },
      {
        label: "逛點數商店",
        run: function () {
          closeDone();
          setTab("shop");
          var target = $("h-items");
          target.focus();
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        },
      },
    ];
    return next ? [next].concat(list) : list;
  }

  function fmtDateTime(sec) {
    var d = new Date((Number(sec) + 8 * 3600) * 1000).toISOString(); // 台北時間
    return d.slice(5, 7) + "/" + d.slice(8, 10) + " " + d.slice(11, 16);
  }

  function nowSec() {
    return (state.view && Number(state.view.server_now)) || Math.floor(Date.now() / 1000);
  }

  function leftText(balance) {
    return "回饋點 " + balance.free_points + "、創作點 " + balance.paid_points;
  }

  // 扣哪一池以帳本明細為準；還沒讀到就只寫總數，不用猜的
  function spentText(data, useLedger) {
    var balance = data.balance || null;
    var rows = !useLedger || !state.view ? [] : (state.view.ledger || []).filter(function (r) {
      return (
        r.tx_type === "spend_redeem" &&
        r.created_at === data.voucher.exchanged_at &&
        -(Number(r.delta_free) + Number(r.delta_paid)) === data.points_spent
      );
    });
    var free = rows.length === 1 ? -rows[0].delta_free : 0;
    var paid = rows.length === 1 ? -rows[0].delta_paid : 0;
    var parts = [];
    if (free) parts.push("回饋點 " + free);
    if (paid) parts.push("創作點 " + paid);
    var text = "扣" + (parts.length ? parts.join("、") : " " + data.points_spent + " 點");
    if (!balance) return text;
    if (!paid && !balance.paid_points) return text + "，還剩 " + balance.free_points + " 點";
    return text + "，還剩" + leftText(balance);
  }

  function showRedeemDone(item, data, refreshed) {
    var v = data.voucher || {};
    return openDone({
      kind: "ok",
      play: true,
      title: "兌換成功",
      name: v.name || item.name,
      lines: [
        v.code ? { label: "已生效，券號", code: v.code } : "券號在錢包裡查得到。",
        v.how_to_use ? "在哪裡用：" + v.how_to_use : "",
        v.expires_at ? "請在 " + fmtDate(v.expires_at) + " 前用完。" : "",
        spentText(data, refreshed),
        v.exchanged_at ? fmtDateTime(v.exchanged_at) + "，明細查得到" : "",
      ],
      linesOnly: refreshed,
      actions: doneActions(),
    });
  }

  function showEntryDone(data, code, wasUnsure, refreshed) {
    var step = data.next_step || {};
    var url = safeNextUrl(step.url);
    var next = url ? { label: step.label || "前往使用", href: url } : null;
    var codeLine = { label: "券號", code: code };
    if (data.outcome !== "redeemed") {
      return openDone({
        kind: "next",
        title: "這張券可以用",
        name: data.type_name,
        lines: [codeLine, step.message],
        actions: doneActions(next),
      });
    }
    var fresh = !data.idempotent;
    var isPoints = step.kind === "wallet";
    var pool = data.pool === "paid" ? "創作點" : "回饋點";
    var lines;
    if (isPoints) {
      lines = [
        fresh ? data.points_granted + " 點已放進" + pool : pool + " " + data.points_granted + " 點只會給一次，不會重複加。",
        data.balance ? "現在" + leftText(data.balance) : "",
        "在哪裡用：點數商店",
        fresh ? fmtDateTime(refreshed ? nowSec() : Date.now() / 1000) + "，明細查得到" : "",
      ];
    } else {
      // 名片券不會進點數明細，所以只寫時間
      lines = [
        codeLine,
        step.kind === "namecard_pending" ? "在哪裡用：你的名片本人畫面" : "",
        step.message,
        fresh ? fmtDateTime(refreshed ? nowSec() : Date.now() / 1000) + " 兌換" : "",
      ];
    }
    return openDone({
      kind: fresh ? "ok" : "info",
      play: fresh,
      title: fresh ? "兌換成功" : wasUnsure ? "這張券已經兌好了" : "這張你已經兌過了",
      name: isPoints ? data.points_granted + " 點" + data.type_name : data.type_name,
      lines: lines,
      linesOnly: refreshed,
      actions: doneActions(next),
    });
  }

  // ---------- 送出與斷線再確認 ----------
  // 伺服器明確回「不行」才算沒成功；斷線、伺服器錯誤、看不懂的回應、帳本衝突都算「不確定」
  function isDefiniteNo(res) {
    var d = res.data || {};
    return res.status >= 400 && res.status < 500 && d.ok === false && Boolean(d.code) && d.code !== "CONCURRENT_CONFLICT";
  }

  // 同一筆（同一把識別鍵或同一張券號）：不確定就自動再確認一次，還是不確定才交給本人按
  function submitSafely(job, recheck) {
    if (!state.busy) setBusy(true);
    if (recheck) {
      openDone({ kind: "wait", title: "還在確認", lines: ["連線不穩，請不要重按，也不要關掉這一頁。"], focus: true });
    } else {
      showNotice(job.waitNotice, "");
    }
    job.send().then(function (res) {
      var wasUnsure = Boolean(state.unsure[job.id]);
      if (res.status === 200 && res.data.ok === true) {
        delete state.unsure[job.id];
        setBusy(false);
        job.ok(res.data, wasUnsure);
        return;
      }
      if (res.status === 401) {
        setBusy(false);
        closeDone();
        job.auth();
        return;
      }
      // 會扣點的：前一次不確定時，後面的「不行」可能是因為前一次其實扣了，不能當作沒成功
      if (isDefiniteNo(res) && !(job.spends && wasUnsure)) {
        delete state.unsure[job.id];
        setBusy(false);
        closeDone();
        job.fail(res);
        return;
      }
      state.unsure[job.id] = true;
      if (!recheck) {
        showNotice("");
        openDone({ kind: "wait", title: "還在確認", lines: ["連線不穩，請不要重按，也不要關掉這一頁。"], focus: true });
        setTimeout(function () {
          submitSafely(job, true);
        }, 1500);
        return;
      }
      setBusy(false);
      showUnsure(job, res);
    });
  }

  function showUnsure(job, res) {
    var paidAlready = Number(res.data.points_spent || 0) > 0;
    openDone({
      kind: "unsure",
      title: paidAlready ? "點數已扣，券還在準備" : "還不確定有沒有換好",
      lines: [paidAlready && res.data.error ? res.data.error : "連線不穩，還沒收到結果。", job.unsureText],
      focus: true,
      actions: [
        {
          label: "再確認一次",
          run: function () {
            if (!state.busy) submitSafely(job, true);
          },
        },
        {
          label: "先回錢包",
          run: function () {
            closeDone();
            var tip = function () {
              showNotice("剛才那一筆還不確定。再按一次同一個項目就會接著確認，不會重複。", "");
            };
            if (job.unsure) job.unsure().then(tip);
            else tip();
          },
        },
      ],
    });
    if (job.unsure) job.unsure();
  }
  // ps-02 end

  function renderEntryResult(data) {
    var box = $("voucher-result");
    clear(box);
    var step = data.next_step || {};
    var title = "";
    if (data.outcome === "redeemed" && step.kind === "wallet") {
      title = (data.idempotent ? "這張券你已經兌過了：" : "兌換成功：") + data.points_granted + " 點" + data.type_name;
    } else if (data.outcome === "redeemed") {
      title = (data.idempotent ? "這張券你已經兌過了：" : "兌換成功：") + data.type_name;
    } else {
      title = "這張是「" + data.type_name + "」券，還差一步";
    }
    box.appendChild(el("p", "entry-result-title", title));
    if (step.message) box.appendChild(el("p", "", step.message));
    var url = safeNextUrl(step.url);
    if (url) {
      var link = el("a", "btn btn-primary", step.label || "前往使用");
      link.href = url;
      link.rel = "noopener";
      box.appendChild(link);
    } else if (step.kind === "wallet") {
      var seeBtn = el("button", "btn btn-ghost", "看點數明細");
      seeBtn.type = "button";
      seeBtn.addEventListener("click", function () {
        setTab("ledger");
        var target = $("h-ledger");
        if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ behavior: "smooth" });
      });
      box.appendChild(seeBtn);
    }
    box.hidden = false;
    if (typeof box.scrollIntoView === "function") box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function doEntry() {
    if (state.busy) return;
    var code = $("input-voucher").value.trim().toUpperCase().replace(/\s+/g, "");
    if (!code) {
      showNotice("請先輸入券號。", "error");
      return;
    }
    $("voucher-result").hidden = true;
    submitSafely({
      id: "voucher:" + code,
      send: function () {
        return api("/voucher", "POST", { code: code });
      },
      waitNotice: "兌換中，請不要關掉頁面…",
      unsureText: "按「再確認一次」就好，同一張券不會重複兌換、不會重複給點。",
      ok: function (data, wasUnsure) {
        state.entryCode = "";
        showNotice("");
        var token = showEntryDone(data, code, wasUnsure);
        var after = function (loaded) {
          $("input-voucher").value = code;
          renderEntryResult(data);
          if (loaded === true && state.doneToken === token) showEntryDone(data, code, wasUnsure, true);
        };
        // 有動到點數或券的才重讀錢包；只是指路的不用
        if (data.outcome === "redeemed") loadWallet().then(after);
        else after();
      },
      auth: function () {
        state.entryCode = code;
        loadWallet({ expiredHint: true });
      },
      fail: function (res) {
        showNotice(res.data.error || "兌換沒有成功，請稍後再試。", "error");
      },
    });
  }

  function showLoginHint() {
    var hint = $("login-voucher-hint");
    if (state.entryCode) {
      clear(hint);
      hint.appendChild(document.createTextNode("你有一張體驗券："));
      hint.appendChild(el("strong", "", state.entryCode));
      hint.appendChild(document.createTextNode("。登入後券號會自動帶入，按「兌換」就好。"));
      hint.hidden = false;
    } else {
      hint.hidden = true;
    }
  }

  function prefillEntry() {
    var wantsEntry = Boolean(state.entryCode) || window.location.hash === "#voucher";
    if (state.entryCode && !$("input-voucher").value) $("input-voucher").value = state.entryCode;
    if (wantsEntry && !state.wantEntry) {
      state.wantEntry = true; // 只自動捲一次
      setTab("shop");
      var target = $("voucher");
      if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
    }
  }

  // ref-bind-1
  // ---------- 推薦綁定：大字確認畫面（確認綁定／續綁／先不要）與即將到期提示 ----------
  // 推薦碼來源：網址上的 ?ref=（這一頁不使用瀏覽器儲存區）；站上其他頁點過的推薦連結由伺服器讀 Cookie 處理。
  var REF_RE = /^[A-Z0-9_-]{4,32}$/;

  function readPendingRefCode() {
    try {
      var sp = new URLSearchParams(window.location.search || "");
      var fromUrl = String(sp.get("ref") || "").trim().toUpperCase();
      return fromUrl && REF_RE.test(fromUrl) ? fromUrl : "";
    } catch (e) {
      return "";
    }
  }

  function renderExpiringNotice(expiring) {
    var box = $("wallet-expiring-notice");
    if (!box) return;
    var notice = expiring && expiring.soon_notice;
    if (notice && notice.text) {
      $("wallet-expiring-notice-text").textContent = notice.text;
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  function renderReferral(referral) {
    var card = $("wallet-referral-card");
    if (!card) return;
    var st = (referral && referral.state) || "none";
    var actions = $("referral-actions");
    var note = $("referral-note");
    var text = $("referral-text");
    state.referral = referral || null;
    if (st === "none") {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    note.textContent = "";
    if (st === "bound") {
      var b = referral.binding || {};
      text.textContent = "你的推薦人：" + (b.referrer_display_name || "");
      actions.hidden = true;
      note.textContent = "綁定到 " + fmtDate(b.expires_at) + "。你在我們平台的消費他會得到獎勵，對你的價格沒有任何影響。";
      return;
    }
    var screen = referral.screen || {};
    text.textContent = screen.text || "";
    if (st === "needs_line_login") {
      actions.hidden = true;
      note.textContent =
        "要先用 LINE 確認是你本人，才能綁定推薦人：請加入阿男的官方 LINE（@954pwtpz），在聊天室輸入「我的點數」，用同一個信箱完成驗證，再回來這一頁按確認。不綁定也可以照常購買。";
      return;
    }
    actions.hidden = false;
    $("referral-confirm-btn").textContent = screen.confirm_label || "確認綁定";
    $("referral-decline-btn").textContent = screen.decline_label || "先不要";
    note.textContent = "按「先不要」就不綁定，也不影響你購買任何東西。";
  }

  function sendReferralConsent(action) {
    var referral = state.referral || {};
    var screen = referral.screen || {};
    if (state.busy) return;
    setBusy(true);
    var realAction = action === "decline" ? "decline" : referral.state === "confirm_renew" ? "renew" : "bind";
    api("/referral/consent", "POST", { action: realAction, screen_version: screen.version || "" }).then(function (res) {
      setBusy(false);
      if (res.status === 200 && res.data.ok) {
        if (res.data.declined) showNotice("好的，這次先不綁定。之後照常購買都沒問題。", "");
        else if (res.data.renewed) showNotice("已續綁，再延 1 年。", "ok");
        else if (res.data.bound) showNotice("已綁定推薦人。", "ok");
        loadWallet();
        return;
      }
      showNotice(res.data.error || "沒有成功，請重新整理後再試一次。", "error");
      if (res.data.code === "CONSENT_SCREEN_OUTDATED") loadWallet();
    });
  }

  function syncPendingInvite(view) {
    if (state.inviteChecked) return;
    state.inviteChecked = true;
    var st = view && view.referral && view.referral.state;
    if (st !== "none") return;
    var code = readPendingRefCode();
    if (!code) return;
    api("/referral/invite", "POST", { ref_code: code }).then(function (res) {
      if (res.status === 200 && res.data.ok && res.data.recorded) loadWallet();
    });
  }
  // ref-bind-1 end

  // geo-share-1
  // ---------- 我的推薦連結：兩條連結可複製、可傳 LINE；數字查不到就不顯示 ----------
  // 590 那邊的 ?ref= 與這裡是同一套碼（點數中心 point_accounts.ref_code）。
  var SHARE_LINKS = [
    { url: "https://free.anangeo.com/", name: "免費幫店家看看", desc: "傳給開店的朋友，讓他免費看看自己的官網。" },
    { url: "https://song.cccnan.art/", name: "590 客製歌", desc: "傳給想送歌的朋友，先聽，喜歡再付。" },
  ];

  function shareLinkBlock(item, refCode) {
    var tail = "?ref=" + encodeURIComponent(refCode);
    var full = item.url + tail;
    var box = el("div", "share-link");
    box.appendChild(el("h3", "", item.name));
    box.appendChild(el("p", "muted", item.desc));
    var link = el("p", "share-link-url", item.url);
    link.appendChild(el("wbr")); // 太長時整段推薦碼一起換行
    link.appendChild(el("strong", "", tail));
    box.appendChild(link);
    var copyBtn = el("button", "btn btn-primary", "複製連結");
    copyBtn.type = "button";
    copyBtn.setAttribute("aria-label", "複製「" + item.name + "」的連結");
    copyBtn.addEventListener("click", function () {
      copyText(full, copyBtn, function () {
        showNotice("複製沒成功，請長按上面的連結自己複製。", "error");
      });
    });
    box.appendChild(copyBtn);
    var lineBtn = el("a", "btn btn-ghost", "傳給 LINE 朋友");
    lineBtn.href = "https://social-plugins.line.me/lineit/share?url=" + encodeURIComponent(full);
    lineBtn.target = "_blank";
    lineBtn.rel = "noopener noreferrer";
    lineBtn.setAttribute("aria-label", "把「" + item.name + "」傳給 LINE 朋友");
    box.appendChild(lineBtn);
    state.shareButtons.push({ url: link, copy: copyBtn, line: lineBtn, href: lineBtn.href });
    return box;
  }

  function shareStat(label, value, unit) {
    var row = el("div");
    row.appendChild(el("dt", "", label));
    var dd = el("dd");
    dd.appendChild(el("strong", "", value.toLocaleString("en-US")));
    dd.appendChild(document.createTextNode(unit));
    row.appendChild(dd);
    return row;
  }

  function renderShare(data) {
    var links = $("share-links");
    var stats = $("share-stats");
    clear(links);
    clear(stats);
    stats.hidden = true;
    state.shareRef = "";
    state.shareButtons = [];
    setShareBusy(false);
    if (!data) {
      $("share-lead").textContent = "推薦連結暫時讀不到，你的點數不受影響。過一下再試就好。";
      $("btn-share-load").textContent = "再試一次";
      $("btn-share-load").hidden = false;
      return;
    }
    if (!data.ready || !data.ref_code) {
      $("share-lead").textContent = "你的推薦碼還在準備中，過幾分鐘再回來看看。";
      return;
    }
    state.shareRef = data.ref_code;
    $("share-lead").textContent = "朋友從你的連結進來，會記得是你介紹的。";
    SHARE_LINKS.forEach(function (item) {
      links.appendChild(shareLinkBlock(item, data.ref_code));
    });
    if (typeof data.referral_count === "number") stats.appendChild(shareStat("你介紹了", data.referral_count, "位"));
    if (typeof data.reward_points === "number") stats.appendChild(shareStat("拿到回饋點", data.reward_points, "點"));
    if (typeof data.reward_twd === "number") stats.appendChild(shareStat("累計分潤（含還沒發的）", data.reward_twd, "元"));
    stats.hidden = !stats.firstChild;
  }

  function loadShare() {
    var token = (state.shareToken += 1);
    state.shareFor = state.who;
    $("btn-share-load").hidden = true;
    if (!$("share-links").firstChild) $("share-lead").textContent = "讀取中…";
    api("/share?stats=1", "GET").then(function (res) {
      if (state.shareToken !== token) return; // 等資料時登出、換人或又讀了一次
      renderShare(res.status === 200 && res.data.ok && res.data.logged_in ? res.data : null);
      placeShare();
    });
  }

  function setShareBusy(busy) {
    $("share-links").setAttribute("aria-busy", String(busy));
    state.shareButtons.forEach(function (b) {
      b.copy.disabled = busy;
      if (busy) b.line.removeAttribute("href");
      else b.line.href = b.href;
    });
  }

  // 離開過這個分頁再回來：可能在別的分頁登出或換人，先停用連結，確認還是同一個人才恢復
  function recheckShare() {
    if (!state.shareFor) return;
    if (!state.shareRef) {
      loadShare();
      return;
    }
    var token = (state.shareToken += 1);
    setShareBusy(true);
    api("/share", "GET").then(function (res) {
      if (state.shareToken !== token) return;
      if (res.status !== 200 || !res.data.ok) {
        renderShare(null); // 確認不了就不給舊連結，留一顆「再試一次」
      } else if (res.data.logged_in && res.data.ref_code === state.shareRef) {
        setShareBusy(false);
      } else {
        resetShare();
        if (!state.busy) loadWallet({ expiredHint: true });
      }
    });
  }

  function watchShareReturn() {
    var away = false;
    function leave() {
      away = true;
    }
    function back() {
      if (!away) return;
      away = false;
      recheckShare();
    }
    window.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") leave();
      else back();
    });
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", back);
  }

  // 登出或換人：收掉上一個人的連結與數字
  function resetShare() {
    state.shareToken += 1;
    state.shareFor = "";
    state.shareRef = "";
    state.shareButtons = [];
    clear($("share-links"));
    clear($("share-stats"));
    $("share-stats").hidden = true;
    $("share-lead").textContent = "";
    $("btn-share-load").hidden = true;
  }

  // 滑到這一塊才讀，每次登入只讀一次；很舊的瀏覽器不會通知滑到哪，就給一顆按鈕
  function watchShare() {
    if (state.shareFor === state.who || state.shareWatch) return;
    if (typeof window.IntersectionObserver !== "function") {
      $("btn-share-load").hidden = false;
      return;
    }
    state.shareWatch = new window.IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      state.shareWatch.disconnect();
      state.shareWatch = null;
      loadShare();
    }, { rootMargin: "300px 0px" });
    state.shareWatch.observe($("share"));
  }

  // 從分享面板按「登入」過來（/wallet/#share）：登入後直接捲到這一塊，只捲一次
  function goToShare() {
    if (window.location.hash !== "#share" || state.wantShare) return;
    state.wantShare = true;
    state.shareLanding = true;
    setTab("shop");
    var target = $("share");
    if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
    // 自己先動了就聽他的，不再幫他捲
    ["wheel", "touchstart", "keydown", "pointerdown"].forEach(function (type) {
      window.addEventListener(type, function () { state.shareLanding = false; }, { once: true, passive: true });
    });
  }

  // 連結出來後把第一組（網址、複製、傳 LINE）排進「最上面的點數列」與「右下客服鈕」中間，兩邊都不壓到
  function placeShare() {
    if (!state.shareLanding) return;
    state.shareLanding = false;
    var card = $("share");
    var first = $("share-links").firstChild;
    if (!first || typeof card.getBoundingClientRect !== "function") return;
    var gap = 12;
    var bar = $("shop-bar");
    if (window.getComputedStyle(bar).display === "contents") bar = bar.firstElementChild; // 字放很大時只有這一列固定
    var top = bar.offsetHeight + gap;
    var help = document.querySelector(".help-geo-group");
    var bottom = (help ? help.getBoundingClientRect().top : $("back-bar").getBoundingClientRect().top - 60) - gap;
    var group = first.getBoundingClientRect();
    var move = Math.max(card.getBoundingClientRect().top - top, group.bottom - bottom);
    // 畫面太矮放不下：先捨標題與說明，再不夠就只保「複製連結」完整露出來
    var parts = state.shareButtons[0];
    var urlTop = parts.url.getBoundingClientRect().top;
    if (urlTop - move < top) move = Math.max(urlTop - top, parts.copy.getBoundingClientRect().bottom - bottom);
    window.scrollBy(0, move);
  }
  // geo-share-1 end

  function renderWallet(view) {
    // ps-02：換了另一個帳戶登入，就不再沿用上一個人那筆還不確定的操作
    var who = (view.account && view.account.email_masked) || "";
    if (state.who && state.who !== who) {
      state.pendingKeys = {};
      state.unsure = {};
      resetShare();
    }
    state.who = who;
    state.view = view;
    renderExpiringNotice(view.expiring);
    renderReferral(view.referral);
    watchShare();
    syncPendingInvite(view);
    $("who").textContent = "登入信箱：" + ((view.account && view.account.email_masked) || "");
    $("bal-free").textContent = String(view.balance.free_points);
    $("bal-paid").textContent = String(view.balance.paid_points);
    renderExpiring(view.expiring);
    refreshPages(); // 要在下面兩個舊清單之前，不然會把舊畫面的清單清掉
    renderItemsOrShop(view);
    renderVouchers(view);
    renderLedger(view);
    showView("wallet");
    prefillEntry();
    goToShare();
  }

  // ---------- 動作 ----------

  function loadWallet(opts) {
    return api("/me", "GET").then(function (res) {
      if (res.status === 200 && res.data.ok) {
        renderWallet(res.data);
        return true;
      }
      if (res.status === 401) {
        state.view = null;
        clearPages();
        resetShare(); // 過期後可能換人登入，遮過的信箱又剛好一樣，所以這裡就收掉
        showView("login");
        showLoginHint();
        if (opts && opts.expiredHint) showNotice("登入已過期，請重新收驗證碼登入。", "");
        return false;
      }
      if (state.view) {
        showNotice(res.data.error || "暫時讀不到資料，請稍後再試。", "error");
      } else {
        showView("login");
        showNotice(res.data.error || "暫時讀不到資料，請稍後再試。", "error");
      }
      return false;
    });
  }

  function doRedeem(item) {
    if (state.busy) return;
    var sku = item.sku_code;
    if (!state.pendingKeys[sku]) state.pendingKeys[sku] = makeKey();
    var key = state.pendingKeys[sku]; // 再確認時也用這一把
    submitSafely({
      id: sku,
      spends: true,
      send: function () {
        return api("/redeem", "POST", { sku_code: sku, idempotency_key: key });
      },
      waitNotice: "處理中，請不要關掉頁面…",
      unsureText: "按「再確認一次」會用同一筆查，不會重複扣點。",
      ok: function (data) {
        // 成功就丟掉這把鍵，所以同一把鍵的成功畫面只會出現一次；
        // 帳本回 idempotent 代表瀏覽器或本頁重送過，本人還沒看過結果，照樣算這次成功
        delete state.pendingKeys[sku];
        state.confirmSku = "";
        showNotice("");
        var token = showRedeemDone(item, data);
        loadWallet().then(function (loaded) {
          if (loaded && state.doneToken === token) showRedeemDone(item, data, true);
        });
      },
      auth: function () {
        loadWallet({ expiredHint: true });
      },
      unsure: function () {
        // 不確定有沒有成功：留著同一把鍵，再按一次也不會重複扣
        state.confirmSku = "";
        return loadWallet();
      },
      fail: function (res) {
        // 確定沒成功（點數不夠、項目不對…）：這把鍵作廢
        delete state.pendingKeys[sku];
        state.confirmSku = "";
        loadWallet().then(function () {
          showNotice(res.data.error || "換券沒有成功，點數沒有被扣。", "error");
        });
      },
    });
  }

  function bindEvents() {
    var refConfirm = $("referral-confirm-btn");
    var refDecline = $("referral-decline-btn");
    if (refConfirm) refConfirm.addEventListener("click", function () { sendReferralConsent("confirm"); });
    if (refDecline) refDecline.addEventListener("click", function () { sendReferralConsent("decline"); });
    $("form-email").addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (state.busy) return;
      var email = $("input-email").value.trim();
      if (!email || email.indexOf("@") < 1) {
        showNotice("請輸入正確的信箱。", "error");
        return;
      }
      setBusy(true);
      showNotice("寄送中…", "");
      api("/otp/request", "POST", { email: email }).then(function (res) {
        setBusy(false);
        if (res.status === 200 && res.data.ok) {
          state.email = email;
          $("form-email").hidden = true;
          $("form-code").hidden = false;
          $("code-sent-to").textContent = "驗證碼已寄到 " + email + "，10 分鐘內有效。";
          $("input-code").value = "";
          $("input-code").focus();
          showNotice("");
        } else {
          showNotice(res.data.error || "驗證碼寄送失敗，請稍後再試。", "error");
        }
      });
    });

    $("form-code").addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (state.busy) return;
      var code = $("input-code").value.replace(/\D/g, "");
      if (code.length !== 6) {
        showNotice("驗證碼是 6 位數字。", "error");
        return;
      }
      setBusy(true);
      showNotice("登入中…", "");
      api("/otp/verify", "POST", { email: state.email, otp_code: code }).then(function (res) {
        setBusy(false);
        if (res.status === 200 && res.data.ok) {
          $("input-code").value = "";
          var bonus = Number(res.data.first_bind_points || 0);
          loadWallet().then(function (ok) {
            if (ok) showNotice(bonus > 0 ? "登入成功！第一次驗證信箱，送你 " + bonus + " 點回饋點。" : "登入成功。", "ok", state.shareLanding);
          });
        } else {
          showNotice(res.data.error || "驗證碼不正確或已過期。", "error");
        }
      });
    });

    $("form-voucher").addEventListener("submit", function (ev) {
      ev.preventDefault();
      doEntry();
    });

    $("btn-change-email").addEventListener("click", function () {
      $("form-code").hidden = true;
      $("form-email").hidden = false;
      showNotice("");
      $("input-email").focus();
    });

    $("btn-refresh").addEventListener("click", function () {
      if (state.busy) return;
      showNotice("");
      state.shareFor = "";
      loadWallet({ expiredHint: true });
    });

    $("btn-share-load").addEventListener("click", loadShare);

    $("btn-logout").addEventListener("click", function () {
      if (state.busy) return;
      api("/logout", "POST", {}).then(function () {
        state.view = null;
        clearPages();
        resetShare();
        state.pendingKeys = {};
        state.unsure = {};
        closeDone();
        state.confirmSku = "";
        state.filter = "";
        setTab("shop");
        state.entryCode = "";
        $("input-voucher").value = "";
        $("voucher-result").hidden = true;
        $("form-code").hidden = true;
        $("form-email").hidden = false;
        showView("login");
        showLoginHint();
        showNotice("已登出。", "");
      });
    });
  }

  setupBack();
  setupShop();
  setupPages();
  bindEvents();
  watchShareReturn();
  loadWallet();
})();
