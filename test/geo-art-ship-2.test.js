import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const page = slug => read("guides/" + slug + "/index.html");
const hash = s => createHash("sha256").update(s).digest("hex");
const lineUrl = "https://line.me/R/ti/p/@954pwtpz";
const old = { 1: "why-ai-misses-your-site", 4: "ai-wrong-price-detective", 8: "website-contract-expired-not-renewing" };
// 核定稿「---」前去 Markdown、清單自動序號。表格逐格、引文逐行，另核對連結文字與目的地的有序配對。
const guides = [
  ["geo-website-cost-small-business", "把項目傳來問我", [8, 4], "d74c40e1426ed0144b55c8474bb6cb2190d1c301aae3ee255c4bc320cec9bfae", "1865c095a199b2e81f50c4849d1e69a67a5a9fae3698cf149b51d95c049a5618"],
  ["why-competitors-rank-higher-google-maps", "把店名和地區傳給我", [1, 8], "067097f8677c0b1eab58d487423f45dd22bba31c6491f1c792bd459e369feebf", "4700d4f2c6fdbb9157add1f0daa5a47e0947ababd48488b53f6ff1ab763960a9"],
  ["questions-before-hiring-geo-or-web-vendor", "不確定再來問我", [8], "93dde25be3aaa0f2c3a40821fead87e6f8a05431acb5a600078d65c61ac77916", "691aeab5084db44f4410a5e651cef8134c7ef6e5d094d2673bac2ff446a46c68"]
];
// link-ship-geo-1（總經理 2027-01-01 裁定）：只拿掉後來核定加上的整句，原文與出處仍逐字核對。
const linkShip = ["<p><a href=\"/#pricing\">首頁的價目表</a>把自己發文跟請人代發的月費列在一起，方便你比。</p>", "<p>拿我的報價來比時，可以對照<a href=\"/all/#services\">完整價目表</a>，把一次付的錢和每月要付的錢分開算。</p>"];
const body = html => linkShip.reduce((s, x) => s.replace(x, ""), html.slice(html.indexOf("<h1>")).split("<div data-share-end>")[0]
  .replace(/<div class="subpage-meta">[\s\S]*?<\/div>/, "").replace(/<button\b.*?<\/button>/g, ""));
const plain = s => s.replace(/<[^>]*>/g, "").replaceAll("&amp;", "&");
const related = html => html.match(/<nav aria-label="延伸閱讀">([\s\S]*?)<\/nav>/)[1];

