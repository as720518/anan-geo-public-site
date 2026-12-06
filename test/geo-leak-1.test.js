// geo-leak-1：GEO 公開站靜態資產防外洩回歸測試（2026-12-07）
// 依據：部署建議-dp-geo-site-1.md 阻擋 1、2 與「建議下一步」第 1 條
// 目標：
//   1. 依 Cloudflare Workers Static Assets `.assetsignore`（.gitignore 語法）演算法計算會被上傳的靜態資產清單
//   2. 確認打包清單不得含 desk/、結果-*、判定-*、計畫-*、*.bak-*，且不得誤傷正常公開頁
//   3. 確認 repo 根目錄已無 結果-*／判定-*／計畫-*，且 .gitignore 含 .wrangler/
//   4. 補測失敗與邊界（null／空值／缺檔／NUL 字元、中斷 AbortSignal、格式變體、重複與併發、唯讀／壞路徑）
// 跑法：cd /Users/anan/AI-Apps/anan-geo-public-site && node --test --test-timeout=120000 test/geo-leak-1.test.js

import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const GEO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const WRANGLER_DEFAULT_IGNORES = ["/.assetsignore", "/_redirects", "/_headers"];

function escapeRegexLiteral(str) {
  return str.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

function globSegmentToRegex(segment) {
  let out = "";
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (ch === "\\" && i + 1 < segment.length) {
      out += escapeRegexLiteral(segment[i + 1]);
      i += 1;
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += escapeRegexLiteral(ch);
    }
  }
  return out;
}

/**
 * 將單條 .gitignore / .assetsignore 規則轉為匹配器。
 * 遵循 Cloudflare Workers Static Assets（底層使用 node-ignore / gitignore 規格）。
 */
