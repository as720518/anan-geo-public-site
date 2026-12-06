const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const OLD_THREADS = /https?:\/\/(?:www\.)?threads\.(?:net|com)\/@cccn0518/;
const NEW_THREADS = 'https://www.threads.com/@cccnan.music';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.wrangler', 'tmp', 'coverage']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.includes('.bak')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, out);
    else if (/\.(html|js|mjs|json|txt|md|xml)$/.test(entry.name)) out.push(abs);
  }
  return out;
}

test('th-link-1：官網不得出現舊 Threads 網址（舊帳號）', () => {
  const hits = [];
  for (const file of walk(ROOT)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (OLD_THREADS.test(line)) hits.push(`${path.relative(ROOT, file)}: ${line.trim()}`);
    }
  }
  assert.deepEqual(hits, [], `仍有舊 Threads 網址：\n${hits.join('\n')}`);
});

test('th-link-1：官方檔案改用新 Threads 帳號', () => {
  for (const rel of ['index.html', 'ai/summary.json', 'functions/lib/geo-articles.js']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(text.includes(NEW_THREADS), `${rel} 缺少新 Threads 網址`);
  }
});
