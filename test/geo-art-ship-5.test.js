import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const page = slug => read("guides/" + slug + "/index.html");
const hash = s => createHash("sha256").update(s).digest("hex");
const lineUrl = "https://line.me/R/ti/p/@954pwtpz";
const old = {"9":"geo-website-cost-small-business","11":"questions-before-hiring-geo-or-web-vendor","13":"why-chatgpt-not-showing-my-shop-price","15":"ai-recommend-self-test","16":"ai-found-can-customers-book","18":"already-have-website-seo-need-geo"};
// 核定稿分隔線前的逐行純文字與依序的 [連結文字, URL] 分別凍結。只去除 Markdown 標記及自動序號。
const guides = [
  ["what-is-geo-for-small-shops","GEO 入門","ai",[15,18],"5ff29c6229bb53c1143a6f41cf8e1845e3ef9e6105786189e81be8dbac0a05b6","8f6575afee6a42413c577f5ee2113bbe3d6b857d672607238b9528a4327d6ebc","GEO 是什麼？跟我開店有什麼關係？","GEO 就是查清楚客人問 AI 時，你的店在不在答案裡、講得對不對。用一間修車店當例子，講它在做什麼、做不到什麼，哪些店可以先不做。"],
  ["facebook-boost-post-or-geo","臉書推廣","maps",[16,13],"d46089542836dc5d5e72759cb80828069b5e7143fa2b68808b8ece1a2c831597","de6f7a8991e65bc6bc7d2306c0edbbe1c5cdb41e7612843b05e839408027132d","臉書叫我花錢推廣，要投嗎？GEO 能取代嗎？","廣告和 GEO 差在哪、加強推廣按鈕和廣告管理員怎麼選，按之前先確認五件事。想試投，有一張先寫好花多少、哪天停的紙條。"],
  ["free-website-or-hire-someone","免費做網站","cost",[9,11],"37a07f7ce67646c937d484d63c528f2bea463a3ed018cf92a64ec01a23134487","cc2b027a836074d99b765bc88e3985144c7bd3d9d954e3ee80328f41db92a7ae","免費工具這麼多，小店做網站還要花錢嗎？","免費的可以做到哪裡、有哪些限制，哪些一定會花錢。自己做、先不做、請人做，三種情況分開看，附上線前後要檢查的六件事。"]
];
const body = html => html.slice(html.indexOf("<h1>")).split("<div data-share-end>")[0]
  .replace(/<div class="subpage-meta">[\s\S]*?<\/div>/, "").replace(/<button\b.*?<\/button>/g, "");
const plain = s => s.replace(/<[^>]*>/g, "").replaceAll("&amp;", "&");
const related = html => html.match(/<nav aria-label="延伸閱讀">([\s\S]*?)<\/nav>/)[1];

