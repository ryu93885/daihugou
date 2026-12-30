import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from './simulate.js';

test('4人: 160ゲーム自動で進めても、状態が壊れず、秘密も漏れない', () => {
  const seen = simulate(4, 20, 8);
  for (const k of ['play', 'pass', 'clear', 'lock', 'revolution', 'finish', 'foul', 'fallen', 'eight', 'topRun', 'spade3']) {
    assert.ok(seen.has(k), `${k} が一度も起きていない`);
  }
});
