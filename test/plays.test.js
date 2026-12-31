import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlay, effectsOf, foulReasons, interpret, legalPlays, newLock, onlyFoulFinishes } from '../public/js/engine/plays.js';
import { deckFor, power, rankOf, secureInt, shuffle, sortCards } from '../public/js/engine/cards.js';
import { c, seeded } from './helpers.js';

const ctx = (field, o = {}) => ({ field: field ? interpret(c(field), !!o.revolution)[o.pick ?? 0] : null, lock: null, revolution: false, players: 4, ...o });
const can = (cards, k, as) => checkPlay(c(cards), k, as);
const ok = (cards, k, as) => assert.equal(can(cards, k, as).ok, true, `${cards} は出せるはず: ${can(cards, k, as).message}`);
const ng = (cards, k, code, as) => { const r = can(cards, k, as); assert.equal(r.ok, false, `${cards} は出せないはず`); assert.equal(r.code, code); };

test('第5・10・11条 使用カードの枚数', () => {
  assert.equal(deckFor(4).length, 54);
  assert.equal(deckFor(5).length, 54);
  assert.equal(deckFor(3).length, 40);
  assert.ok(!deckFor(3).some((x) => x[0] === 'C'));
});

test('第7・8条 強さの順。革命中もジョーカーは最強', () => {
  const order = (rev) => sortCards(c('X1 S2 SA SK SQ SJ S10 S9 S8 S7 S6 S5 S4 S3'), rev).join(' ');
  assert.equal(order(false), c('S3 S4 S5 S6 S7 S8 S9 S10 SJ SQ SK SA S2 X1').join(' '));
  assert.equal(order(true), c('S2 SA SK SQ SJ S10 S9 S8 S7 S6 S5 S4 S3 X1').join(' '));
});

test('第19〜22条 1枚・同じ数字の組', () => {
  ok('S5', ctx()); ok('S5 H5', ctx()); ok('S5 H5 D5', ctx()); ok('S5 H5 D5 C5 X1 X2', ctx()); ok('X1 X2', ctx());
  ng('S5 H6', ctx(), 'shape');
});

test('第23・35条 階段は同じマークで強さ順に3枚以上', () => {
  ok('S3 S4 S5', ctx()); ok('SQ SK SA', ctx()); ok('SK SA S2', ctx());
  ng('SA S2 S3', ctx(), 'shape'); ng('S3 S4', ctx(), 'shape'); ng('S3 H4 S5', ctx(), 'shape'); ng('S3 S4 S6', ctx(), 'shape');
});

test('第25条 同じ枚数・同じ構成', () => {
  ng('S6 H6', ctx('S5'), 'count'); ng('S6 S7 S8', ctx('S5 H5 D5'), 'type'); ng('S6 H6 D6', ctx('S3 S4 S5'), 'type');
  ng('S6 S7 S8 S9', ctx('S3 S4 S5'), 'count');
});

test('第26・27条 より強いこと。同じ強さは不可', () => {
  ok('S6', ctx('H5')); ng('S5', ctx('H5'), 'weak'); ng('S4', ctx('H5'), 'weak');
  ok('S4', ctx('H5', { revolution: true })); ng('S6', ctx('H5', { revolution: true }), 'weak');
});

test('第36条 階段はいちばん弱いカードどうしで比べる', () => {
  ok('H4 H5 H6', ctx('S3 S4 S5')); ng('H3 H4 H5', ctx('S3 S4 S5'), 'weak');
  ok('H3 H4 H5', ctx('S4 S5 S6', { revolution: true })); // 革命中のいちばん弱い札は 5 と 6
});

test('第28・39〜42条 ジョーカー1枚には♠3だけ', () => {
  ok('S3', ctx('X1')); ok('S3', ctx('X1', { revolution: true })); ok('S3', ctx('X1', { lock: ['H'] }));
  ng('X2', ctx('X1'), 'weak'); ng('H3', ctx('X1'), 'weak'); ng('H3', ctx('X1', { revolution: true }), 'weak');
  ng('S3 H3', ctx('X1 X2'), 'weak');
  ng('S3', ctx('S2'), 'weak');
});

test('第33・34条 ジョーカー入り階段は最も強く読む', () => {
  const low = (t, rev = false) => interpret(c(t), rev).find((o) => o.type === 'run')?.low;
  assert.equal(low('S4 S5 X1'), 4); // 4-5-6
  assert.equal(low('S3 X1 S5'), 3);
  assert.equal(low('SA S2 X1'), 14); // A-2-JK
  assert.equal(low('SK X1 S2 X2'), 13); // K-A-2-JK
  assert.equal(low('S5 X1 X2'), 5);
  assert.equal(low('S3 S4 X1', true), 14); // 革命中 4-3-JK
  assert.equal(low('S3 S7 X1'), undefined);
});

test('第21条 数字1枚＋ジョーカー2枚は宣言が必要。場があれば自動で決まる', () => {
  ng('S5 X1 X2', ctx(), 'declare'); ok('S5 X1 X2', ctx(), 'set'); ok('S5 X1 X2', ctx(), 'run');
  assert.equal(can('S5 X1 X2', ctx('H3 H4 H5')).play.type, 'run');
  assert.equal(can('S5 X1 X2', ctx('H4 D4 C4')).play.type, 'set');
});

test('第70条 5のペアに 6＋ジョーカー', () => ok('S6 X1', ctx('H5 D5')));

