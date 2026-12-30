import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../public/', import.meta.url);
const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => `${f.parentPath}/${f.name}`.replace(/\/+/g, '/').split('/public/').at(-1));

test('オフライン用の保存リストに、画面のファイルがすべて入っている', () => {
  const list = readFileSync(new URL('sw.js', root), 'utf8').match(/const FILES = \[([\s\S]*?)\];/)[1];
  const saved = [...list.matchAll(/'([^']+)'/g)].map((m) => (m[1] === './' ? 'index.html' : m[1])).sort();
  assert.deepEqual(saved, files.filter((f) => !['sw.js', '_headers'].includes(f)).sort());
});

test('画面のコードは、外部のサイトを読み込まず、文字列をHTMLやコードとして実行しない', () => {
  for (const f of files.filter((x) => /\.(js|html|css)$/.test(x))) {
    const text = readFileSync(new URL(f, root), 'utf8');
    if (f !== 'js/vendor/qrcode.js') assert.doesNotMatch(text.replaceAll('http://www.w3.org/2000/svg', ''), /https?:\/\//, f);
    if (f.startsWith('js/') && !f.includes('vendor')) assert.doesNotMatch(text.replace(/\/\/.*$/gm, ''), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
  }
});
