// cb-read-1-fx1：隱私權頁、資料刪除頁要照實寫「讀到的原有行程只暫存 24 小時」（中英），不能再寫「存到解除為止」。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const item = (html, name, lang) => {
  const sec = /id="google-calendar"[\s\S]*$/.exec(html)[0];
  const all = [...sec.matchAll(new RegExp(`<li data-item="${name}">([\\s\\S]*?)</li>`, "g"))].map((m) => m[1]);
  return lang === "en" ? all[1] : all[0];
};

test("隱私權頁：行程只暫存 24 小時（中英）；授權權杖才存到解除為止", () => {
  const html = read("privacy/index.html");
  const zh = item(html, "storage", "zh");
  const en = item(html, "storage", "en");
  assert.match(zh, /行程只暫存 24 小時/);
  assert.match(zh, /授權權杖存到您解除連結或刪除全部資料為止/);
  assert.doesNotMatch(zh, /。存到您解除連結/);
  assert.match(en, /Events are kept for at most 24 hours/);
  assert.match(en, /We keep the authorization token until you disconnect/);
  assert.doesNotMatch(en, /We keep the data until you disconnect/);
});

test("資料刪除頁：讀到的行程平時只暫存 24 小時（中英）", () => {
  const html = read("data-deletion/index.html");
  assert.match(html, /平時也只暫存 24 小時/);
  assert.match(html, /kept for at most 24 hours/);
});
