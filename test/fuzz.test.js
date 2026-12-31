// 改造した端末から届きうる、でたらめな操作を大量に送る。
// 審判は、例外で止まらず、受け付けず、対戦の状態を1文字も変えてはならない。
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createMatch, viewFor } from '../public/js/engine/match.js';
import { chooseAction } from '../public/js/engine/cpu.js';
import { LOCAL_RULES } from '../public/js/engine/options.js';

const ALL = LOCAL_RULES.map((r) => r.id);

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const deep = (n) => (n ? [deep(n - 1)] : []);
const JUNK = [undefined, null, true, false, 0, -1, 1.5, NaN, Infinity, 1e308, '', 'S3', 'X1', 'X9', 'S99', 'Z3', '__proto__', 'constructor', 'toString',
  '♠3', 'あ'.repeat(500), {}, [], { length: 3 }, { length: 1e9 }, { toString: 1 }, ['S3'], [['S3']], ['S3', 'S3'], Array(13).fill('X1'), deep(50),
  JSON.parse('{"__proto__":{"polluted":true}}'), { constructor: { prototype: { polluted: true } } }];
const TYPES = ['play', 'pass', 'give', 'step', 'next', '', 'start', '__proto__', 'constructor', 'hasOwnProperty', 'undefined'];

for (const [n, rules] of [[3, []], [4, []], [5, []], [3, ALL], [4, ALL], [5, ALL]]) {
  test(`${n}人${rules.length ? '・ローカルルールあり' : ''}: でたらめな操作を送っても、止まらず、状態も変わらない`, () => {
    let m = createMatch(n, undefined, rules);
    let refused = 0;
    for (let step = 0; step < 250; step++) {
      for (let i = 0; i < 40; i++) {
        const seat = Math.floor(Math.random() * n);
        // 持っていない札を混ぜる（ほかの人の手札・伏せた札・でたらめ）
        const others = [...m.hands.flatMap((h, p) => (p === seat ? [] : h)), ...m.blind];
        const cards = pick([pick(JUNK), Array.from({ length: 1 + Math.floor(Math.random() * 4) }, () => pick(others) ?? 'S3'), [pick(others) ?? 'S3', pick(JUNK)]]);
        const type = pick(TYPES);
        // 札を使わない正しい操作（パス・次へ）は、ここでは試さない
        if (type === 'pass' && m.phase === 'play' && m.turn === seat) continue;
        if (type === 'next' && m.ranking) continue;
        if (type === 'step' && m.step && m.turn === seat && Array.isArray(cards) && !cards.length) continue; // 「渡さない」は正しい操作
        if (Array.isArray(cards) && cards.length && cards.every((c) => m.hands[seat].includes(c))) continue;
        const before = JSON.stringify(m);
        const r = applyAction(m, seat, { type, cards, as: pick(JUNK) });
        assert.equal(r.ok, false, JSON.stringify({ type, cards }));
        assert.equal(typeof r.message, 'string');
        assert.equal(JSON.stringify(m), before);
        refused += 1;
      }
      const seat = [...Array(n).keys()].find((p) => chooseAction(viewFor(m, p)));
      const r = applyAction(m, seat ?? 0, seat === undefined ? { type: 'next' } : chooseAction(viewFor(m, seat)));
      assert.ok(r.ok, r.message);
      m = r.state;
    }
    assert.ok(refused > 5000);
    assert.equal({}.polluted, undefined);
  });
}
