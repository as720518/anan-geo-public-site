import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const page = slug => read("guides/" + slug + "/index.html");
const hash = s => createHash("sha256").update(s).digest("hex");
const lineUrl = "https://line.me/R/ti/p/@954pwtpz";
const old = {"1":"why-ai-misses-your-site","4":"ai-wrong-price-detective","8":"website-contract-expired-not-renewing","10":"why-competitors-rank-higher-google-maps","11":"questions-before-hiring-geo-or-web-vendor"};
// 核定稿分隔線前的逐行純文字與依序的 [連結文字, URL] 分別凍結。只去除 Markdown 標記及自動序號。
const guides = [
  ["lunar-new-year-business-hours",null,[10,4],"ed9070ac216faf9f06b50cab9d387fc7e83a048383fe97b73f417d99bde2ede4","3e8769e4d19f34d360cc95c037524a6c252c6b851729309bf069aac9eb9bda84","過年休幾天？Google、LINE 營業時間改哪裡","過年連休 6 天以內和 7 天以上，Google 的設法不一樣。官網、FB、IG、LINE 各改哪裡，附可複製的休假公告和開工檢查清單。"],
  ["why-chatgpt-not-showing-my-shop-price","官方 LINE @954pwtpz",[1,4],"143295032e3064dc3818c0798c8ae67dc0a5c969cdb97825322e30869fb04a92","7ec3de067bddc1a89871bd9a7d53c5caf4a40b92c99a2b27ace35c9dd9856876","ChatGPT 搜得到別家價錢，我的店怎麼沒有？","AI 講的價錢、地址從哪裡來，價目表放圖片讀不讀得到，自己怎麼測、講舊價錢怎麼改，還有今天可以先做的三件事。"],
  ["what-are-keywords-from-seo-vendor","把店名和地區傳來問我",[11,8],"e8a4332468dcf9e0f6b7dbced0ffa5c5720c739ee302acb59f9f19353078623b","89e74dbcc799d6a2b8f17f4ddc15045c09e058f1e4b4a34e5611643e71cf4927","廠商說做了好幾組關鍵字，是做了什麼？","廠商說的關鍵字，常見有三種：搜尋廣告、網頁上的字、後台關鍵字欄。各自要不要錢、停了會怎樣、簽約前問哪四句，還有怎麼自己查客人搜什麼字。"]
];
// link-ship-geo-1（總經理 2027-01-01 裁定）：只拿掉後來核定加上的整句，原文與出處仍逐字核對。
const linkShip = ["<p>想看看官網首頁有沒有把服務寫清楚，可以<a href=\"/#quick-check\">貼上網址，免費看分數</a>。</p>"];
const body = html => linkShip.reduce((s, x) => s.replace(x, ""), html.slice(html.indexOf("<h1>")).split("<div data-share-end>")[0]
  .replace(/<div class="subpage-meta">[\s\S]*?<\/div>/, "").replace(/<button\b.*?<\/button>/g, ""));
const plain = s => s.replace(/<[^>]*>/g, "").replaceAll("&amp;", "&");
const related = html => html.match(/<nav aria-label="延伸閱讀">([\s\S]*?)<\/nav>/)[1];