test('第54〜57条 縛りの成立', () => {
  const lock = (a, b) => newLock(interpret(c(b), false)[0], interpret(c(a), false)[0]);
  assert.deepEqual(lock('H5', 'H9'), ['H']);
  assert.equal(lock('H5', 'S9'), null);
  assert.deepEqual(lock('S5 H5', 'H8 S8'), ['S', 'H']);
  assert.equal(lock('S5 H5', 'S8 C8'), null); // 片縛りはない
  assert.deepEqual(lock('S3 S4 S5', 'S6 S7 S8'), ['S']);
  assert.equal(lock('S5 H5', 'S8 X1'), null); // ジョーカーでは始まらない
  assert.equal(lock('S5 X1', 'S8 H8'), null);
});

test('第55・57条 縛り中に出せるもの', () => {
  const h = ctx('H9', { lock: ['H'] });
  ok('HK', h); ng('SK', h, 'lock'); ok('X1', h);
  const sh = ctx('S8 H8', { lock: ['S', 'H'] });
  ok('H9 X1', sh); ng('C9 X1', sh, 'lock'); ng('S9 D9', sh, 'lock'); ok('X1 X2', sh);
});

test('第17・22の2・38の2・44・45・72条 場が流れる手', () => {
  const clear = (t, f = null, rev = false, i = 0) => effectsOf(interpret(c(t), rev)[i], { field: f && interpret(c(f), rev)[0], players: 4 }).clear;
  assert.equal(clear('S8'), 'eight'); assert.equal(clear('S8 X1'), 'eight'); assert.equal(clear('S6 S7 S8'), null);
  assert.equal(clear('S3', 'X1'), 'spade3'); assert.equal(clear('S3'), null);
  assert.equal(clear('X1 X2'), 'jokerPair'); assert.equal(clear('S5 H5 D5 C5 X1 X2'), 'six');
  assert.equal(clear('SA S2 X1'), 'topRun'); assert.equal(clear('SK X1 S2 X2'), 'topRun'); assert.equal(clear('SK SA S2'), null);
  assert.equal(clear('S3 S4 X1', null, true), 'topRun');
});

test('第48・49・11条 革命。階段革命はない', () => {
  const rev = (t, n = 4) => effectsOf(interpret(c(t), false)[0], { field: null, players: n }).revolution;
  assert.equal(rev('S7 H7 D7 C7'), true); assert.equal(rev('S7 H7 D7 X1'), true); assert.equal(rev('SQ HQ X1 X2'), true);
  assert.equal(rev('S7 H7 D7'), false); assert.equal(rev('S7 H7 D7', 3), true); assert.equal(rev('S3 S4 S5 S6'), false);
});

test('第60・61条 反則上がり', () => {
  const foul = (t, r = false, i = 0) => foulReasons(interpret(c(t), r)[i], r).join();
  assert.equal(foul('S2'), 'two'); assert.equal(foul('SK SA S2'), 'two'); assert.equal(foul('X1'), 'joker');
  assert.equal(foul('S8'), 'eight'); assert.equal(foul('S6 S7 S8'), ''); assert.equal(foul('S3'), 'spade3');
  assert.equal(foul('S3 H3'), ''); assert.equal(foul('H3'), ''); assert.equal(foul('S5 H5'), '');
  assert.equal(foul('S3', true), 'three'); assert.equal(foul('H3 D3', true), 'three'); assert.equal(foul('S5 S4 S3', true), 'three');
  assert.equal(foul('S2', true), ''); assert.equal(foul('S8 H8', true), 'eight');
  assert.equal(foul('S3 H3 D3 C3'), ''); assert.equal(foul('S2 H2 D2 C2', true), ''); // 判定は出す前の状態
});

test('正しく上がれない手札の検出', () => {
  assert.equal(onlyFoulFinishes(c('S2 X1'), false, 4), true);
  assert.equal(onlyFoulFinishes(c('S8'), false, 4), true);
  assert.equal(onlyFoulFinishes(c('S2 H4'), false, 4), false);
  assert.equal(onlyFoulFinishes(c('S3 H3'), false, 4), false);
});

test('列挙した手は、全部分集合を総当たりした結果と完全に一致する', () => {
  const norm = (cards) => sortCards(cards).map((x) => (x[0] === 'X' ? 'X' : x)).join(' ');
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = seeded(seed);
    const deck = shuffle(deckFor(4), rnd);
    const hand = [...new Set([...deck.slice(0, 8), ...(seed % 3 ? ['X1', 'X2'] : [])])];
    const revolution = seed % 2 === 0;
    const other = deck.filter((x) => !hand.includes(x));
    const opening = legalPlays(shuffle(other, rnd).slice(0, 12), { field: null, lock: null, revolution, players: 4 });
    for (const field of [null, ...shuffle(opening, rnd).slice(0, 6)]) {
      const lock = field && !field.jokers && seed % 4 === 0 ? field.suits : null;
      const k = { field, lock, revolution, players: 4 };
      const brute = new Set();
      for (let bits = 1; bits < 1 << hand.length; bits++) {
        const cards = hand.filter((_, i) => bits & (1 << i));
        for (const as of ['set', 'run']) { const r = checkPlay(cards, k, as); if (r.ok) brute.add(`${r.play.type}:${norm(cards)}`); }
      }
      const listed = new Set(legalPlays(hand, k).map((p) => `${p.type}:${norm(p.cards)}`));
      assert.deepEqual([...listed].sort(), [...brute].sort());
    }
  }
});

test('シャッフルは偏らず、カードを失わない', () => {
  const counts = Array(6).fill(0);
  for (let i = 0; i < 12000; i++) counts[secureInt(6)]++;
  assert.ok(counts.every((x) => Math.abs(x - 2000) < 300), counts.join());
  assert.deepEqual(shuffle(deckFor(4)).sort(), deckFor(4).sort());
  assert.equal(power(rankOf('X1'), true), 16);
});
