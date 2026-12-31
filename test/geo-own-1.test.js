import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const body = "網址和雲端帳號用你的名字開，我們陪你弄好。你不會弄，也可以先放我們這邊，想拿回去時幫你搬一次，不另收錢。網址和主機的費用你直接付給雲端公司，我們不加價。";
const clause = "網站放哪裡：" + body;
const fee = "網域與主機照實際金額另付";

function checkText(text) {
  assert.ok(text.includes(fee), "缺少原有另付說明");
  assert.equal(text.split(clause).length - 1, 1, "網站放哪裡須逐字出現一次");
}

for (const [path, selector] of [
  ["index.html", /<article class="price-card shop-plan">[\s\S]*?<\/article>/],
  ["all/index.html", /<article [^>]*data-plan-id="entry-rebuild">[\s\S]*?<\/article>/],
  ["ai-instructions/index.html", /小型官網 GEO 地基一次改造（現售）[\s\S]*?<\/tr>/],
]) {
  const html = read(path);
  test(path + " 18,000 方案交件後列明帳號歸屬、搬移與付款", () => {
    const card = html.match(selector)[0];
    assert.match(card, /18,000/);
    assert.ok(card.includes(fee));
    const paragraph = card.match(/付清交件後，網站歸店家。<\/p>\s*<p[^>]*><strong>網站放哪裡<\/strong>\s*([^<]+)<\/p>/);
    assert.equal(paragraph?.[1], body);
  });

  test(path + " JSON-LD 18,000 Offer 同步", () => {
    const service = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .flatMap(m => JSON.parse(m[1])["@graph"]).find(node => node["@type"] === "Service");
    const offers = service.offers ?? service.hasOfferCatalog.itemListElement;
    checkText(offers.find(o => Number(o.priceSpecification.price) === 18000).description);
  });
}

test("summary 與 ARD 的 18,000 方案同步", () => {
  const plan = JSON.parse(read("ai/summary.json")).pricing.find(p => p.id === "entry_rebuild_18000");
  const ard = JSON.parse(read(".well-known/ard.json")).planScopes["entry-rebuild"];
  for (const scope of [plan.scope, ard]) {
    assert.ok(scope.excludes.includes(fee));
    assert.equal(scope.hosting, clause);
  }
  checkText(plan.note);
});

for (const path of ["llms.txt", "llms-full.txt"]) {
  test(path + " 18,000 方案與長版問答同步", () => {
    const lines = read(path).split("\n");
    checkText(lines.find(s => s.startsWith("- ") && s.includes("小型官網 GEO 地基一次改造") && s.includes("NT$18,000")));
    if (path === "llms-full.txt") checkText(lines.find(s => s.startsWith("5. **NT$18,000")));
  });
}

test("首頁三種介紹都含改造價與明細提示，最多 80 字", () => {
  const html = read("index.html");
  for (const key of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    const text = html.match(new RegExp('<meta ' + key + ' content="([^"]+)">'))[1];
    assert.ok(text.includes("官網改造 18,000 元，列出包含什麼"), key);
    assert.ok([...text].length <= 80, key);
  }
});
