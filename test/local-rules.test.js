// 選択式のローカルルール。選んでいないときに何も変わらないことも、あわせて確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, contextOf, createMatch, viewFor } from '../public/js/engine/match.js';
import { chooseAction } from '../public/js/engine/cpu.js';
import { LOCAL_RULES, cleanLevel, cleanRules } from '../public/js/engine/options.js';
import { describeNeed, foulReasons, interpret, legalPlays } from '../public/js/engine/plays.js';
import { attempt, c, run, seeded, table } from './helpers.js';

const ALL = LOCAL_RULES.map((r) => r.id);
const use = (rules, hands, extra) => table(hands, { rules, ...extra });
const step = (m, p, text) => applyAction(m, p, { type: 'step', cards: c(text) });
const stepped = (m, p, text) => { const r = step(m, p, text); assert.ok(r.ok, r.message); return r.state; };

test('何も選ばなければ、J・7・10・5・階段の8・4枚の階段で特別なことは起きない', () => {
  assert.deepEqual(createMatch(4).rules, []);
  for (const [first, second, turn] of [['SJ', 'HK', 2], ['S7', 'H9', 2], ['S10', 'HK', 2], ['S5', 'H9', 2], ['S6 S7 S8', 'H9 H10 HJ', 2], ['S4 S5 S6 S7', 'H9 H10 HJ HQ', 2]]) {
    const m = run(table([`${first} S3`, `${second} H3`, 'D3 D4', 'C3 C4']), [0, first], [1, second]);
    assert.deepEqual([m.turn, m.step, m.back, m.revolution], [turn, null, false, false], first);
  }
});

test('11バック: 場が流れるまで逆になり、流れると戻る', () => {
  let m = use(['back11'], ['SJ S3', 'HQ H9', 'D10 D6', 'C5 C4']);
  m = run(m, [0, 'SJ']);
  assert.equal(viewFor(m, 1).reversed, true);
  assert.equal(attempt(m, 1, 'HQ').code, 'weak');
  m = run(m, [1, 'H9'], [2, 'D6'], [3, 'C5'], [0, 'S3']); // 逆の間は3が最強
  assert.equal(m.fouls[0], 0); // その3で上がると反則
  m = run(m, [1, 'pass'], [2, 'pass'], [3, 'pass']);
  assert.deepEqual([m.back, viewFor(m, 1).reversed], [false, false]);
});
test('11バック: 逆の間は2で上がれる。革命中は、ふつうの強さに戻る', () => {
  const m = run(use(['back11'], ['HJ S9', 'H2 H3', 'D3 D4', 'C3 C4'], { revolution: true }), [0, 'HJ']);
  assert.equal(viewFor(m, 0).reversed, false);
  assert.equal(attempt(m, 1, 'H3').code, 'weak');
  assert.ok(attempt(m, 1, 'H2').ok);
  assert.deepEqual(foulReasons(interpret(c('H2'), true)[0], true), []);
});
test('11バック: 階段のJでは起きない', () => {
  assert.equal(run(use(['back11'], ['SJ SQ SK S3', 'H3 H4', 'D3 D4', 'C3 C4']), [0, 'SJ SQ SK']).back, false);
});

