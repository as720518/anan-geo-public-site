// geo-desk-12（gd-12）：媒體／達人提案範本（1 頁＋事實包）。
// 驗收：可直接寄／標合作揭露／零禁字。
// 跑法：node --test --test-timeout=120000 test/geo-desk-12.test.js
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PITCH_KINDS,
  buildFactPack,
  buildPitch,
  formatPitch,
} from "../functions/lib/desk-pitch.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const FIXTURE = "test/fixtures/pitch-showdou-spa.json";
const facts = () => JSON.parse(readText(FIXTURE));

const BANNED = ["AI", "人工智慧", "優惠", "折扣", "限時"];
const MEAT = ["肉", "牛", "豬", "雞", "羊", "海鮮", "葷"];
const PLACEHOLDERS = ["[", "]", "XX", "○○", "填入", "請填", "TBD", "（待補）"];
const FACT_SOURCE = resolve(ROOT, "../anan-fact-source/entities/showdou-spa.json");

test("P1 媒體與達人各 1 頁：主旨、稱謂、署名、事實包都在，沒有待填欄位", () => {
  assert.deepEqual(
    PITCH_KINDS.map((k) => k.key),
    ["media", "creator"]
  );
  assert.deepEqual(
    PITCH_KINDS.map((k) => k.label),
    ["媒體", "達人"]
  );

  for (const kind of PITCH_KINDS) {
    const text = formatPitch(buildPitch(kind.key, { facts: facts() }));
    const letter = text.split("—— 事實包")[0];
    assert.match(letter, /^主旨：\S+/m, `${kind.label}缺主旨`);
    assert.ok(letter.includes("您好："), `${kind.label}缺稱謂`);
    assert.ok(letter.includes("阿男"), `${kind.label}缺署名`);
    assert.ok(letter.includes("GEO 實戰工坊"), `${kind.label}缺署名單位`);
    assert.ok(text.includes("事實包"), `${kind.label}缺事實包`);
    assert.ok(text.endsWith("\n"), `${kind.label}結尾不是換行`);

    const length = [...letter].length;
    assert.ok(length >= 250, `${kind.label}正文太短（${length} 字）`);
    assert.ok(length <= 900, `${kind.label}正文超過 1 頁（${length} 字）`);
    for (const bad of PLACEHOLDERS) {
      assert.ok(!text.includes(bad), `${kind.label}還有待填欄位「${bad}」`);
    }
  }
});

test("P2 事實包每列都有內容與來源，店名、地址、預約、價目、交通、規範齊全", () => {
  const pack = buildFactPack(facts());
  assert.equal(pack.tenant, "夏朵 SPA 美容美體");
  assert.ok(pack.items.length >= 12, `事實包只有 ${pack.items.length} 列`);

  for (const item of pack.items) {
    assert.ok(item.label && item.label.trim(), "有事實列沒有標題");
    assert.ok(item.value && item.value.trim(), `${item.label} 沒有內容`);
    assert.ok(item.source && item.source.trim(), `${item.label} 沒有來源`);
  }

  const labels = pack.items.map((i) => i.label).join("\n");
  for (const want of ["店名", "地址", "營業時間", "預約", "價目", "交通：捷運", "男賓與部位", "預約方式"]) {
    assert.ok(labels.includes(want), `事實包少了「${want}」`);
  }

  const flat = pack.items.map((i) => `${i.label}：${i.value}`).join("\n");
  for (const s of facts().services) {
    assert.ok(flat.includes(s.name), `事實包少了服務名稱 ${s.name}`);
    assert.ok(flat.includes(s.price), `事實包少了價格 ${s.price}`);
    assert.ok(flat.includes(s.duration), `事實包少了時間 ${s.duration}`);
  }
});

test("P3 媒體提案：付費廣編標「廣編／合作」，不要求只寫好話、不預審", () => {
  const text = formatPitch(buildPitch("media", { facts: facts() }));
  assert.match(text, /採訪提案/);
  for (const want of [
    "廣編／合作",
    "合作揭露",
    "不要求只寫好話",
    "不要求事先審稿",
    "不保證排名",
    "不買評論",
    "不給評論誘因",
  ]) {
    assert.ok(text.includes(want), `媒體提案少了「${want}」`);
  }
});

test("P4 達人提案：標「邀訪／合作」、無償互惠、不預審、引用先同意", () => {
  const text = formatPitch(buildPitch("creator", { facts: facts() }));
  for (const want of [
    "邀訪／合作",
    "合作揭露",
    "無償互惠",
    "不要求好話",
    "不預審稿件",
    "不指定角度",
    "引用你的內容前會先取得同意",
    "品牌方邀訪",
    "不是獨立推薦",
  ]) {
    assert.ok(text.includes(want), `達人提案少了「${want}」`);
  }
});

