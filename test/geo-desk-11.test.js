// geo-desk-11（gd-11）：對外禁字檢查。
// 驗收：命中即擋／範例 10 句過／接進 gd-04。
// 跑法：node --test --test-timeout=120000 test/geo-desk-11.test.js
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FORBIDDEN_TERMS,
  assertCleanText,
  findForbidden,
  scanForbidden,
} from "../functions/lib/desk-forbidden.js";
import { renderDeskPage } from "../functions/lib/desk-page.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));
const readText = (p) => readFileSync(resolve(ROOT, p), "utf8");
const clone = (v) => JSON.parse(JSON.stringify(v));

const SAMPLE_PATH = "test/fixtures/desk-forbidden-samples.json";
const EXAMPLE_PATH = "desk/_example/desk.json";
const EXAMPLE_PAGE = "desk/_example/index.html";
const MODULE_PATH = "functions/lib/desk-forbidden.js";
const RENDER_CLI = "scripts/desk-render.mjs";
const CHECK_CLI = "scripts/desk-forbidden-check.mjs";

test("K1 五個禁字都命中，並回報出現位置", () => {
  const samples = readJson(SAMPLE_PATH);

  for (const term of FORBIDDEN_TERMS) {
    const hit = findForbidden(`前一句${term}後一句`);
    assert.equal(hit.length, 1, `${term} 應命中一次`);
    assert.equal(hit[0].term, term);
    assert.equal(hit[0].index, 3, `${term} 的位置要正確`);
  }

  // 範例檔的 5 句「該擋」各對應一個禁字，每一句都會被擋。
  assert.equal(samples.blocked.length, 5);
  for (const item of samples.blocked) {
    const hits = findForbidden(item.text);
    assert.ok(hits.length > 0, `範例應被擋：${item.text}`);
    assert.ok(
      hits.some((h) => h.term === item.term),
      `${item.text} 應命中「${item.term}」`,
    );
  }
});

test("K2 英文單詞不誤判：只有獨立的 AI 才擋", () => {
  for (const text of ["MAIL 通知", "PAINT 課程", "AIGC 工具", "trail 步道", "said 他說"]) {
    assert.deepEqual(findForbidden(text), [], `${text} 不該誤判`);
  }
  assert.equal(findForbidden("用 AI 整理").length, 1);
  assert.equal(findForbidden("ai 小寫不算").length, 0);
  assert.equal(findForbidden("AI-01 編號").length, 1);
});

test("K3 範例 10 句全部通過，且不含肉類字", () => {
  const samples = readJson(SAMPLE_PATH);
  assert.equal(samples.allowed.length, 10, "範例要剛好 10 句");
  const meat = /肉|牛|豬|雞|羊|海鮮|葷/;

  for (const text of samples.allowed) {
    assert.ok(typeof text === "string" && text.trim().length > 0, "範例要是非空字串");
    assert.deepEqual(findForbidden(text), [], `範例不該被擋：${text}`);
    assert.ok(!meat.test(text), `範例不放肉類：${text}`);
    assert.equal(assertCleanText(text, "範例"), text, "通過時原樣回傳");
  }
});

test("K4 命中即擋：renderDeskPage 丟錯，不產生頁面（接進 gd-04）", () => {
  const desk = clone(readJson(EXAMPLE_PATH));
  desk.cells.researched.note = "本週有限時方案，歡迎詢問。";

  assert.throws(
    () => renderDeskPage(desk),
    (err) => {
      assert.equal(err.name, "DeskForbiddenError");
      assert.equal(err.code, "FORBIDDEN_TERM");
      assert.match(err.message, /限時/);
      assert.match(err.message, /cells\.researched\.note/);
      return true;
    },
  );

  // 範例資料本身乾淨，照常產頁。
  const html = renderDeskPage(readJson(EXAMPLE_PATH));
  assert.match(html, /<html lang="zh-Hant">/);
  assert.deepEqual(scanForbidden(readJson(EXAMPLE_PATH)), [], "範例資料要零禁字");
});

test("K5 掃描整份 desk 會回報欄位路徑", () => {
  const desk = clone(readJson(EXAMPLE_PATH));
  desk.cells.published.items[0].title = "AI 服務說明";
  desk.cells.next.actions[1].action = "加開折扣時段";

  const hits = scanForbidden(desk);
  assert.deepEqual(
    hits.map((h) => `${h.path}:${h.term}`).sort(),
    ["cells.next.actions[1].action:折扣", "cells.published.items[0].title:AI"],
  );
});

test("K6 CLI 命中就不寫檔（離開碼 3）；乾淨的檔可寫", () => {
  const dir = mkdtempSync(join(tmpdir(), "desk-forbidden-"));
  const dirty = join(dir, "dirty.json");
  const clean = join(dir, "clean.json");
  const outDirty = join(dir, "dirty.html");
  const outClean = join(dir, "clean.html");

  const dirtyDesk = clone(readJson(EXAMPLE_PATH));
  dirtyDesk.cells.researched.note = "本月有優惠，請把握。";
  writeFileSync(dirty, JSON.stringify(dirtyDesk), "utf8");
  writeFileSync(clean, JSON.stringify(readJson(EXAMPLE_PATH)), "utf8");

  try {
    const blocked = spawnSync(process.execPath, [resolve(ROOT, RENDER_CLI), dirty, outDirty], {
      encoding: "utf8",
    });
    assert.equal(blocked.status, 3, blocked.stderr);
    assert.match(blocked.stderr, /優惠/);
    assert.equal(existsSync(outDirty), false, "命中禁字不可留下 HTML");

    const ok = spawnSync(process.execPath, [resolve(ROOT, RENDER_CLI), clean, outClean], {
      encoding: "utf8",
    });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(existsSync(outClean), true, "乾淨的資料要能產頁");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("K7 獨立掃描 CLI：乾淨檔 0、命中檔 1", () => {
  const dir = mkdtempSync(join(tmpdir(), "desk-scan-"));
  const clean = join(dir, "clean.md");
  const dirty = join(dir, "dirty.md");
  writeFileSync(clean, "第一次來請提前十分鐘。\n", "utf8");
  writeFileSync(dirty, "第一行\n本週限時方案\n", "utf8");

  try {
    const ok = spawnSync(process.execPath, [resolve(ROOT, CHECK_CLI), clean], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /0 命中/);

    const hit = spawnSync(process.execPath, [resolve(ROOT, CHECK_CLI), dirty], { encoding: "utf8" });
    assert.equal(hit.status, 1, hit.stderr);
    assert.match(hit.stdout, /限時/);
    assert.match(hit.stdout, /:2:/, "要報行號");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("K8 對外檔案與範例頁零禁字", () => {
  // 模組與測試範例本身就必須寫出禁字才能檢查，不算對外檔案。
  const files = [RENDER_CLI, CHECK_CLI, EXAMPLE_PAGE, EXAMPLE_PATH, "desk/README.md"];
  for (const p of files) {
    assert.deepEqual(scanForbidden(readText(p)), [], `${p} 命中禁字`);
  }
});
