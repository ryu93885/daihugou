import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createMatch, exchangeDuty, standings, viewFor } from '../public/js/engine/match.js';
import { chooseAction } from '../public/js/engine/cpu.js';
import { deckFor, isJoker } from '../public/js/engine/cards.js';
import { attempt, c, run, seeded, table } from './helpers.js';

test('第10・11・80条 配る枚数とブラインドカード', () => {
  for (const [n, each, blind] of [[3, 13, 1], [4, 13, 2], [5, 10, 4]]) {
    const m = createMatch(n);
    assert.ok(m.hands.every((h) => h.length === each));
    assert.equal(m.blind.length, blind);
    assert.ok(!m.blind.some(isJoker));
    assert.deepEqual([...m.hands.flat(), ...m.blind].sort(), deckFor(n).sort());
    assert.equal(m.turn, m.spade); // 第13条
  }
});

test('第16条 場が空ならパス不可。一度パスしたら場が流れるまで出せない', () => {
  let m = table(['S4 SK', 'H5 HA', 'D6 D7', 'C9 C10']);
  assert.equal(attempt(m, 0, 'pass').code, 'starter');
  m = run(m, [0, 'S4'], [1, 'pass'], [2, 'D6'], [3, 'C9'], [0, 'SK']);
  assert.equal(m.turn, 2); // パスした1番は飛ばされる
  m = run(m, [2, 'pass'], [3, 'pass']);
  assert.deepEqual([m.turn, m.pile.length], [1, 0]); // 0番は上がったので左隣の1番から（第18条）
});

test('第15条 手番以外・持っていないカードは拒否', () => {
  const m = table(['S4', 'H5 H6', 'D6 D7', 'C9 C10']);
  assert.equal(attempt(m, 1, 'H5').code, 'turn');
  assert.equal(attempt(m, 0, 'H5').code, 'cards');
  assert.equal(applyAction(m, 0, { type: 'play', cards: ['S4', 'S4'] }).code, 'cards');
  assert.equal(applyAction(m, 0, { type: 'play', cards: 'S4' }).code, 'cards');
  assert.equal(applyAction(m, 0, { type: 'constructor' }).code, 'bad');
  assert.equal(applyAction(m, 9, { type: 'pass' }).ok, false);
});

test('第17条 残り全員がパスしたら流れ、最後に出した人から', () => {
  const m = run(table(['S4 SK', 'H5 HA', 'D6 D7', 'C9 C10']), [0, 'S4'], [1, 'H5'], [2, 'pass'], [3, 'pass'], [0, 'pass']);
  assert.deepEqual([m.turn, m.pile.length, m.log.at(-1).why], [1, 0, 'pass']);
});

test('第46条 8切りは出した人からもう一度', () => {
  const m = run(table(['S8 SK', 'H5 HA', 'D6 D7', 'C9 C10']), [0, 'S8']);
  assert.deepEqual([m.turn, m.pile.length], [0, 0]);
});

test('第39・42の2・58条 縛り中のスペ3返しで縛りも解ける', () => {
  let m = table(['H4 SK S5', 'H5 X1 CA', 'S3 D7 D4', 'C9 C10 CJ']);
  m = run(m, [0, 'H4'], [1, 'H5']);
  assert.deepEqual(m.lock, ['H']);
  m = run(m, [2, 'pass'], [3, 'pass'], [0, 'pass']);
  assert.equal(m.lock, null);
  m = run(table(['H4 SK S5', 'H5 HA CA', 'X1 D7 D4', 'S3 C10 CJ']), [0, 'H4'], [1, 'H5'], [2, 'X1']);
  assert.deepEqual(m.lock, ['H']); // ジョーカーだけの出しでも縛りは続く
  m = run(m, [3, 'S3']);
  assert.deepEqual([m.turn, m.lock, m.pile.length, m.log.at(-1).why], [3, null, 0, 'spade3']);
});

