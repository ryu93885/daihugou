import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_RULES } from '../public/js/engine/options.js';
import { simulate } from './simulate.js';

const ALL = LOCAL_RULES.map((r) => r.id);

test('5人・ローカルルールあり: 全部入りと、いろいろな組み合わせで自動対戦しても壊れず、秘密も漏れない', () => {
  const seen = simulate(5, 24, 6, (i) => (i % 3 ? ALL.filter((_, k) => (i * 37 >> (k % 5)) & 1) : ALL));
  for (const k of ['back', 'hand', 'drop', 'skip', 'run8', 'lock', 'revolution', 'finish', 'foul', 'fallen']) assert.ok(seen.has(k), `${k} が一度も起きていない`);
});