for (const [i, [slug, contact, prior, textHash, sourceHash]] of guides.entries()) {
  const path = "/guides/" + slug + "/", url = "https://anangeo.com" + path;
  test(slug + " 核定稿逐字、出處、LINE、分享與結構化資料", () => {
    const html = page(slug), content = body(html);
    const blocks = plain(content).split("\n").map(s => s.trim()).filter(Boolean);
    assert.equal(hash(blocks.join("\n")), textHash);
    const links = [...content.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(m => [m[2], plain(m[1])]);
    assert.deepEqual(links.filter(l => l[1] === lineUrl), [[contact, lineUrl]]);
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
    const title = page(slug).match(/<title>(.*?)｜/)[1];
    assert.equal(JSON.parse(read("ai/summary.json")).pages.filter(p => p.url === url && p.path === path && p.title === title).length, 1);
    const all = read("all/index.html"), id = "g" + (9 + i);
    assert.equal(all.match(/data-guide-article="/g).length, 18);
    assert.ok(all.includes("全部 18 篇") && all.includes('data-guide="' + id + '"'));
    assert.ok(all.split('data-guide-article="' + id + '"')[1].split("</article>")[0].includes('href="' + path + '"'));
    for (const other of [...guides.map(g => g[0]), ...prior.map(n => old[n])]) {
      if (other === slug) continue;
      assert.ok(related(page(slug)).includes('href="/guides/' + other + '/"'));
      assert.ok(related(page(other)).includes('href="' + path + '"'));
    }
  });
}

test("本店方案、首年與續年合計、健檢折抵、簽約篇報價逐項對母表", () => {
  const plans = JSON.parse(read("../anan-fact-source/entities/anan-geo.json")).services_and_plans;
  const amount = key => plans[key].value.amount;
  const audit = plans.entry_audit_3800.value, rebuild = plans.entry_rebuild_18000.value;
  const post = amount("self_1p_month_590"), basic = amount("semi_8x2_4800"), plus = amount("semi_12x3_6800");
  const money = n => n.toLocaleString("en-US");
  const cost = body(page(guides[0][0])).split("<h2>那我們怎麼收？</h2>")[1];
  const rows = [...cost.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1)
    .map(row => [...row[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].slice(0, 2).map(m => plain(m[1])));
  assert.equal(amount("free_check_10s"), 0);
  assert.deepEqual(rows, [
    ["免費看網站分數", "免費"], ["GEO 健檢", money(audit.amount) + " 元／一次"],
    ["小型官網改造", money(rebuild.amount) + " 元／一次"], ["發文幫手", money(post) + " 元／月"],
    ["半代操", money(basic) + " 或 " + money(plus) + " 元／月"], ["全代操", money(amount("full_geo_16800")) + " 元／月"]
  ]);
  assert.equal(rebuild.amount - audit.amount, audit.upgrade_diff_amount);
  assert.equal(rebuild.after_audit_credit_twd, audit.upgrade_diff_amount);
  const prices = s => [...plain(s).matchAll(/(\d[\d,]*) 元/g)].map(m => Number(m[1].replaceAll(",", "")));
  assert.deepEqual(prices(cost), [audit.amount, rebuild.amount, post, plus, basic, plus, amount("full_geo_16800"),
    plus, audit.amount, rebuild.amount + 12 * post, 12 * post, audit.amount, audit.upgrade_diff_amount]);
  assert.deepEqual(prices(body(page(guides[2][0]))), [rebuild.amount, basic, rebuild.amount]);
});

test("全頁含 JSON-LD 不含本名、店家、同業或廠商識別字", () => {
  // 以字數分組的 SHA-256 前 16 碼，避免把個案寫進公開版本庫。
  const banned = new Map([
    [1, ["5867b96a83cb16fa"]],
    [2, ["5cc45675f9c4a375", "5d494415e9ae299e", "7d2e1602eaa71e18", "b774cc57987b521c", "535542786aa275e0", "7dad37afa474d9b7", "a1d7ae07e4e715a7", "64e3e79c1f4141b1", "828ed19b8183ff1a", "1b8120e5ede97ef6", "17ac542858c9ebc1", "df06c7679475af7d", "bb23a304198d4a4f", "4b1ef54bd8f772ed", "55f7b41999ec10d6", "9e1db20ff060cc5f", "b13eeca23b404201", "b4cee2bb42116785", "3556d272006967a8"]],
    [3, ["79b77467905aed55", "d603530fd43a070b", "46dfb4744ad74dda", "30192f62b391df93", "8ee25c30bb90ee47", "26a3a9bd4cbc476f"]],
    [4, ["2e3cc68061e038c9", "a19fada969a9285b", "fd8efc3b3a900ae9"]],
    [6, ["4d5b660943625c0a", "9ed142d60c4571b6", "652ec8953c6921e7", "f1ae29013736557d", "9e44a20625857734"]],
    [7, ["d5060622df8aab68", "98ac390f75a535c1", "1c6260701b8a58cc", "da3caa4f3b636d84"]],
    [8, ["6367ced05319094f", "4c6517404062cd7b", "d0d69da59cf7bbef"]],
    [9, ["45262b00d740e17f"]],
    [10, ["c51e691749e7d1f7", "6d08df45a2a4e7c2"]]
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