test('第50〜52・58条 革命と革命返し。縛りは革命で解けない', () => {
  let m = table(['S9 H9 D9 C9 S4', 'S8 H7 D7 C7 S7 H8', 'S5 D5 DK', 'C10 CJ']);
  m = run(m, [0, 'S9 H9 D9 C9']);
  assert.equal(m.revolution, true);
  assert.equal(attempt(m, 1, 'S7 H7 D7 C7').ok, true);
  m = run(m, [1, 'S7 H7 D7 C7']);
  assert.equal(m.revolution, false);
});

test('第61条 革命が起きる最後の手は、出す前の状態で判定する', () => {
  const m = run(table(['S3 H3 D3 C3', 'S5 H5', 'S6 H6', 'S7 H7']), [0, 'S3 H3 D3 C3']);
  assert.deepEqual([m.finished, m.fouls, m.revolution], [[0], [], true]);
});

test('第62条 反則上がりは先に反則した人ほど下位', () => {
  let m = table(['S2', 'X1', 'S3 H5 H6', 'S7 H7']);
  m = run(m, [0, 'S2']);
  assert.deepEqual([m.fouls, m.pile.length], [[0], 1]); // 2で上がったカードは場に残る
  m = run(m, [1, 'X1'], [2, 'S3']); // そのジョーカーに♠3で返せる
  assert.deepEqual([m.fouls, m.turn], [[0, 1], 2]);
  m = run(m, [2, 'H5'], [3, 'S7'], [2, 'pass'], [3, 'H7']);
  assert.deepEqual(m.ranking, [3, 2, 1, 0]);
});

test('第18・62条 8切りの反則上がりでは場が流れ、左隣から始まる', () => {
  const m = run(table(['S8', 'S5 H5', 'S6 H6', 'S7 H7']), [0, 'S8']);
  assert.deepEqual([m.fouls, m.turn, m.pile.length], [[0], 1, 0]);
});

test('3人が反則上がりなら、残った1人が大富豪', () => {
  const m = run(table(['S8', 'H8', 'D8', 'S7 H7']), [0, 'S8'], [1, 'H8'], [2, 'D8']);
  assert.deepEqual(m.ranking, [3, 2, 1, 0]);
});

test('第65条の2 都落ち', () => {
  const last = { lastRanking: [2, 0, 1, 3] }; // 2番が前回の大富豪
  let m = run(table(['S4', 'S5 H5', 'S6 H6', 'S7 H7'], last), [0, 'S4']);
  assert.deepEqual([m.fallen, m.phase, m.turn], [2, 'play', 1]);
  assert.equal(attempt(m, 2, 'S6').ok, false);
  m = run(m, [1, 'S5'], [3, 'S7'], [1, 'pass'], [3, 'H7']);
  assert.deepEqual(m.ranking, [0, 3, 1, 2]);
});

test('第65条の2 反則上がりでは都落ちしない。反則者は都落ちした人より下', () => {
  const last = { lastRanking: [2, 0, 1, 3] };
  let m = run(table(['S2', 'S5 H5', 'S6 H6', 'S7 H7'], last), [0, 'S2']);
  assert.equal(m.fallen, null);
  // 都落ちのあとに反則上がりが出ても、反則した人が最下位
  m = run(table(['S4', 'S8', 'S6 H6', 'S7 H7'], last), [0, 'S4'], [1, 'S8']);
  assert.deepEqual([m.fallen, m.fouls, m.ranking], [2, [1], [0, 3, 2, 1]]);
});

test('第65条の2 前回の大富豪自身の反則上がりは都落ちではない', () => {
  const m = run(table(['S2', 'S5', 'S6 H6', 'S7 H7'], { lastRanking: [0, 1, 2, 3] }), [0, 'S2'], [1, 'pass'], [2, 'pass'], [3, 'pass'], [1, 'S5']);
  assert.deepEqual([m.fouls, m.fallen, m.finished], [[0], null, [1]]);
});

