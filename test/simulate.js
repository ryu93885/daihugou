import assert from 'node:assert/strict';
import { activePlayers, applyAction, contextOf, createMatch, viewFor } from '../public/js/engine/match.js';
import { chooseAction } from '../public/js/engine/cpu.js';
import { legalPlays } from '../public/js/engine/plays.js';
import { seeded } from './helpers.js';

/** 出せる手の中からでたらめに選ぶ。反則上がりなど、CPUが避ける状況も通すため。 */
function randomAction(m, p, rnd) {
  if (m.phase !== 'play') return chooseAction(viewFor(m, p));
  if (m.step) return { type: 'step', cards: m.hands[p].slice(0, rnd(m.step.count + 1)) };
  const plays = legalPlays(m.hands[p], contextOf(m));
  if (!plays.length || (m.pile.length && rnd(5) === 0)) return { type: 'pass' };
  const play = plays[rnd(plays.length)];
  return { type: 'play', cards: play.cards, as: play.type };
}

/** CPUどうしで対戦させ、毎手「秘密が漏れていないか」「状態が壊れていないか」を確かめる。 */
export function simulate(n, matches, games, pickRules = () => []) {
  const seen = new Set();
  for (let i = 0; i < matches; i++) {
    const rnd = seeded(1000 * n + i);
    let m = createMatch(n, rnd, pickRules(i));
    for (let g = 0; g < games; g++) {
      let guard = 0;
      while (m.phase === 'play' || m.phase === 'exchange') {
        assert.ok(++guard < 900, '終わらないゲーム');
        const p = m.phase === 'play' ? m.turn : m.exchange.pairs.flatMap((x) => [x.hi, x.lo]).find((q) => !m.exchange.give[q]);
        for (let q = 0; q < n; q++) checkNoLeak(m, q);
        checkNoLeak(m, null);
        const wild = i % 2 && p % 2;
        const r = applyAction(m, p, wild ? randomAction(m, p, rnd) : chooseAction(viewFor(m, p)), rnd);
        assert.ok(r.ok, r.message);
        m = r.state;
        assert.equal(new Set([...m.hands.flat(), ...m.pile.flatMap((x) => x.play.cards)]).size, m.hands.flat().length + m.pile.reduce((s, x) => s + x.play.count, 0), 'カードが増えた');
        if (m.phase === 'play') assert.ok(activePlayers(m).includes(m.turn) && m.hands[m.turn].length > 0, '手番の人が動けない');
      }
      for (const e of m.log) { seen.add(e.t); if (e.t === 'clear') seen.add(e.why); }
      assert.deepEqual([...m.ranking].sort(), [...Array(n).keys()]);
      m = applyAction(m, 0, { type: 'next' }, rnd).state;
    }
  }
  return seen;
}

/** 見える情報に、他人の手札（自分とやり取りしたものを除く）とブラインドカードが含まれないこと。 */
function checkNoLeak(m, q) {
  const shown = new Set(JSON.stringify(viewFor(m, q)).match(/(?<=")[SHDCX]\d+(?=")/g));
  const known = new Set([...m.traded, ...m.handed].filter((t) => t.from === q || t.to === q).flatMap((t) => t.cards));
  m.hands.forEach((hand, o) => {
    if (o !== q) for (const x of hand) assert.ok(known.has(x) || !shown.has(x), `${o}番の${x}が${q}番に漏れている`);
  });
  for (const x of m.blind) assert.ok(!shown.has(x), `ブラインドカード${x}が漏れている`);
}
