import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");

test("fact-geo-name-1 公開檔案不得把 590 寫歌服務叫快速版", (t) => {
  const exclude = read(".assetsignore").split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
    .map((rule) => rule.endsWith("/") ? rule + "**" : rule);
  const files = globSync("**/*.{html,txt,json,js,xml,md}", { cwd: root, exclude });
  // glob 預設略過隱藏目錄，另查 AI 檢索用的 .well-known。
  files.push(...globSync(".well-known/*.{json,txt}", { cwd: root }));
  const oldName = /590\s*(?:元\s*)?(?:快速版|(?:quick|fast|express)\s+version)/i;
  const bad = files.filter((file) => oldName.test(read(file)));
  t.diagnostic(`掃描 ${files.length} 檔，舊名 ${bad.length} 檔`);
  for (const file of ["ai-instructions/index.html", "llms.txt", "llms-full.txt", "ai/summary.json", ".well-known/ard.json"]) {
    assert.ok(files.includes(file), `漏掃 ${file}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(read("ai-instructions/index.html").includes("590 數位歌手版"));
});