function compileIgnoreRule(rawLine) {
  if (typeof rawLine !== "string") return null;
  let line = rawLine.replace(/^\uFEFF/, "");
  // 去掉未跳脫尾端空白
  line = line.replace(/(?<!\\)\s+$/, "").replace(/\\(\s)/g, "$1");
  if (!line || line.startsWith("#")) return null;

  let negated = false;
  if (line.startsWith("!")) {
    negated = true;
    line = line.slice(1);
  } else if (line.startsWith("\\#") || line.startsWith("\\!")) {
    line = line.slice(1);
  }
  if (!line) return null;

  const dirOnly = line.endsWith("/");
  if (dirOnly) line = line.replace(/\/+$/, "");
  if (!line) return null;

  const anchored = line.startsWith("/") || line.includes("/");
  if (line.startsWith("/")) line = line.slice(1);

  const parts = line.split("/");
  const regexParts = parts.map((part) => (part === "**" ? ".*" : globSegmentToRegex(part)));
  let body = regexParts.join("/");
  // 處理開頭 **/ 可匹配 0 層目錄
  body = body.replace(/^\.\*\//, "(?:.*/)?");
  // 處理中間 /**/ 可匹配 0 層目錄
  body = body.replace(/\/\.\*\//g, "/(?:.*/)?");

  const prefix = anchored ? "^" : "(?:^|/)";
  const selfRegex = new RegExp(`${prefix}${body}$`);
  const subtreeRegex = new RegExp(`${prefix}${body}/.*$`);

  return {
    raw: rawLine,
    negated,
    dirOnly,
    matches(relPath, isDir) {
      if (dirOnly) {
        if (isDir && selfRegex.test(relPath)) return true;
        return subtreeRegex.test(relPath);
      }
      return selfRegex.test(relPath) || subtreeRegex.test(relPath);
    },
  };
}

/**
 * 解析 .assetsignore 文字內容，回傳規則檢查函式 isIgnored(relPath, isDir)。
 * 與 Wrangler 相同：若含 NUL (\0) 字元拋出錯誤，並自動前置預設排除規則。
 */
function createAssetsIgnoreMatcher(ignoreContent, { includeWranglerDefaults = true } = {}) {
  if (ignoreContent !== null && ignoreContent !== undefined && typeof ignoreContent !== "string") {
    throw new TypeError("assetsignore 內容必須是字串或 null/undefined");
  }
  if (typeof ignoreContent === "string" && ignoreContent.includes("\0")) {
    throw new Error("InvalidAssetsIgnoreError: .assetsignore 不得包含 NUL 字元");
  }

  const lines = [];
  if (includeWranglerDefaults) lines.push(...WRANGLER_DEFAULT_IGNORES);
  if (typeof ignoreContent === "string" && ignoreContent.length > 0) {
    lines.push(...ignoreContent.split(/\r?\n/));
  }

  const rules = lines.map(compileIgnoreRule).filter(Boolean);

  return function isIgnored(relPath, isDir = false) {
    if (typeof relPath !== "string") return false;
    const normalized = relPath
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/\/+$/, "");
    if (!normalized) return false;

    let ignored = false;
    for (const rule of rules) {
      if (rule.matches(normalized, Boolean(isDir))) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  };
}

/**
 * 掃描指定資產根目錄，依照該目錄根部的 .assetsignore 算出會被 Wrangler 上傳的靜態檔案清單。
 */
function collectUploadableAssets(rootDir, { signal } = {}) {
  if (typeof rootDir !== "string" || !rootDir.trim()) {
    throw new TypeError("rootDir 不得為空");
  }
  if (signal?.aborted) {
    const err = new Error("掃描已中斷 (AbortSignal)");
    err.name = "AbortError";
    throw err;
  }

  const absRoot = resolve(rootDir);
  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    throw new Error(`資產目錄不存在或非資料夾：${absRoot}`);
  }

  const ignorePath = join(absRoot, ".assetsignore");
  const ignoreContent = existsSync(ignorePath) ? readFileSync(ignorePath, "utf8") : "";
  const isIgnored = createAssetsIgnoreMatcher(ignoreContent);

  const uploadable = [];

  function walk(absDir, relPrefix) {
    if (signal?.aborted) {
      const err = new Error("掃描已中斷 (AbortSignal)");
      err.name = "AbortError";
      throw err;
    }

    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (signal?.aborted) {
        const err = new Error("掃描已中斷 (AbortSignal)");
        err.name = "AbortError";
        throw err;
      }
      const relPath = relPrefix ? posix.join(relPrefix, entry.name) : entry.name;
      const absPath = join(absDir, entry.name);
      const isDir = entry.isDirectory();

      if (isIgnored(relPath, isDir)) continue;

      if (isDir) {
        walk(absPath, relPath);
      } else if (entry.isFile()) {
        uploadable.push(relPath);
      }
    }
  }

  walk(absRoot, "");
  return uploadable;
}

// ---------- 1. 真實倉庫防外洩驗收測試（改前紅燈、改後綠燈） ----------

test("① 打包清單掃描：依 .assetsignore 計算的靜態資產不含 desk/、結果-*、判定-*、計畫-*、*.bak-*", () => {
  const uploadable = collectUploadableAssets(GEO_ROOT);

  const deskLeaks = uploadable.filter((p) => p === "desk" || p.startsWith("desk/") || p.includes("/desk/"));
  assert.deepEqual(deskLeaks, [], `靜態資產不得含 desk/：發現 ${deskLeaks.join(", ")}`);

  const reportLeaks = uploadable.filter((p) => {
    const base = posix.basename(p);
    return /^(結果-|判定-|計畫-)/.test(base);
  });
  assert.deepEqual(reportLeaks, [], `靜態資產不得含 結果-*/判定-*/計畫-*：發現 ${reportLeaks.join(", ")}`);

  const bakLeaks = uploadable.filter((p) => posix.basename(p).includes(".bak-"));
  assert.deepEqual(bakLeaks, [], `靜態資產不得含 *.bak-*：發現 ${bakLeaks.join(", ")}`);

  const internalLeaks = uploadable.filter((p) =>
    /^(?:\.git|\.wrangler|functions|scripts|docs|test)\//.test(p),
  );
  assert.deepEqual(internalLeaks, [], `靜態資產不得含內部目錄：發現 ${internalLeaks.join(", ")}`);

  // 確保正常公開頁沒有被誤殺
  const mustKeep = [
    "index.html",
    "app.js",
    "styles.css",
    "robots.txt",
    "sitemap.xml",
    "llms.txt",
    "llms-full.txt",
    ".well-known/ard.json",
    "ai/summary.json",
    "admin/index.html",
    "pay/index.html",
    "wallet/index.html",
  ];
  const uploadSet = new Set(uploadable);
  for (const required of mustKeep) {
    assert.ok(uploadSet.has(required), `正常公開檔不應被 .assetsignore 誤排除：${required}`);
  }
});