test('都落ちで残りが全員パス済みなら、その場で流れる', () => {
  let m = table(['S4 SK', 'H5 HQ', 'D6 D7', 'C9 C10'], { lastRanking: [3, 0, 1, 2] });
  m = run(m, [0, 'S4'], [1, 'pass'], [2, 'pass'], [3, 'C9'], [0, 'SK']);
  assert.deepEqual([m.fallen, m.turn, m.pile.length], [3, 1, 0]);
});

function finishGame(m) {
  while (m.phase === 'play' || m.phase === 'exchange') {
    for (let p = 0; p < m.n; p++) {
      const a = chooseAction(viewFor(m, p));
      if (a) { const r = applyAction(m, p, a); assert.ok(r.ok, r.message); m = r.state; }
    }
  }
  return m;
}

test('第13・14・66〜69条 2ゲーム目はカード交換をしてから大貧民が始める', () => {
  let m = finishGame(createMatch(4, seeded(5)));
  const rank = m.ranking;
  m = applyAction(m, 0, { type: 'next' }, seeded(6)).state;
  assert.equal(m.phase, 'exchange');
  assert.equal(attempt(m, rank[3], 'S3').code, 'phase'); // 交換が終わるまで出せない
  assert.deepEqual(exchangeDuty(m, rank[0]), { role: 'hi', partner: rank[3], count: 2 });
  assert.deepEqual(exchangeDuty(m, rank[2]), { role: 'lo', partner: rank[1], count: 1 });

  const before = m.hands.map((h) => [...h]);
  const poor = rank[3];
  assert.equal(applyAction(m, poor, { type: 'give', cards: before[poor].slice(0, 2) }).code, 'strongest');
  assert.equal(applyAction(m, poor, { type: 'give', cards: before[poor].slice(-1) }).code, 'count');
  const give = (p, cards) => { const r = applyAction(m, p, { type: 'give', cards }); assert.ok(r.ok, r.message); m = r.state; };
  give(poor, before[poor].slice(-2));
  assert.deepEqual(m.hands[rank[0]], before[rank[0]]); // 全員が決めるまで動かない
  assert.ok(!JSON.stringify(viewFor(m, rank[0])).includes(`"${before[poor].at(-1)}"`)); // 先に見えない
  give(rank[0], before[rank[0]].slice(0, 2));
  give(rank[2], before[rank[2]].slice(-1));
  give(rank[1], before[rank[1]].slice(0, 1));
  assert.deepEqual([m.phase, m.turn], ['play', poor]);
  assert.ok(before[poor].slice(-2).every((x) => m.hands[rank[0]].includes(x)));
  assert.ok(m.hands.every((h) => h.length === 13));
});

test('第11条 5人制の平民はカード交換をしない', () => {
  let m = finishGame(createMatch(5, seeded(3)));
  const middle = m.ranking[2];
  m = applyAction(m, 0, { type: 'next' }, seeded(4)).state;
  assert.equal(exchangeDuty(m, middle), null);
  assert.equal(applyAction(m, middle, { type: 'give', cards: [m.hands[middle][0]] }).code, 'duty');
});

test('第79・79の2・80条 4ゲームで1セット。ブラインドはセット中同じ', () => {
  let m = createMatch(4, seeded(9));
  const blind = m.blind;
  for (let g = 1; g <= 4; g++) {
    assert.equal(m.gameNo, g);
    assert.deepEqual(m.blind, blind);
    m = finishGame(m);
    if (g < 4) m = applyAction(m, 0, { type: 'next' }).state;
  }
  assert.equal(m.phase, 'setEnd');
  assert.equal(m.scores.reduce((a, b) => a + b), 12 * 4 + 2);
  const s = standings(m);
  assert.ok(m.scores[s[0]] >= m.scores[s[1]]);
  m = applyAction(m, 0, { type: 'next' }).state;
  assert.deepEqual([m.setNo, m.gameNo, m.phase, m.lastRanking], [2, 1, 'play', null]);
});

test('第79条の2 同点なら最終ゲームの順位が上の人', () => {
  assert.deepEqual(standings({ n: 4, scores: [10, 10, 12, 10], results: [{ ranking: [3, 1, 2, 0] }] }), [2, 3, 1, 0]);
});