for (const [i, [slug, contact, prior, textHash, sourceHash, title, desc]] of guides.entries()) {
  const path = "/guides/" + slug + "/", url = "https://anangeo.com" + path;
  test(slug + " 核定稿逐字、出處、LINE、分享與結構化資料", () => {
    const html = page(slug), content = body(html);
    const blocks = plain(content).split("\n").map(s => s.trim()).filter(Boolean);
    assert.ok(html.includes("<title>" + title + "｜阿男 GEO 實戰工坊</title>"));
    assert.ok(html.includes('<meta name="description" content="' + desc + '">'));
    assert.match(html, /<button [^>]*>複製<\/button>/);
    assert.equal(hash(blocks.join("\n")), textHash);
    const links = [...content.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(m => [m[2], plain(m[1])]);
    assert.deepEqual(links.filter(l => l[1] === lineUrl), contact ? [[contact, lineUrl]] : []);
    const sources = links.filter(l => l[1] !== lineUrl);
    assert.equal(hash(JSON.stringify(sources)), sourceHash);
    assert.ok(html.includes('<link rel="canonical" href="' + url + '">'));
    assert.match(html, /作者：阿男<\/span>\s*<span>發布日期：2027-01-01<\/span>/);
    assert.match(html, /<script src="\/share-panel.js" defer>/);
    assert.equal(html.split("data-share-end").length, 2);
    const nodes = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .flatMap(m => JSON.parse(m[1])["@graph"]);
    const get = type => nodes.find(node => node["@type"] === type);
    const article = get("Article");
    assert.deepEqual(article.citation, [...new Set(sources.map(l => l[1]))]);
    assert.equal(article.headline, blocks[0]);
    assert.equal(article.author.name, "阿男");
    assert.equal(article.datePublished.slice(0, 10), "2027-01-01");
    assert.equal(article.mainEntityOfPage["@id"], url + "#webpage");
    assert.equal(get("BreadcrumbList").itemListElement.at(-1).item, url);
    assert.deepEqual(get("FAQPage").mainEntity.flatMap(q => [q.name, q.acceptedAnswer.text]), blocks.slice(-6));
  });

  test(slug + " 六處索引、篇數及延伸閱讀雙向互連", () => {
    for (const [file, target] of [["sitemap.xml", "<loc>" + url + "</loc>"], ["rss.xml", "<link>" + url + "</link>"],
      ["llms.txt", url], ["llms-full.txt", url]]) assert.equal(read(file).split(target).length, 2, file);
    const item = read("rss.xml").split("<item>").find(s => s.includes(url)).split("</item>")[0];
    assert.ok(item.includes("<title>" + title + "</title>") && item.includes("<description>" + desc + "</description>"));
    // 兩份純文字索引依 Q8 使用核定介紹的摘句。頁面與 RSS 仍比對完整介紹。
    const excerpt = desc.replace(/^AI 講的價錢、地址從哪裡來，/, "");
    assert.ok(read("llms.txt").includes(title + "](" + url + "): " + excerpt));
    assert.ok(read("llms-full.txt").includes(url + "\n- 介紹：" + excerpt));
    assert.equal(JSON.parse(read("ai/summary.json")).pages.filter(p => p.url === url && p.path === path && p.title === title).length, 1);
    const all = read("all/index.html"), id = "g" + (12 + i);
    assert.equal(all.match(/data-guide-article="/g).length, 21);
    assert.ok(all.includes("全部 21 篇") && all.includes('data-guide="' + id + '"'));
    assert.ok(all.split('data-guide-article="' + id + '"')[1].split("</article>")[0].includes('href="' + path + '"'));
    for (const other of [...guides.map(g => g[0]), ...prior.map(n => old[n])]) {
      if (other === slug) continue;
      assert.ok(related(page(slug)).includes('href="/guides/' + other + '/"'));
      assert.ok(related(page(other)).includes('href="' + path + '"'));
    }
  });
}

test("核定稿無報價，免費項目名稱及官網價目對母表", () => {
  const plans = JSON.parse(read("../anan-fact-source/entities/anan-geo.json")).services_and_plans;
  assert.equal(plans.free_check_10s.value.amount, 0);
  for (const [slug] of guides) {
    const html = page(slug);
    assert.match(html, /href="\/#live-check">免費看網站分數<\/a>/);
    assert.doesNotMatch(html, /網站初檢|免費健檢|NT\$|[0-9][0-9,]*\s*元/);
  }
  const amounts = ["entry_audit_3800", "entry_rebuild_18000", "self_1p_month_590",
    "semi_8x2_4800", "semi_12x3_6800", "full_geo_16800"].map(k => plans[k].value.amount);
  const cost = body(page("geo-website-cost-small-business")).split("<h2>那我們怎麼收？</h2>")[1];
  const cells = [...cost.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1)
    .map(row => plain(row[1].match(/<td[^>]*>(.*?)<\/td>/)[1]));
  const money = n => n.toLocaleString("en-US");
  const [audit, rebuild, post, basic, plus, full] = amounts.map(money);
  assert.deepEqual(cells, ["免費", audit + " 元／一次", rebuild + " 元／一次", post + " 元／月",
    basic + " 或 " + plus + " 元／月", full + " 元／月"]);
});

test("全頁含 JSON-LD 不含本名、店家、同業或廠商識別字", () => {
  // 以字數分組的 SHA-256 前 16 碼，避免把個案寫進公開版本庫。
  const banned = new Map([
    [1, ["5867b96a83cb16fa"]],
    [2, ["5cc45675f9c4a375", "5d494415e9ae299e", "7d2e1602eaa71e18", "b774cc57987b521c", "535542786aa275e0", "7dad37afa474d9b7", "a1d7ae07e4e715a7", "64e3e79c1f4141b1", "828ed19b8183ff1a", "1b8120e5ede97ef6", "17ac542858c9ebc1", "df06c7679475af7d", "bb23a304198d4a4f", "4b1ef54bd8f772ed", "55f7b41999ec10d6", "9e1db20ff060cc5f", "b13eeca23b404201", "b4cee2bb42116785", "3556d272006967a8", "07d8a032ac5410b0", "b5ecacd81f7fe27e", "5a49763b2ec01aee"]],
    [3, ["79b77467905aed55", "d603530fd43a070b", "46dfb4744ad74dda", "30192f62b391df93", "8ee25c30bb90ee47", "26a3a9bd4cbc476f"]],
    [4, ["2e3cc68061e038c9", "a19fada969a9285b", "fd8efc3b3a900ae9", "f2343b4959199e13"]],
    [6, ["4d5b660943625c0a", "9ed142d60c4571b6", "652ec8953c6921e7", "f1ae29013736557d", "9e44a20625857734"]],
    [7, ["d5060622df8aab68", "98ac390f75a535c1", "1c6260701b8a58cc", "da3caa4f3b636d84"]],
    [8, ["6367ced05319094f", "4c6517404062cd7b", "d0d69da59cf7bbef", "edb34333660710e5", "03d634678f763bd9"]],
    [9, ["45262b00d740e17f"]],
    [10, ["c51e691749e7d1f7", "6d08df45a2a4e7c2"]],
    [5, ["8165fad4283b766c", "234f8b934612becb"]]
  ]);
  for (const [slug] of guides) {
    const html = page(slug).replace(/(?:%[a-f0-9]{2})+/gi, decodeURIComponent).toLowerCase();
    for (const [length, digests] of banned) {
      for (let i = 0; i <= html.length - length; i++) {
        assert.ok(!digests.includes(hash(html.slice(i, i + length)).slice(0, 16)), slug + " 位置 " + i);
      }
    }
  }
});

test("作者自取的指南短名不用禁用字，導覽、結構化資料與教學區一致", () => {
  const all = read("all/index.html");
  for (const [i, label] of ["春節營業時間", "ChatGPT 查店家資料", "廠商說的關鍵字"].entries()) {
    assert.doesNotMatch(label, /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時/);
    const html = page(guides[i][0]), n = 12 + i;
    assert.ok(html.includes('<li aria-current="page">' + label + "</li>"), label);
    assert.ok(html.includes('"name": "' + label + '"'), label);
    assert.match(all, new RegExp('data-guide="g' + n + '">\\S+ ' + label + "</button>"));
    assert.ok(all.includes("指南 " + n + "・" + label + "</span>"), label);
  }
});