test("② 倉庫根目錄清查：不得殘留 結果-*／判定-*／計畫-* 檔", () => {
  const rootEntries = readdirSync(GEO_ROOT);
  const stray = rootEntries.filter((name) => /^(結果-|判定-|計畫-)/.test(name));
  assert.deepEqual(stray, [], `repo 根目錄不應殘留內部文件：${stray.join(", ")}`);
});

test("③ .assetsignore 與 .gitignore 規則齊備且保留原排除項", () => {
  const assetsIgnoreLines = readFileSync(resolve(GEO_ROOT, ".assetsignore"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const rule of ["desk/", "結果-*", "判定-*", "計畫-*", "*.bak-*", "test/", ".wrangler/", "functions/"]) {
    assert.ok(assetsIgnoreLines.includes(rule), `.assetsignore 必須包含規則 ${rule}`);
  }

  const gitIgnoreLines = readFileSync(resolve(GEO_ROOT, ".gitignore"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const rule of ["*.bak-*", ".DS_Store", ".wrangler/"]) {
    assert.ok(gitIgnoreLines.includes(rule), `.gitignore 必須包含規則 ${rule}`);
  }
});

test("④ 合成外洩演練：即使未來誤放 desk/、結果-*、判定-*、計畫-*、*.bak-* 進 repo，現行 .assetsignore 仍全數攔截", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "geo-leak-1-sim-"));
  try {
    copyFileSync(resolve(GEO_ROOT, ".assetsignore"), join(sandbox, ".assetsignore"));

    // 放進各類敏感／內部檔與正常公開檔
    const write = (rel, body = "x") => {
      const full = join(sandbox, rel);
      mkdirSync(resolve(full, ".."), { recursive: true });
      writeFileSync(full, body, "utf8");
    };

    write("index.html", "<!doctype html><title>ok</title>");
    write("styles.css", "body{}");
    write("desk/desk.schema.json", "{}");
    write("desk/showdou-spa/question-library.json", "{}");
    write("desk/showdou-spa/source/pre-post-after.json", "{}");
    write("結果-20261207-fake.md", "leak");
    write("結果-20261207-fake-390.png", "png");
    write("判定-20261207-fake-cursor.md", "leak");
    write("計畫-20261207-fake.md", "leak");
    write("sub/結果-nested.md", "leak");
    write("sub/判定-nested.md", "leak");
    write("sub/計畫-nested.md", "leak");
    write("app.js.bak-20261207-geo-leak-1", "bak");
    write("admin/admin.js.bak-1234", "bak");
    write(".assetsignore.bak-20261207-geo-leak-1", "bak");
    write(".wrangler/state/v3/d1/db.sqlite", "sqlite");

    const uploadable = collectUploadableAssets(sandbox);
    assert.deepEqual(uploadable, ["index.html", "styles.css"]);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

// ---------- 2. 失敗與邊界測試（null/空值、中斷、讀寫異常、重複與併發、格式變體） ----------

test("⑤ 邊界測試：null／undefined／空值／缺檔／NUL 字元處理", () => {
  // null 與 undefined 應只啟用預設規則，不拋錯
  const mNull = createAssetsIgnoreMatcher(null);
  const mUndef = createAssetsIgnoreMatcher(undefined);
  const mEmpty = createAssetsIgnoreMatcher("");
  assert.equal(mNull(".assetsignore"), true);
  assert.equal(mUndef("_headers"), true);
  assert.equal(mEmpty("_redirects"), true);
  assert.equal(mEmpty("index.html"), false);
  // 空路徑、null 路徑安全回 false
  assert.equal(mEmpty(""), false);
  assert.equal(mEmpty(null), false);
  assert.equal(mEmpty(undefined), false);

  // 非字串型別應拋 TypeError
  assert.throws(() => createAssetsIgnoreMatcher(123), TypeError);
  assert.throws(() => collectUploadableAssets(null), TypeError);
  assert.throws(() => collectUploadableAssets("   "), TypeError);

  // NUL 字元比照 Wrangler InvalidAssetsIgnoreError 拒絕
  assert.throws(() => createAssetsIgnoreMatcher("desk/\0\n"), /InvalidAssetsIgnoreError/);

  // 缺 .assetsignore 檔案的目錄仍可安全掃描（僅套用預設忽略）
  const noIgnoreDir = mkdtempSync(join(tmpdir(), "geo-leak-1-noignore-"));
  try {
    writeFileSync(join(noIgnoreDir, "index.html"), "ok", "utf8");
    writeFileSync(join(noIgnoreDir, "_headers"), "h", "utf8");
    assert.deepEqual(collectUploadableAssets(noIgnoreDir), ["index.html"]);
  } finally {
    rmSync(noIgnoreDir, { recursive: true, force: true });
  }

  // 不存在的目錄應明確拋錯
  assert.throws(() => collectUploadableAssets(join(tmpdir(), "geo-leak-1-nonexistent-xyz")), /不存在/);
});

test("⑥ 邊界測試：AbortSignal 逾時或中斷時立即中止掃描", () => {
  const controller = new AbortController();
  controller.abort();
  assert.throws(
    () => collectUploadableAssets(GEO_ROOT, { signal: controller.signal }),
    (err) => err && err.name === "AbortError",
  );
});

test("⑦ 邊界測試：格式變體（CRLF、UTF-8 BOM、註解、尾端空白、反斜線跳脫、否定規則 !）", () => {
  const variantIgnore = [
    "\uFEFF# 註解不應生效",
    "   ",
    "desk/   ",
    "結果-*  ",
    "*.bak-*",
    "*.secret",
    "!keep.secret",
    "\\#literal-hash.txt",
    "",
  ].join("\r\n");

  const isIgnored = createAssetsIgnoreMatcher(variantIgnore);
  assert.equal(isIgnored("desk/a/b.json", false), true);
  assert.equal(isIgnored("desk", true), true);
  // 名為 desk 的普通檔案不應被尾斜線規則 desk/ 誤攔
  assert.equal(isIgnored("desk", false), false);
  assert.equal(isIgnored("結果-測試.md", false), true);
  assert.equal(isIgnored("nested/結果-測試.md", false), true);
  assert.equal(isIgnored("x.bak-20261207", false), true);
  assert.equal(isIgnored("a.secret", false), true);
  assert.equal(isIgnored("keep.secret", false), false);
  assert.equal(isIgnored("#literal-hash.txt", false), true);
  assert.equal(isIgnored("# 註解不應生效", false), false);
});

test("⑧ 邊界測試：重複規則與併發掃描結果完全一致，且不可讀路徑明確報錯", async () => {
  const dupIgnore = ["desk/", "desk/", "結果-*", "結果-*", "*.bak-*", "*.bak-*"].join("\n");
  const isIgnored = createAssetsIgnoreMatcher(dupIgnore);
  assert.equal(isIgnored("desk/x.json", false), true);
  assert.equal(isIgnored("結果-1.md", false), true);

  // 8 路併發掃描同一倉庫，回傳結果必須逐項一致
  const results = await Promise.all(
    Array.from({ length: 8 }, () => Promise.resolve().then(() => collectUploadableAssets(GEO_ROOT))),
  );
  for (let i = 1; i < results.length; i += 1) {
    assert.deepEqual(results[i], results[0], `第 ${i} 次併發掃描結果不一致`);
  }

  // 模擬權限不足 / 讀取失敗（僅在非 root 環境可測 chmod 000）
  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    const lockedDir = mkdtempSync(join(tmpdir(), "geo-leak-1-perm-"));
    const sub = join(lockedDir, "unreadable");
    mkdirSync(sub);
    writeFileSync(join(sub, "a.txt"), "hi", "utf8");
    chmodSync(sub, 0o000);
    try {
      assert.throws(() => collectUploadableAssets(lockedDir), /EACCES|EPERM/);
    } finally {
      chmodSync(sub, 0o755);
      rmSync(lockedDir, { recursive: true, force: true });
    }
  }
});
