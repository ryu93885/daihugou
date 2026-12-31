// CPU の打ち手。人間と同じ「自分に見えている情報（view）」だけを使い、他人の手札は見ない。

import { JOKER, SUITS, isJoker, power, rankOf, suitOf } from './cards.js';
import { effectsOf, foulReasons, groupBy, legalPlays, onlyFoulFinishes, strengthOf } from './plays.js';
import { contextOfView } from './match.js';

/** その組で場を取れそうな度合い（0〜1）。 */
function control(count, pow, rank) {
  if (rank === 8) return 0.9;
  if (pow >= JOKER) return 0.95;
  const base = Math.max(0, (pow - 8) / 7); // 2 で 1、9 で 0.14
  return Math.min(0.92, base * 0.85 + (count - 1) * 0.12);
}

/** 手札を出し切るまでにかかる手間の見積もり。小さいほどよい。 */
function cost(hand, revolution, players, rules) {
  if (!hand.length) return 0;
  const naturals = hand.filter((c) => !isJoker(c));
  const jokers = hand.length - naturals.length;
  const setsCost = (cards) => {
    let sum = 0;
    for (const [rank, same] of groupBy(cards, rankOf)) sum += 1 - control(same.length, power(rank, revolution), rank) * 0.85;
    return sum;
  };
  let best = setsCost(naturals);
  // 階段を1本抜き出したほうが得なら、そちらを採る。
  for (const suit of SUITS) {
    const at = new Map(naturals.filter((c) => suitOf(c) === suit).map((c) => [power(rankOf(c), revolution), c]));
    for (const low of at.keys()) {
      const run = [];
      for (let p = low; at.has(p); p++) run.push(at.get(p));
      if (run.length >= 3) best = Math.min(best, 0.45 + setsCost(naturals.filter((c) => !run.includes(c))));
    }
  }
  const stuck = onlyFoulFinishes(hand, revolution, players, rules) ? 4 : 0;
  return best + jokers * 0.1 + stuck;
}

/** 先を読まず、出せる中でいちばん弱い手を出す。初めての人によくある出し方。 */
function simplePlay(view) {
  const ctx = contextOfView(view);
  const plays = legalPlays(view.hand, ctx);
  const safe = plays.filter((p) => p.count < view.hand.length || !foulReasons(p, ctx.revolution, ctx.rules).length);
  if (!safe.length && ctx.field) return { type: 'pass' };
  const [play] = (safe.length ? safe : plays).sort((a, b) => a.jokers - b.jokers
    || strengthOf(a, ctx.revolution) - strengthOf(b, ctx.revolution) || b.count - a.count);
  return { type: 'play', cards: play.cards, as: play.type };
}

/** 手番で選ぶ操作を返す。残りの手札が出しやすくなる手を選ぶ。 */
export function choosePlay(view) {
  const ctx = contextOfView(view);
  const { hand, n } = view;
  const { rules, revolution, base } = ctx; // revolution は今の強さ、base は場が流れたあとの強さが逆か
  const plays = legalPlays(hand, ctx);
  const danger = Math.min(...view.counts.filter((c, p) => p !== view.me && c > 0)) <= 3; // 誰かが上がりそう
  let best = null;
  for (const play of plays) {
    const rest = hand.filter((c) => !play.cards.includes(c));
    const effects = effectsOf(play, ctx);
    let score;
    if (!rest.length) {
      score = foulReasons(play, revolution, rules).length ? 50 : -50;
    } else {
      score = cost(rest, effects.revolution ? !base : base, n, rules);
      if (effects.step) score -= 0.5 * Math.min(play.count, rest.length); // いらない札を手放せる
      if (effects.skip) score -= 0.1 * effects.skip;
      if (effects.clear) score -= 0.55; // 場を取ってもう一度出せる
      else score -= control(play.count, strengthOf(play, revolution), play.rank) * (danger ? 0.5 : 0.15);
      score += play.jokers * (danger ? 0.1 : 0.35); // ジョーカーは温存
      score += strengthOf(play, revolution) * 0.01;
    }
    if (!best || score < best.score) best = { score, play };
  }
  const passScore = cost(hand, base, n, rules) + (danger ? 0.5 : 0.12);
  if (ctx.field && (!best || best.score > passScore)) return { type: 'pass' };
  return { type: 'play', cards: best.play.cards, as: best.play.type };
}

/** 7渡し・10捨てで手放すカードを選ぶ。残りの手札がいちばん楽になるように、1枚ずつ決める。 */
function chooseStep(view) {
  const { rules, base } = contextOfView(view);
  const last = view.pile.at(-1)?.play;
  const value = (hand) => (hand.length ? cost(hand, base, view.n, rules) : last?.jokers ? 50 : -50); // ジョーカーを出した直後に手札をなくすと反則
  const cards = [];
  let rest = view.hand;
  while (cards.length < view.step.count) {
    const options = rest.map((card) => ({ card, score: value(rest.filter((c) => c !== card)) + (isJoker(card) ? 1 : 0) }));
    const best = options.reduce((a, b) => (b.score < a.score ? b : a));
    if (best.score >= value(rest)) break;
    cards.push(best.card);
    rest = rest.filter((c) => c !== best.card);
  }
  return { type: 'step', cards };
}

/** カード交換で渡すカードを選ぶ。 */
export function chooseGive(view) {
  const { role, count } = view.exchange.duty;
  const strongFirst = [...view.hand].sort((a, b) => power(rankOf(b), false) - power(rankOf(a), false));
  if (role === 'lo') return { type: 'give', cards: strongFirst.slice(0, count) };
  // 上位者は、渡したあとの手札がいちばん楽になる組み合わせを渡す。
  const candidates = view.hand.filter((c) => !isJoker(c));
  let best = null;
  const consider = (cards) => {
    const score = cost(view.hand.filter((c) => !cards.includes(c)), false, view.n, view.rules);
    if (!best || score < best.score) best = { score, cards };
  };
  candidates.forEach((a, i) => {
    if (count === 1) consider([a]);
    else candidates.slice(i + 1).forEach((b) => consider([a, b]));
  });
  return { type: 'give', cards: best.cards };
}

/**
 * view の持ち主が今すべき操作。することがなければ null。
 * level: 'hard' は毎回先を読む。'normal' は2回に1回。'easy' は読まない。
 */
export function chooseAction(view, level = 'hard', random = Math.random) {
  if (view.phase === 'exchange') return view.exchange.duty && !view.exchange.mine ? chooseGive(view) : null;
  if (view.phase !== 'play' || view.turn !== view.me) return null;
  if (view.step) return chooseStep(view);
  return level === 'easy' || (level === 'normal' && random() < 0.5) ? simplePlay(view) : choosePlay(view);
}