test("P5 紅線：不保證排名、不買評論、不給誘因，價格只出現事實包內的數字", () => {
  const pack = buildFactPack(facts());
  const flatPack = pack.items.map((i) => `${i.label}：${i.value}`).join("\n");

  for (const kind of PITCH_KINDS) {
    const text = formatPitch(buildPitch(kind.key, { facts: facts() }));
    assert.ok(text.includes("不保證排名"), `${kind.label}沒寫不保證排名`);
    assert.ok(text.includes("不買評論"), `${kind.label}沒寫不買評論`);
    assert.ok(text.includes("不給評論誘因"), `${kind.label}沒寫不給評論誘因`);
    for (const over of ["保證排名第一", "保證上榜", "絕對有效", "第一名"]) {
      assert.ok(!text.includes(over), `${kind.label}出現「${over}」`);
    }

    const prices = text.match(/NT\$[\d,]+/g) || [];
    assert.ok(prices.length > 0, `${kind.label}沒有價格`);
    for (const price of prices) {
      assert.ok(flatPack.includes(price), `${kind.label}出現事實包沒有的價格 ${price}`);
    }
  }
});

test("P6 零禁字、無肉類（模組、範例、README、兩種提案）", () => {
  const readme = readText("desk/README.md");
  const start = readme.indexOf("## 媒體／達人提案範本（gd-12）");
  const end = readme.indexOf("## 紅綠規則", start);
  const readmeSection = start >= 0 && end > start ? readme.slice(start, end) : "";
  assert.ok(readmeSection, "README 找不到 gd-12 段");

  const moduleText = readText("functions/lib/desk-pitch.js");
  const fixtureText = readText(FIXTURE);
  const mediaText = formatPitch(buildPitch("media", { facts: facts() }));
  const creatorText = formatPitch(buildPitch("creator", { facts: facts() }));

  for (const [name, blob] of [
    ["functions/lib/desk-pitch.js", moduleText],
    [FIXTURE, fixtureText],
    ["desk/README.md", readme],
    ["媒體提案", mediaText],
    ["達人提案", creatorText],
  ]) {
    for (const word of BANNED) {
      assert.ok(!blob.includes(word), `${name} 命中禁字「${word}」`);
    }
  }

  for (const [name, blob] of [
    ["functions/lib/desk-pitch.js", moduleText],
    [FIXTURE, fixtureText],
    ["gd-12 README 段", readmeSection],
    ["媒體提案", mediaText],
    ["達人提案", creatorText],
  ]) {
    for (const word of MEAT) {
      assert.ok(!blob.includes(word), `${name} 出現肉類字「${word}」`);
    }
  }
});

test(
  "P7 範例服務名稱、價格、時間與 anan-fact-source 母稿一致",
  { skip: existsSync(FACT_SOURCE) ? false : `找不到事實母稿：${FACT_SOURCE}` },
  () => {
    const source = JSON.parse(readFileSync(FACT_SOURCE, "utf8"));
    const data = facts();

    for (const s of data.services) {
      const entry = source.services_and_plans[s.entityKey]?.value;
      assert.ok(entry, `母稿沒有 ${s.entityKey}`);
      assert.equal(s.name, entry.name, `${s.entityKey} 名稱不符`);
      assert.equal(s.price, `NT$${entry.amount.toLocaleString("en-US")}`, `${s.entityKey} 價格不符`);
      assert.equal(s.duration, entry.duration, `${s.entityKey} 時間不符`);
    }

    const overview = source.services_and_plans.price_catalog_overview.value;
    assert.equal(overview.total_items, 44);
    assert.equal(overview.price_range, "NT$50 - NT$3,980");
    assert.ok(data.priceOverview.value.includes("44 項"));
    assert.ok(data.priceOverview.value.includes("NT$50–NT$3,980"));
    assert.ok(data.priceOverview.value.includes("2026-12-02"));
  }
);

test("P8 CLI 可直接輸出提案；未知類型離開碼 2", () => {
  const ok = spawnSync(
    process.execPath,
    ["scripts/desk-pitch.mjs", "media", FIXTURE],
    { cwd: ROOT, encoding: "utf8" }
  );
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^主旨：/m);
  assert.ok(ok.stdout.includes("廣編／合作"));
  assert.ok(ok.stdout.includes("事實包"));

  const bad = spawnSync(process.execPath, ["scripts/desk-pitch.mjs", "nope"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(bad.status, 2);
});