for (const [i, [slug, label, group, prior, textHash, sourceHash, title, desc]] of guides.entries()) {
  const path = "/guides/" + slug + "/", url = "https://anangeo.com" + path;
  test(slug + " 核定稿逐字、出處、LINE、分享與結構化資料", () => {
    const html = page(slug), content = body(html);
    const blocks = plain(content).split("\n").map(s => s.trim()).filter(Boolean);
    assert.ok(html.includes("<title>" + title + "｜阿男 GEO 實戰工坊</title>"));
    assert.ok(html.includes('<meta name="description" content="' + desc + '">'));
    assert.equal((html.match(/<button [^>]*>複製<\/button>/g) || []).length, [2, 1, 1][i]);
    assert.equal((content.match(/<table /g) || []).length, [0, 1, 0][i]);
    assert.ok(html.split("<footer")[1].includes('href="' + lineUrl + '" target="_blank" rel="noopener noreferrer">看到寫錯的地方，請用 LINE 告訴我</a>'));
    assert.equal(hash(blocks.join("\n")), textHash);
    const links = [...content.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(m => [m[2], plain(m[1])]);
    assert.deepEqual(links.filter(l => l[1] === lineUrl), [["官方 LINE @954pwtpz", lineUrl]]);
    const sources = links.filter(l => l[1] !== lineUrl);
    assert.equal(hash(JSON.stringify(sources)), sourceHash);
    assert.ok(html.includes('<link rel="canonical" href="' + url + '">'));
    assert.match(html, /作者：阿男<\/span>\s*<span>發布日期：2027-01-02<\/span>/);
    assert.match(html, /<script src="\/share-panel.js" defer>/);
    assert.equal(html.split("data-share-end").length, 2);
    const nodes = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .flatMap(m => JSON.parse(m[1])["@graph"]);
    const get = type => nodes.find(node => node["@type"] === type);
    const article = get("Article");
    assert.deepEqual(article.citation, [...new Set(sources.map(l => l[1]))]);
    assert.equal(article.headline, blocks[0]);
    assert.equal(article.author.name, "阿男");
    assert.equal(article.datePublished.slice(0, 10), "2027-01-02");
    assert.equal(article.mainEntityOfPage["@id"], url + "#webpage");
    assert.deepEqual(get("BreadcrumbList").itemListElement.map(c => [c.position, c.name, c.item]), [
      [1, "首頁", "https://anangeo.com/"], [2, "實用文章", "https://anangeo.com/guides/"], [3, label, url]
    ]);
    assert.ok(html.includes('<a href="/guides/">實用文章</a>'));
    assert.ok(html.split("<div data-share-end>")[1].includes('href="/guides/#' + group + '"'));
    const faq = content.split('id="faq">')[1];
    const visible = [...faq.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/g)].map(m => [m[1], plain(m[2])]);
    assert.equal(visible.length, 3);
    assert.deepEqual(get("FAQPage").mainEntity.map(q => [q.name, q.acceptedAnswer.text]), visible);
  });

  test(slug + " 目錄及六處索引、篇數及延伸閱讀雙向互連", () => {
    for (const [file, target] of [["sitemap.xml", "<loc>" + url + "</loc>"], ["rss.xml", "<link>" + url + "</link>"],
      ["llms.txt", url], ["llms-full.txt", url]]) assert.equal(read(file).split(target).length, 2, file);
    const item = read("rss.xml").split("<item>").find(s => s.includes(url)).split("</item>")[0];
    assert.ok(item.includes("<title>" + title + "</title>") && item.includes("<description>" + desc + "</description>"));
    const section = read("guides/index.html").split('aria-labelledby="' + group + '"')[1].split("</section>")[0];
    const headline = page(slug).match(/<h1>(.*?)<\/h1>/)[1];
    assert.ok(section.includes('<a href="' + path + '">' + headline + '</a>') && section.includes("<p>" + desc + "</p>"));
    // Q8 及方案頁代名詞限制，入門篇教學卡與純文字索引摘錄原稿首段。
    const excerpt = group === "ai" ? "客人問 ChatGPT、Gemini「附近哪家好」，答案裡有沒有你、講得對不對？GEO 就是查清楚這兩件事，把資料整理好。" : desc;
    assert.ok(read("llms.txt").includes(title + "](" + url + "): " + excerpt));
    assert.ok(read("llms-full.txt").includes(url + "\n- 介紹：" + excerpt));
    assert.equal(JSON.parse(read("ai/summary.json")).pages.filter(p => p.url === url && p.path === path && p.title === title).length, 1);
    const all = read("all/index.html"), id = "g" + (19 + i);
    assert.equal(all.match(/data-guide-article="/g).length, 21);
    assert.ok(all.includes("全部 21 篇") && all.includes('data-guide="' + id + '"'));
    const card = all.split('data-guide-article="' + id + '"')[1].split("</article>")[0];
    assert.ok(card.includes('href="' + path + '"') && card.includes(excerpt));
    assert.match(read("llms.txt"), /全站 21 篇/);
    assert.match(read("llms-full.txt"), /二十一篇實戰教學/);
    for (const other of [...guides.map(g => g[0]), ...prior.map(n => old[n])]) {
      if (other === slug) continue;
      assert.ok(related(page(slug)).includes('href="/guides/' + other + '/"'));
      assert.ok(related(page(other)).includes('href="' + path + '"'));
    }
  });
}

test("核定稿金額僅為虛構服務及第三方續約費，免費項目名稱及官網價目對母表", () => {
  const plans = JSON.parse(read("../anan-fact-source/entities/anan-geo.json")).services_and_plans;
  assert.equal(plans.free_check_10s.value.amount, 0);
  for (const [slug] of guides) {
    const html = page(slug);
    assert.match(html, /href="\/#live-check">免費看網站分數<\/a>/);
    assert.doesNotMatch(html, /網站初檢|免費健檢|人工智慧|優惠|折扣|限時|NT\$/);
    assert.deepEqual(plain(body(html)).match(/[0-9][0-9,]*\s*元/g) || [], ({
      "what-is-geo-for-small-shops": ["350 元"], "facebook-boost-post-or-geo": [],
      "free-website-or-hire-someone": ["744 元", "200 元"]
    })[slug]);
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
  for (const [i, label] of guides.map(g => g[1]).entries()) {
    assert.doesNotMatch(label, /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])|人工智慧|優惠|折扣|限時/);
    const html = page(guides[i][0]), n = 19 + i;
    assert.ok(html.includes('<li aria-current="page">' + label + "</li>"), label);
    assert.ok(html.includes('"name": "' + label + '"'), label);
    assert.match(all, new RegExp('data-guide="g' + n + '">\\S+ ' + label + "</button>"));
    assert.ok(all.includes("指南 " + n + "・" + label + "</span>"), label);
  }
});
