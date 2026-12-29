import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { articleSlug, handleArticlesRequest, resetArticlesCache } from "../functions/lib/geo-articles.js";

const root = new URL("../", import.meta.url);
const origin = "https://anangeo.com";
const cover = origin + "/og-geo-20261229.jpg";
const free = origin + "/free/og-free.jpg";

// JPEG SOF0/1/2 records store the actual frame dimensions (baseline and progressive).
function dimensions(url) {
  const data = readFileSync(new URL(url.slice(origin.length + 1), root));
  if (url === cover) assert.ok(data.length <= 300_000, "分享圖超過 300 KB");
  assert.equal(data.readUInt16BE(0), 0xffd8);
  for (let i = 2; i < data.length && data[i] === 0xff; i += 2 + data.readUInt16BE(i + 2)) {
    if ([0xc0, 0xc1, 0xc2].includes(data[i + 1])) {
      return [data.readUInt16BE(i + 7), data.readUInt16BE(i + 5)];
    }
  }
  assert.fail("找不到 JPEG 尺寸 " + url);
}

function check(html, expected) {
  assert.ok(!html.includes("og-cover.png"), "仍引用舊圖");
  const tags = [...html.matchAll(/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"/gi)];
  const values = key => tags.filter(m => m[1] === key).map(m => m[2]);
  assert.deepEqual(values("og:image"), [expected]);
  assert.deepEqual(values("twitter:image"), [expected]);
  const size = dimensions(expected);
  assert.deepEqual(size, [1200, 630]);
  assert.deepEqual(values("og:image:width"), [String(size[0])]);
  assert.deepEqual(values("og:image:height"), [String(size[1])]);
  assert.deepEqual(values("og:image:type"), ["image/jpeg"]);
  assert.ok(values("og:image:alt")[0]?.trim());
  if (expected === cover) {
    assert.match(values("og:image:alt")[0], /讓搜尋助理找得到你的店.*花店老闆.*玫瑰/);
    assert.deepEqual(values("twitter:image:alt"), values("og:image:alt"));
  }
}

test("全站 HTML 分享圖、替代文字及 JPEG 實際尺寸", t => {
  const errors = [];
  let count = 0;
  const files = globSync("**/*.html", { cwd: root, exclude: ["node_modules/**", "test/**", "desk/**"] });
  for (const file of files) {
    const html = readFileSync(new URL(file, root), "utf8");
    if (!html.includes("og:image") && !html.includes("twitter:image")) {
      if (html.includes("og-cover.png")) errors.push(file + " 仍引用舊圖");
      continue;
    }
    count++;
    try {
      const expected = file === "free/index.html" ? free : cover;
      check(html, expected);
      for (const [, url] of html.matchAll(/"(?:image|logo|primaryImageOfPage)"\s*:\s*"([^"]+)"/g)) {
        assert.equal(url, expected);
      }
    } catch (err) {
      errors.push(file + " " + err.message);
    }
  }
  t.diagnostic(`HTML ${files.length}，含分享圖 ${count}，全站異常 ${errors.length}`);
  assert.equal(errors.length, 0, errors.join("\n"));
  assert.ok(count >= 20);
});

test("文章列表、分類、單篇與 JSON-LD 使用通用圖，自訂圖保留自己的資訊", async t => {
  const posts = [
    { id: "example01", title: "小店日常", published_at: "2026-12-01" },
    { id: "example02", title: "自訂圖片", image_url: "https://example.org/post.webp", published_at: "2026-12-02" },
  ];
  resetArticlesCache();
  t.after(resetArticlesCache);
  t.mock.method(globalThis, "fetch", async () => Response.json({ promotions: posts }));
  async function page(path) {
    const res = await handleArticlesRequest(new Request(origin + "/articles/" + path), {});
    assert.equal(res.status, 200);
    return res.text();
  }
  check(await page(""), cover);
  check(await page("category/ai-search/"), cover);
  const single = await page(articleSlug(posts[0]) + "/");
  check(single, cover);
  const ld = JSON.parse(single.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld["@graph"].find(node => node["@type"] === "BlogPosting").image, cover);
  const custom = await page(articleSlug(posts[1]) + "/");
  assert.ok(custom.includes(`property="og:image" content="${posts[1].image_url}"`));
  assert.ok(custom.includes(`name="twitter:image" content="${posts[1].image_url}"`));
  assert.doesNotMatch(custom, /og:image:(?:width|height|type)|花店老闆/);
});
