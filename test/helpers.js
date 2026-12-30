import { createMatch, applyAction } from '../public/js/engine/match.js';

/** 再現できる擬似乱数（テスト専用。本番は crypto を使う）。 */
export function seeded(seed) {
  let a = seed >>> 0;
  return (max) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
}

const R = { J: 11, Q: 12, K: 13, A: 14, 2: 15 };
/** 'S3 H10 DJ X1' のような書き方をカードIDの配列にする。 */
export const c = (text) => text.split(/\s+/).filter(Boolean).map((t) => (t[0] === 'X' ? t : t[0] + (R[t.slice(1)] ?? t.slice(1))));

/** 指定した手札で始まるゲームを作る。0番から始まる。 */
export function table(hands, extra = {}) {
  const m = createMatch(hands.length, seeded(1));
  m.hands = hands.map(c);
  m.turn = 0;
  m.log = [];
  return Object.assign(m, extra);
}

/** 'play S3 S4' / 'pass' を順に適用する。失敗したら例外にする。 */
export function run(m, ...steps) {
  for (const [p, text, as] of steps) {
    const action = text === 'pass' ? { type: 'pass' } : { type: 'play', cards: c(text), as };
    const r = applyAction(m, p, action);
    if (!r.ok) throw new Error(`${p}: ${text} → ${r.code} ${r.message}`);
    m = r.state;
  }
  return m;
}
export const attempt = (m, p, text, as) => applyAction(m, p, text === 'pass' ? { type: 'pass' } : { type: 'play', cards: c(text), as });
