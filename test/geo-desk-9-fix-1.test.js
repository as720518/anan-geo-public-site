// geo-desk9-fix-1：驗證 gd-09 題庫回寫承接檢查（checkWorkbenchLibrarySync）
// 與產生器降版保護（planLibraryWriteback / desk-run-gd09.mjs --write-library）。
// 跑法：node --test --test-timeout=120000 test/geo-desk-9-fix-1.test.js
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as gd09 from "../functions/lib/desk-run-gd09.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DESK_LIB_PATH = resolve(ROOT, "desk/showdou-spa/question-library.json");
const WB_DIR = resolve(ROOT, "../anan-geo-workbench/work/showdou-spa");
const WB_LIB_PATH = resolve(WB_DIR, "question_library.json");
const SCRIPT_PATH = resolve(ROOT, "scripts/desk-run-gd09.mjs");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));

function runCliAsync(args, envExtra = {}, timeoutMs = 15000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...envExtra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectPromise(new Error(`CLI 逾時超過 ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      rejectPromise(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolvePromise({ code, signal, stdout, stderr });
    });
  });
}

test("F1 真實題庫承接：工作台現行版（revision 3、20 題、4 筆歷史）完整承接 gd-09 回寫", () => {
  assert.equal(typeof gd09.checkWorkbenchLibrarySync, "function", "應匯出 checkWorkbenchLibrarySync");
  const baseline = readJson(DESK_LIB_PATH);
  assert.equal(existsSync(WB_LIB_PATH), true, "本機工作台題庫必須存在");
  const applied = readJson(WB_LIB_PATH);

  const res = gd09.checkWorkbenchLibrarySync(applied, baseline);
  assert.equal(res.ok, true, `應通過承接檢查：${JSON.stringify(res.errors)}`);
  assert.equal(res.mode, "evolved");
  assert.equal(res.revision, applied.revision);
  assert.equal(res.entryCount, applied.entries.length);
  assert.equal(res.historyCount, applied.history.length);
  assert.deepEqual(res.modifiedIds, ["Q35", "Q37", "Q42"]);
  assert.deepEqual(res.addedIds, ["Q43", "Q44", "Q45", "Q46", "Q47", "Q48"]);
});

test("F2 歷史版本對照：rev 1 完全相符、rev 2/3 中間備份皆過、rev 0 必攔", () => {
  assert.equal(typeof gd09.checkWorkbenchLibrarySync, "function", "應匯出 checkWorkbenchLibrarySync");
  const baseline = readJson(DESK_LIB_PATH);

  // rev 1 完全相同 → exact 模式
  const exactRes = gd09.checkWorkbenchLibrarySync(clone(baseline), baseline);
  assert.equal(exactRes.ok, true);
  assert.equal(exactRes.mode, "exact");
  assert.deepEqual(exactRes.modifiedIds, []);
  assert.deepEqual(exactRes.addedIds, []);

  // 本機各歷史備份逐一驗證
  const bakRev0 = resolve(WB_DIR, "question_library.json.bak-20261204-gd-09");
  if (existsSync(bakRev0)) {
    const r0 = gd09.checkWorkbenchLibrarySync(readJson(bakRev0), baseline);
    assert.equal(r0.ok, false, "rev 0 尚未回寫 gd-09，必須判失敗");
  }
  const bakRev1 = resolve(WB_DIR, "question_library.json.bak-20261206-sd-daily-1");
  if (existsSync(bakRev1)) {
    const r1 = gd09.checkWorkbenchLibrarySync(readJson(bakRev1), baseline);
    assert.equal(r1.ok, true, `rev 1 備份應為 exact 通過：${JSON.stringify(r1.errors)}`);
    assert.equal(r1.mode, "exact");
  }
  const bakRev2 = resolve(WB_DIR, "question_library.json.bak-20261206-gm-stale3");
  if (existsSync(bakRev2)) {
    const r2 = gd09.checkWorkbenchLibrarySync(readJson(bakRev2), baseline);
    assert.equal(r2.ok, true, `rev 2 備份應為 evolved 通過：${JSON.stringify(r2.errors)}`);
    assert.equal(r2.mode, "evolved");
    assert.deepEqual(r2.modifiedIds, []);
  }
  const bakRev3 = resolve(WB_DIR, "question_library.json.bak-20261206-geo-merge-1206");
  if (existsSync(bakRev3)) {
    const r3 = gd09.checkWorkbenchLibrarySync(readJson(bakRev3), baseline);
    assert.equal(r3.ok, true, `rev 3 備份應為 evolved 通過：${JSON.stringify(r3.errors)}`);
    assert.equal(r3.mode, "evolved");
    assert.deepEqual(r3.modifiedIds, ["Q35", "Q37", "Q42"]);
  }
});

test("F3 嚴格防弱化：未留紀錄偷改、篡改 history[0]、刪題、重複題號、空白理由必擋", () => {
  assert.equal(typeof gd09.checkWorkbenchLibrarySync, "function", "應匯出 checkWorkbenchLibrarySync");
  const baseline = readJson(DESK_LIB_PATH);
  const current = readJson(WB_LIB_PATH);

  // 1) 同版號（rev 1）偷改一字但沒升版也沒加歷史 → 必失敗
  const silentRev1 = clone(baseline);
  silentRev1.entries[0].text = "偷偷改掉的題目";
  assert.equal(gd09.checkWorkbenchLibrarySync(silentRev1, baseline).ok, false);

  // 2) 升版後（rev 3）偷改未記在歷史的題目（Q36）→ 必失敗
  const silentRev3 = clone(current);
  const q36 = silentRev3.entries.find((e) => e.id === "Q36");
  q36.text = "未登記於歷史的偷改題文";
  const rSilent3 = gd09.checkWorkbenchLibrarySync(silentRev3, baseline);
  assert.equal(rSilent3.ok, false, "未在後續歷史記錄原題文的改動必須被擋下");
  assert.ok(rSilent3.errors.some((m) => m.includes("Q36")));

  // 3) 篡改 history[0]（gd-09 第一輪回寫紀錄）→ 必失敗
  const badHist0 = clone(current);
  badHist0.history[0].reason = "偽造理由";
  assert.equal(gd09.checkWorkbenchLibrarySync(badHist0, baseline).ok, false);

  // 4) 刪除任一 gd-09 題目（Q31）→ 必失敗
  const dropped = clone(current);
  dropped.entries = dropped.entries.filter((e) => e.id !== "Q31");
  const rDrop = gd09.checkWorkbenchLibrarySync(dropped, baseline);
  assert.equal(rDrop.ok, false);
  assert.ok(rDrop.errors.some((m) => m.includes("Q31")));

  // 5) 題號重複 → 必失敗
  const dup = clone(current);
  dup.entries.push({ ...dup.entries[0] });
  assert.equal(gd09.checkWorkbenchLibrarySync(dup, baseline).ok, false);

  // 6) 題型錯誤或空白題文或壞題號 → 必失敗
  const badType = clone(current);
  badType.entries.push({ id: "Q99", text: "新題", type: "invalid_type" });
  assert.equal(gd09.checkWorkbenchLibrarySync(badType, baseline).ok, false);

  const badId = clone(current);
  badId.entries.push({ id: "bad-id", text: "新題", type: "brand" });
  assert.equal(gd09.checkWorkbenchLibrarySync(badId, baseline).ok, false);

  const blankText = clone(current);
  blankText.entries.push({ id: "Q99", text: "   ", type: "brand" });
  assert.equal(gd09.checkWorkbenchLibrarySync(blankText, baseline).ok, false);

  // 7) 後續歷史缺理由或壞時間 → 必失敗
  const blankReason = clone(current);
  blankReason.history[1].reason = "   ";
  assert.equal(gd09.checkWorkbenchLibrarySync(blankReason, baseline).ok, false);

  const badAt = clone(current);
  badAt.history[1].at = "not-a-timestamp";
  assert.equal(gd09.checkWorkbenchLibrarySync(badAt, baseline).ok, false);
});

test("F4 邊界①：null／空值／缺欄位／非整數版號不崩潰並明確回報失敗", () => {
  assert.equal(typeof gd09.checkWorkbenchLibrarySync, "function", "應匯出 checkWorkbenchLibrarySync");
  assert.equal(typeof gd09.planLibraryWriteback, "function", "應匯出 planLibraryWriteback");
  const baseline = readJson(DESK_LIB_PATH);

  for (const bad of [
    null,
    undefined,
    "",
    123,
    [],
    {},
    { revision: "3", entries: [], history: [] },
    { revision: 1.5, entries: [], history: [] },
    { revision: -1, entries: [], history: [] },
    { revision: 1, entries: null, history: [] },
    { revision: 1, entries: [null], history: baseline.history },
    { revision: 1, entries: baseline.entries, history: null },
    { revision: 2, entries: baseline.entries, history: [baseline.history[0], null] },
  ]) {
    const res = gd09.checkWorkbenchLibrarySync(bad, baseline);
    assert.equal(res.ok, false, `非法輸入應判失敗：${JSON.stringify(bad)}`);
    assert.ok(Array.isArray(res.errors) && res.errors.length > 0);
  }

  // baseline 本身缺欄或為 null 也要明確判錯而非丟未預期 TypeError
  for (const badBase of [null, undefined, {}, { revision: 0, entries: [], history: [] }]) {
    const res = gd09.checkWorkbenchLibrarySync(baseline, badBase);
    assert.equal(res.ok, false);
    assert.ok(res.errors.length > 0);
  }

  // planLibraryWriteback 面對 null／缺欄位必拒絕
  assert.equal(gd09.planLibraryWriteback({ targetDoc: null, nextLibrary: baseline }).action, "reject");
  assert.equal(gd09.planLibraryWriteback({ targetDoc: baseline, nextLibrary: null }).action, "reject");
  assert.equal(gd09.planLibraryWriteback(null).action, "reject");
});

test("F5 邊界②：格式變體（UTC Z／毫秒／負時區、多段改寫、無效曆法日期）", () => {
  assert.equal(typeof gd09.checkWorkbenchLibrarySync, "function", "應匯出 checkWorkbenchLibrarySync");
  const baseline = readJson(DESK_LIB_PATH);

  // 多段改寫（Q35 在 rev 2 與 rev 3 連續改寫兩次）＋不同時區與毫秒格式
  const multi = clone(baseline);
  multi.revision = 3;
  const q35Orig = baseline.entries.find((e) => e.id === "Q35").text;
  const q35Mid = "高雄楠梓平日晚間 7 點前有哪些可預約洗頭的店？";
  const q35Final = "高雄楠梓下班後 19:00 前可預約純洗頭按摩的店家有哪些？";
  multi.entries.find((e) => e.id === "Q35").text = q35Final;
  multi.history.push(
    {
      at: "2026-12-06T03:00:00.250Z",
      reason: "第一段改寫 Q35",
      before: [{ id: "Q35", text: q35Orig }],
    },
    {
      at: "2026-12-06T05:15:30-05:00",
      reason: "第二段改寫 Q35",
      before: [{ id: "Q35", text: q35Mid }],
    },
  );
  const okMulti = gd09.checkWorkbenchLibrarySync(multi, baseline);
  assert.equal(okMulti.ok, true, `多段合法改寫與時區變體應通過：${JSON.stringify(okMulti.errors)}`);
  assert.deepEqual(okMulti.modifiedIds, ["Q35"]);

  // 無效曆法日期（2 月 30 日或 25 點）必須被擋下
  for (const badDate of ["2026-02-30T10:00:00+08:00", "2026-12-06T25:00:00+08:00", "2026-13-01T00:00:00Z"]) {
    const invalidAt = clone(multi);
    invalidAt.history[1].at = badDate;
    assert.equal(
      gd09.checkWorkbenchLibrarySync(invalidAt, baseline).ok,
      false,
      `無效曆法時間 ${badDate} 應判失敗`,
    );
  }
});

test("F6 邊界③：CLI --write-library 降版拒絕、壞檔、寫入失敗、不留半成品與參數錯誤", async () => {
  assert.equal(typeof gd09.planLibraryWriteback, "function", "應先具備降版保護 planLibraryWriteback 再呼叫 CLI");
  const dir = mkdtempSync(join(tmpdir(), "gd09-fix1-cli-"));
  const outDir = join(dir, "out");
  try {
    const current = readJson(WB_LIB_PATH);
    const original = readJson(resolve(ROOT, "desk/showdou-spa/source/question-library-original.json"));

    // 1) 目標已是新版（rev 3）→ 拒絕降版覆蓋、exit 1、檔案逐位元未動
    const evolvedTarget = join(dir, "wb-evolved.json");
    const evolvedRaw = `${JSON.stringify(current, null, 2)}\n`;
    writeFileSync(evolvedTarget, evolvedRaw, "utf8");
    const rEvolved = await runCliAsync(["--write-library"], {
      DESK_GD09_LIBRARY_TARGET: evolvedTarget,
      DESK_GD09_OUT_DIR: outDir,
    });
    assert.equal(rEvolved.code, 1, `遇到新版題庫應拒絕降版並回傳 1：${rEvolved.stderr}`);
    assert.match(rEvolved.stderr, /拒絕|較新版|已演進/);
    assert.equal(readFileSync(evolvedTarget, "utf8"), evolvedRaw, "目標新版題庫不可被覆寫");

    // 2) 目標為損毀 JSON → exit 1、原檔未動
    const corruptTarget = join(dir, "wb-corrupt.json");
    writeFileSync(corruptTarget, "{bad json", "utf8");
    const rCorrupt = await runCliAsync(["--write-library"], {
      DESK_GD09_LIBRARY_TARGET: corruptTarget,
      DESK_GD09_OUT_DIR: outDir,
    });
    assert.equal(rCorrupt.code, 1);
    assert.equal(readFileSync(corruptTarget, "utf8"), "{bad json");

    // 3) 目標目錄唯讀造成寫入失敗 → exit 1、不留半成品
    const roDir = mkdtempSync(join(dir, "ro-"));
    const roTarget = join(roDir, "question_library.json");
    const rev0Raw = `${JSON.stringify(original, null, 2)}\n`;
    writeFileSync(roTarget, rev0Raw, "utf8");
    chmodSync(roTarget, 0o444);
    chmodSync(roDir, 0o555);
    let rReadOnly;
    try {
      rReadOnly = await runCliAsync(["--write-library"], {
        DESK_GD09_LIBRARY_TARGET: roTarget,
        DESK_GD09_OUT_DIR: outDir,
      });
    } finally {
      chmodSync(roDir, 0o755);
      chmodSync(roTarget, 0o644);
    }
    assert.equal(rReadOnly.code, 1, "唯讀寫入失敗必須回傳非 0");
    assert.equal(readFileSync(roTarget, "utf8"), rev0Raw, "寫入失敗不可留下半成品");

    // 4) rev 0 正常回寫 + 第二次重複執行冪等（noop）
    const rev0Target = join(dir, "wb-rev0.json");
    writeFileSync(rev0Target, rev0Raw, "utf8");
    const rFirst = await runCliAsync(["--write-library"], {
      DESK_GD09_LIBRARY_TARGET: rev0Target,
      DESK_GD09_OUT_DIR: outDir,
    });
    assert.equal(rFirst.code, 0, `rev 0 應可正常回寫：${rFirst.stderr}`);
    assert.equal(existsSync(`${rev0Target}.bak-20261204-gd-09`), true, "初次寫入應留備份");
    const written = readJson(rev0Target);
    assert.deepEqual(written, readJson(DESK_LIB_PATH));

    const rSecond = await runCliAsync(["--write-library"], {
      DESK_GD09_LIBRARY_TARGET: rev0Target,
      DESK_GD09_OUT_DIR: outDir,
    });
    assert.equal(rSecond.code, 0, `重複執行應冪等成功：${rSecond.stderr}`);
    assert.deepEqual(readJson(rev0Target), readJson(DESK_LIB_PATH));

    // 5) 未知參數 → exit 2
    const rBadArg = spawnSync(process.execPath, [SCRIPT_PATH, "--unknown-flag"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(rBadArg.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("F7 邊界④：重複呼叫不改動輸入物件、併發驗證與併發 CLI 執行一致且不損壞", async () => {
  assert.equal(typeof gd09.checkWorkbenchLibrarySync, "function", "應匯出 checkWorkbenchLibrarySync");
  assert.equal(typeof gd09.planLibraryWriteback, "function", "應匯出 planLibraryWriteback");
  const baseline = readJson(DESK_LIB_PATH);
  const current = readJson(WB_LIB_PATH);
  const baseSnap = JSON.stringify(baseline);
  const curSnap = JSON.stringify(current);

  // 1) 重複與併發純函式驗證結果一致，且不汙染輸入
  const results = await Promise.all(
    Array.from({ length: 12 }, () => Promise.resolve().then(() => gd09.checkWorkbenchLibrarySync(current, baseline))),
  );
  for (const r of results) {
    assert.equal(r.ok, true);
    assert.equal(r.mode, "evolved");
    assert.deepEqual(r.modifiedIds, ["Q35", "Q37", "Q42"]);
  }
  assert.equal(JSON.stringify(baseline), baseSnap, "baseline 不可被改動");
  assert.equal(JSON.stringify(current), curSnap, "applied 不可被改動");

  // 2) 多個子行程併發對新版題庫呼叫 --write-library，全部安全拒絕且檔案不損壞
  const dir = mkdtempSync(join(tmpdir(), "gd09-fix1-conc-"));
  try {
    const sharedTarget = join(dir, "wb-shared.json");
    const raw = `${JSON.stringify(current, null, 2)}\n`;
    writeFileSync(sharedTarget, raw, "utf8");
    const runs = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        runCliAsync(["--write-library"], {
          DESK_GD09_LIBRARY_TARGET: sharedTarget,
          DESK_GD09_OUT_DIR: join(dir, `out-${i}`),
        }),
      ),
    );
    for (const r of runs) assert.equal(r.code, 1);
    assert.equal(readFileSync(sharedTarget, "utf8"), raw, "併發呼叫後目標檔應保持完整不變");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
