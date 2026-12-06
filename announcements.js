/*!
 * 阿男 GEO 實戰工坊：全站共用公告小幫手（geo-banner-1）
 *
 * 一份 announcements.json 同時給「首頁／/all/ 公告條」與「/updates/ 更新頁」使用。
 * - 只顯示 product 為 geo-site 的公告。
 * - 公告條只挑 banner:true、且有 end_date、今天在起訖日內（頭尾都含）的公告。
 * - 同一台裝置關閉後寫入 localStorage 的 ann:<id>，不再顯示。
 * - 更新頁列近 12 個月已發布的公告，新到舊。
 * - 壞資料、缺欄位、日期格式錯一律跳過；標題與內容都做 HTML 轉義；
 *   連結只接受 https://。
 */
(function (root) {
  "use strict";

  var PRODUCT = "geo-site";
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var STYLE_ID = "announcements-style";
  var started = false;

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function parseDate(value) {
    if (typeof value !== "string") return null;
    var m = DATE_RE.exec(value);
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== mo - 1 ||
      dt.getUTCDate() !== d
    ) {
      return null;
    }
    return { y: y, m: mo, d: d };
  }

  function todayInTaipei(now) {
    var d = now instanceof Date ? now : new Date(now == null ? Date.now() : now);
    if (isNaN(d.getTime())) d = new Date();
    var tw = new Date(d.getTime() + 8 * 60 * 60 * 1000);
    return tw.getUTCFullYear() + "-" + pad2(tw.getUTCMonth() + 1) + "-" + pad2(tw.getUTCDate());
  }

  function addMonths(dateString, months) {
    var p = parseDate(dateString);
    if (!p) return dateString;
    var first = new Date(Date.UTC(p.y, p.m - 1 + months, 1));
    var lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    var day = Math.min(p.d, lastDay);
    return first.getUTCFullYear() + "-" + pad2(first.getUTCMonth() + 1) + "-" + pad2(day);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHref(value) {
    if (typeof value !== "string") return null;
    var link = value.trim();
    if (!/^https:\/\/[^\s"'<>]+$/i.test(link)) return null;
    return link;
  }

  function toSet(value) {
    if (value instanceof Set) return value;
    if (Array.isArray(value)) return new Set(value);
    return new Set();
  }

  function normalize(documentData) {
    var list = documentData && Array.isArray(documentData.announcements) ? documentData.announcements : [];
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      var raw = list[i];
      if (!raw || typeof raw !== "object") continue;
      if (raw.product !== PRODUCT) continue;
      if (typeof raw.id !== "string" || raw.id.trim() === "") continue;
      if (!parseDate(raw.start_date)) continue;
      if (raw.end_date != null && !parseDate(raw.end_date)) continue;
      if (raw.end_date != null && raw.end_date < raw.start_date) continue;
      if (typeof raw.title !== "string" || raw.title.trim() === "") continue;
      out.push({
        id: raw.id,
        product: PRODUCT,
        type: typeof raw.type === "string" ? raw.type : "update",
        title: raw.title,
        body: typeof raw.body === "string" ? raw.body : "",
        start_date: raw.start_date,
        end_date: raw.end_date == null ? null : raw.end_date,
        banner: raw.banner === true,
        link: safeHref(raw.link),
        line_hint: raw.line_hint === true,
      });
    }
    return out;
  }

  function byStartDesc(a, b) {
    if (a.start_date !== b.start_date) return a.start_date < b.start_date ? 1 : -1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? 1 : -1;
  }

  function resolveToday(opts) {
    if (opts && parseDate(opts.today)) return opts.today;
    return todayInTaipei(opts && opts.now != null ? opts.now : Date.now());
  }

  function pickActiveBanner(documentData, opts) {
    var today = resolveToday(opts);
    var closed = toSet(opts && opts.closedIds);
    var items = normalize(documentData)
      .filter(function (item) {
        return (
          item.banner &&
          item.end_date != null &&
          item.start_date <= today &&
          today <= item.end_date &&
          !closed.has(item.id)
        );
      })
      .sort(byStartDesc);
    return items.length ? items[0] : null;
  }

  function recentAnnouncements(documentData, opts) {
    var today = resolveToday(opts);
    var cutoff = addMonths(today, -12);
    return normalize(documentData)
      .filter(function (item) {
        return item.start_date <= today && item.start_date >= cutoff;
      })
      .sort(byStartDesc);
  }

  function renderBannerHtml(item) {
    if (!item) return "";
    var href = safeHref(item.link);
    var link = href
      ? '<a class="ann-banner-link" href="' +
        escapeHtml(href) +
        '" target="_blank" rel="noopener noreferrer">看詳細</a>'
      : "";
    return (
      '<div class="ann-banner-inner" role="status">' +
      '<p class="ann-banner-text"><strong class="ann-banner-title">' +
      escapeHtml(item.title) +
      "</strong>" +
      (item.body ? '<span class="ann-banner-body">' + escapeHtml(item.body) + "</span>" : "") +
      "</p>" +
      link +
      '<button type="button" class="ann-banner-close" data-announcement-close="' +
      escapeHtml(item.id) +
      '" aria-label="關閉公告">×</button>' +
      "</div>"
    );
  }

  function renderUpdatesHtml(documentData, opts) {
    var items = recentAnnouncements(documentData, opts);
    if (!items.length) {
      return '<p class="ann-updates-empty">目前沒有更新消息。</p>';
    }
    var out = ['<ol class="ann-updates-list">'];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      var href = safeHref(item.link);
      out.push(
        '<li class="ann-update-item" data-announcement-id="' + escapeHtml(item.id) + '">' +
          '<p class="ann-update-date">' + escapeHtml(item.start_date) + "</p>" +
          '<h2 class="ann-update-title">' + escapeHtml(item.title) + "</h2>" +
          (item.body ? '<p class="ann-update-body">' + escapeHtml(item.body) + "</p>" : "") +
          (href
            ? '<a class="ann-update-link" href="' +
              escapeHtml(href) +
              '" target="_blank" rel="noopener noreferrer">閱讀更多</a>'
            : "") +
          "</li>"
      );
    }
    out.push("</ol>");
    return out.join("");
  }

  function readClosedIds(storage) {
    var out = new Set();
    if (!storage || typeof storage.key !== "function" || typeof storage.getItem !== "function") return out;
    try {
      for (var i = 0; i < storage.length; i += 1) {
        var key = storage.key(i);
        if (typeof key === "string" && key.indexOf("ann:") === 0 && storage.getItem(key) != null) {
          out.add(key.slice(4));
        }
      }
    } catch (err) {
      /* 某些瀏覽器在隱私模式會擋 localStorage，讀不到就當作沒關閉過。 */
    }
    return out;
  }

  function safeStorage(storage) {
    try {
      if (storage && typeof storage.getItem === "function" && typeof storage.setItem === "function") return storage;
      if (root && root.localStorage) return root.localStorage;
    } catch (err) {
      /* 讀不到就回 null。 */
    }
    return null;
  }

  function closeAnnouncement(storage, id) {
    var store = safeStorage(storage);
    if (!store || typeof id !== "string") return;
    try {
      store.setItem("ann:" + id, "1");
    } catch (err) {
      /* 寫不進去就只在這次畫面關閉。 */
    }
  }

  function ensureStyles(doc) {
    if (!doc || !doc.getElementById || doc.getElementById(STYLE_ID)) return;
    if (!doc.head || !doc.createElement) return;
    var style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      ".ann-banner{background:#123247;color:#ecf1f6;border-bottom:1px solid rgba(217,167,74,.45)}",
      ".ann-banner[hidden]{display:none}",
      ".ann-banner-inner{max-width:1120px;margin:0 auto;padding:10px 48px 10px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;position:relative}",
      ".ann-banner-text{margin:0;line-height:1.6;font-size:15px}",
      ".ann-banner-title{color:#f2c66d;margin-right:6px}",
      ".ann-banner-body{margin-left:4px}",
      ".ann-banner-link{color:#8ee6d0;text-decoration:underline;white-space:nowrap}",
      ".ann-banner-close{position:absolute;right:8px;top:50%;transform:translateY(-50%);width:36px;height:36px;border:0;border-radius:50%;background:transparent;color:#ecf1f6;font-size:22px;line-height:1;cursor:pointer}",
      ".ann-banner-close:hover,.ann-banner-close:focus-visible{background:rgba(255,255,255,.14)}",
      ".ann-updates-list{list-style:none;margin:0;padding:0;display:grid;gap:18px}",
      ".ann-update-item{background:rgba(18,50,71,.04);border:1px solid rgba(18,50,71,.14);border-radius:14px;padding:18px 20px}",
      ".ann-update-date{margin:0 0 4px;font-size:13px;letter-spacing:.08em;color:#5c6f7f}",
      ".ann-update-title{margin:0 0 8px;font-size:20px;line-height:1.35}",
      ".ann-update-body{margin:0;line-height:1.75;color:#33475a}",
      ".ann-update-link{display:inline-block;margin-top:10px;color:#0f6f61;text-decoration:underline}",
      ".ann-updates-empty{margin:0;line-height:1.75;color:#5c6f7f}",
    ].join("\n");
    doc.head.appendChild(style);
  }

  function bannerSlot(doc) {
    if (!doc || typeof doc.querySelector !== "function") return null;
    var slot = doc.querySelector("[data-announcement-banner]");
    if (slot) return slot;
    if (!doc.body || typeof doc.createElement !== "function") return null;
    slot = doc.createElement("div");
    slot.className = "ann-banner";
    slot.setAttribute("data-announcement-banner", "");
    slot.hidden = true;
    doc.body.insertBefore(slot, doc.body.firstChild || null);
    return slot;
  }

  function mountBanner(doc, documentData, opts) {
    var slot = bannerSlot(doc);
    if (!slot) return null;
    var store = safeStorage(opts && opts.storage);
    var closed = readClosedIds(store);
    var item = pickActiveBanner(documentData, {
      today: opts && opts.today,
      now: opts && opts.now,
      closedIds: closed,
    });
    if (!item) {
      slot.hidden = true;
      slot.innerHTML = "";
      return null;
    }
    slot.innerHTML = renderBannerHtml(item);
    slot.hidden = false;
    var button = slot.querySelector ? slot.querySelector("[data-announcement-close]") : null;
    if (button && typeof button.addEventListener === "function") {
      button.addEventListener("click", function () {
        closeAnnouncement(store, item.id);
        slot.hidden = true;
        slot.innerHTML = "";
      });
    }
    return item;
  }

  function mountUpdates(doc, documentData, opts) {
    if (!doc || typeof doc.querySelector !== "function") return [];
    var host = doc.querySelector("[data-announcements-list]");
    if (!host) return [];
    var list = recentAnnouncements(documentData, opts);
    host.innerHTML = renderUpdatesHtml(documentData, opts);
    var store = safeStorage(opts && opts.storage);
    if (list.length && store) {
      try {
        store.setItem("ann-last-seen:" + PRODUCT, list[0].start_date);
      } catch (err) {
        /* 記不住已讀不影響頁面。 */
      }
    }
    return list;
  }

  function mountAll(doc, documentData, opts) {
    ensureStyles(doc);
    mountBanner(doc, documentData, opts);
    mountUpdates(doc, documentData, opts);
  }

  function init() {
    if (started) return;
    if (typeof document === "undefined" || !document || typeof document.querySelector !== "function") return;
    started = true;
    ensureStyles(document);
    fetch("/announcements.json", { cache: "no-store" })
      .then(function (res) {
        return res && res.ok ? res.json() : null;
      })
      .then(function (data) {
        mountAll(document, data, { now: new Date() });
      })
      .catch(function () {
        mountAll(document, { announcements: [] }, { now: new Date() });
      });
  }

  root.AnanAnnouncements = {
    PRODUCT: PRODUCT,
    todayInTaipei: todayInTaipei,
    parseDate: parseDate,
    normalize: normalize,
    pickActiveBanner: pickActiveBanner,
    recentAnnouncements: recentAnnouncements,
    renderBannerHtml: renderBannerHtml,
    renderUpdatesHtml: renderUpdatesHtml,
    readClosedIds: readClosedIds,
    closeAnnouncement: closeAnnouncement,
    ensureStyles: ensureStyles,
    mountBanner: mountBanner,
    mountUpdates: mountUpdates,
    mountAll: mountAll,
    init: init,
  };

  if (typeof document !== "undefined" && document && typeof document.addEventListener === "function") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