test('7渡し: 出した枚数まで次の人へ。決めるまで番は動かず、ほかの人には枚数だけが見える', () => {
  let m = run(use(['give7'], ['S7 H7 S3 S4 S5', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S7 H7']);
  assert.deepEqual(viewFor(m, 2).step, { kind: 'give7', count: 2, to: 1 });
  assert.equal(attempt(m, 0, 'S3').code, 'step');
  assert.equal(attempt(m, 0, 'pass').code, 'step');
  assert.equal(step(m, 1, 'H9').code, 'turn');
  assert.equal(step(m, 0, 'S3 S4 S5').code, 'count');
  assert.equal(step(m, 0, 'H9').code, 'cards');
  m = stepped(m, 0, 'S3 S4');
  assert.deepEqual([m.hands[0], m.hands[1], m.turn, m.step], [c('S5'), c('S3 S4 H9 HK'), 1, null]);
  assert.deepEqual(viewFor(m, 1).handed[0].cards, c('S3 S4'));
  assert.deepEqual(viewFor(m, 2).handed, []);
  assert.ok(!JSON.stringify(viewFor(m, 2)).includes('"S3"'));
  assert.equal(step(m, 1, '').code, 'phase');
});
test('7渡し: 渡さなくてもよい。抜けた人は飛ばして渡す。渡して手札がなくなれば上がり', () => {
  const m = run(use(['give7'], ['S7 S3', '', 'D9 DK', 'C9 CK'], { finished: [1] }), [0, 'S7']);
  assert.equal(m.step.to, 2);
  assert.equal(stepped(m, 0, '').turn, 2);
  const out = stepped(m, 0, 'S3');
  assert.deepEqual([out.finished, out.turn, out.hands[2]], [[1, 0], 2, c('S3 D9 DK')]);
});
test('7渡し: ジョーカーを含む手のあとで手札をなくすと反則。最後の7なら何も渡さず上がり', () => {
  const m = run(use(['give7'], ['S7 X1 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S7 X1']);
  assert.deepEqual(stepped(m, 0, 'S3').fouls, [0]);
  const last = run(use(['give7'], ['S7', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S7']);
  assert.deepEqual([last.finished, last.step], [[0], null]);
});
test('10捨て: 出した枚数まで捨てられ、全員に見える', () => {
  let m = run(use(['drop10'], ['S10 S3 S2', 'HJ HK', 'D9 DK', 'C9 CK']), [0, 'S10']);
  assert.equal(viewFor(m, 1).step.to, null);
  m = stepped(m, 0, 'S2');
  assert.deepEqual([m.hands[0], m.turn, m.log.at(-1)], [c('S3'), 1, { t: 'drop', p: 0, cards: c('S2') }]);
});
test('10捨てで都落ちも起きる', () => {
  const m = run(use(['drop10'], ['S10 S3', 'HJ HK', 'D9 DK', 'C9 CK'], { lastRanking: [1, 2, 3, 0] }), [0, 'S10']);
  const r = stepped(m, 0, 'S3');
  assert.deepEqual([r.finished, r.fallen], [[0], 1]);
});

test('5飛ばし: 枚数だけ飛ばし、パスした人は数えない。全員飛ばすと流れる', () => {
  assert.equal(run(use(['skip5'], ['S5 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S5']).turn, 2);
  assert.equal(run(use(['skip5'], ['S5 H5 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S5 H5']).turn, 3);
  const all = run(use(['skip5'], ['S5 H5 D5 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S5 H5 D5']);
  assert.deepEqual([all.turn, all.pile.length, all.log.at(-1).why], [0, 0, 'skip']);
  const m = run(use(['skip5'], ['S4 SK', 'H9 HK', 'D5 DK', 'C9 CK']), [0, 'S4'], [1, 'pass'], [2, 'D5']);
  assert.equal(m.turn, 0); // 3番が飛ばされ、1番はパス済み
});

test('階段の8切り: 場が流れ、上がると反則。ジョーカーの8役も同じ', () => {
  const m = run(use(['run8'], ['S7 S8 S9 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S7 S8 S9']);
  assert.deepEqual([m.turn, m.pile.length, m.log.at(-1).why], [0, 0, 'run8']);
  assert.deepEqual(run(use(['run8'], ['S7 S8 S9', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S7 S8 S9']).fouls, [0]);
  assert.equal(run(use(['run8'], ['S7 X1 S9 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S7 X1 S9']).pile.length, 0);
});

test('階段革命: 4枚以上の階段で逆転し、場の階段も新しい強さで比べる', () => {
  let m = run(use(['runRev'], ['S6 S7 S8 S9 S3', 'H9 H10 HJ HQ HK', 'D3 D4 D5 D6 DK', 'C9 CK']), [0, 'S6 S7 S8 S9']);
  assert.equal(m.revolution, true);
  assert.match(describeNeed(contextOf(m)), /9より強い、4枚の階段/);
  assert.equal(attempt(m, 1, 'H9 H10 HJ HQ').code, 'weak');
  m = run(m, [1, 'pass'], [2, 'D3 D4 D5 D6']); // 革命中は 6-5-4-3 のほうが強い。もう一度革命
  assert.equal(m.revolution, false);
});
test('階段革命: 3枚の階段では起きない', () => {
  assert.equal(run(use(['runRev'], ['S6 S7 S8 S3', 'H9 HK', 'D9 DK', 'C9 CK']), [0, 'S6 S7 S8']).revolution, false);
});

test('階段縛り: 縛りのあとは1つ強い数字だけ。ジョーカーは出せる', () => {
  let m = run(use(['numLock'], ['S5 SK', 'S6 HK', 'S7 S9 X1', 'C9 CK']), [0, 'S5'], [1, 'S6']);
  assert.match(describeNeed(contextOf(m)), /7の1枚（♠だけ）/);
  assert.equal(attempt(m, 2, 'S9').code, 'number');
  assert.ok(attempt(m, 2, 'X1').ok);
  m = run(m, [2, 'S7']);
  assert.equal(attempt(run(m, [3, 'pass']), 0, 'SK').code, 'number');
  const at2 = run(use(['numLock'], ['SA S3', 'S2 H3', 'X1 D3', 'C9 CK']), [0, 'SA'], [1, 'S2']);
  assert.match(describeNeed(contextOf(at2)), /ジョーカーだけ/);
});
test('階段縛り: ジョーカー入りの階段は、ちょうど次の数字から始まると読めれば出せる', () => {
  const m = use(['numLock'], ['S3 HK', 'S9 HQ', 'S6 S7 X1 D3', 'C9 CK'], { lock: ['S'], pile: [{ by: 1, play: interpret(c('S4 S5 S6'), false)[0] }], lead: 1, turn: 2 });
  const r = attempt(m, 2, 'S6 S7 X1');
  assert.ok(r.ok, r.message);
  assert.deepEqual(r.state.pile.at(-1).play.slots.map((s) => s.rank), [5, 6, 7]);
});

test('片縛り: 一部のマークがそろうと縛り。含んでいれば出せ、ジョーカーで補える', () => {
  const m = run(use(['halfLock'], ['S4 H4 SK', 'S5 D5 HK', 'S6 C6 H7 D7 X1 S9', 'C9 CK']), [0, 'S4 H4'], [1, 'S5 D5']);
  assert.deepEqual(m.lock, ['S']);
  assert.equal(attempt(m, 2, 'H7 D7').code, 'lock');
  assert.ok(attempt(m, 2, 'S6 C6').ok);
  assert.ok(attempt(m, 2, 'H7 X1').ok);
  assert.equal(run(table(['S4 H4 SK', 'S5 D5 HK', 'D9 DK', 'C9 CK']), [0, 'S4 H4'], [1, 'S5 D5']).lock, null);
});

test('外から届いた設定は、知っているものだけに絞る', () => {
  for (const x of [undefined, null, 'back11', { length: 9 }, 5, [['back11']], ['__proto__', 'x', {}]]) assert.deepEqual(cleanRules(x), []);
  assert.deepEqual(cleanRules(['skip5', 'back11', 'skip5']), ['back11', 'skip5']);
  assert.deepEqual([cleanLevel('hard'), cleanLevel('__proto__'), cleanLevel()], ['hard', 'normal', 'normal']);
});

test('この機能がなかったころに保存された対戦も、続きから遊べる', () => {
  let m = createMatch(4, seeded(3));
  for (const k of ['rules', 'back', 'step', 'handed']) delete m[k];
  for (let i = 0; i < 400 && !m.ranking; i++) {
    const r = applyAction(m, m.turn, chooseAction(viewFor(m, m.turn), 'normal', () => (i % 2 ? 0 : 0.9)));
    assert.ok(r.ok, r.message);
    m = r.state;
  }
  assert.ok(m.ranking);
});

test('どの強さのCPUも、すべてのルールで正しい手だけを選び、避けられる反則はしない', () => {
  for (const level of ['easy', 'normal', 'hard']) {
    const rnd = seeded(level.length);
    let m = createMatch(4, rnd, ALL);
    for (let i = 0; i < 700; i++) {
      if (m.ranking) { m = applyAction(m, 0, { type: 'next' }, rnd).state; continue; }
      const p = m.phase === 'play' ? m.turn : [0, 1, 2, 3].find((q) => chooseAction(viewFor(m, q), level));
      const a = chooseAction(viewFor(m, p), level, () => rnd(100) / 100);
      const ctx = contextOf(m);
      const before = m;
      const r = applyAction(m, p, a, rnd);
      assert.ok(r.ok, r.message);
      m = r.state;
      if (m.fouls.length > before.fouls.length && level === 'easy') {
        assert.ok(!ctx.field && legalPlays(before.hands[p], ctx).every((x) => x.count === before.hands[p].length ? foulReasons(x, ctx.revolution, ctx.rules).length : true), '避けられる反則をした');
      }
    }
  }
});
