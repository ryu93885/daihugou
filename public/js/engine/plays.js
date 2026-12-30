// 「何を出せるか」の判定。状態を持たない純粋な関数だけを置く。
//
// play（出し札）の形:
//   { type:'single'|'set'|'run', count, cards, suits, jokers,
//     rank,            … single / set のランク
//     low, slots }     … run（階段）のいちばん弱い位置の強さと、各位置が表すランク
// ctx（場の状況）の形:
//   { field: play|null, lock: [スート]|null, revolution: bool, players: 3|4|5 }

import { JOKER, SUITS, SUIT_MARKS, isJoker, power, rankAt, rankLabel, rankOf, sortCards, suitOf } from './cards.js';

const bySuit = (a, b) => SUITS.indexOf(a) - SUITS.indexOf(b);
const sameSuits = (a, b) => a.length === b.length && a.every((s, i) => s === b[i]);

/** カードの組が何として成立するかをすべて返す。成立しなければ空配列。 */
export function interpret(cards, revolution) {
  const count = cards.length;
  if (!count || new Set(cards).size !== count) return [];
  const naturals = cards.filter((c) => !isJoker(c));
  const jokers = count - naturals.length;
  const out = [];

  if (count === 1) {
    out.push({ type: 'single', count, cards: [...cards], suits: naturals.map(suitOf), jokers, rank: rankOf(cards[0]) });
    return out;
  }

  // 同じ数字（第20〜22条）。ジョーカー2枚だけのペアは最強のペア。
  const ranks = new Set(naturals.map(rankOf));
  if (ranks.size === 1 || (naturals.length === 0 && count === 2)) {
    out.push({
      type: 'set', count, jokers,
      cards: [...sortCards(naturals), ...cards.filter(isJoker)],
      suits: naturals.map(suitOf).sort(bySuit),
      rank: naturals.length ? rankOf(naturals[0]) : JOKER,
    });
  }

  // 階段（第23条・第33〜35条）。複数の読み方ができるときは最も強い階段として扱う。
  if (count >= 3 && naturals.length && new Set(naturals.map(suitOf)).size === 1) {
    const pows = naturals.map((c) => power(rankOf(c), revolution));
    const min = Math.min(...pows);
    const max = Math.max(...pows);
    const low = Math.min(min, JOKER - count + 1);
    if (new Set(pows).size === pows.length && low >= 3 && low + count - 1 >= max) {
      const spare = cards.filter(isJoker);
      const slots = [];
      for (let p = low; p < low + count; p++) {
        const i = pows.indexOf(p);
        slots.push({ card: i >= 0 ? naturals[i] : spare.shift(), rank: rankAt(p, revolution) });
      }
      out.push({ type: 'run', count, jokers, cards: slots.map((s) => s.card), suits: [suitOf(naturals[0])], low, slots });
    }
  }
  return out;
}

/** 比較用の強さ。階段はいちばん弱いカードで比べる（第23条・第36条）。 */
export const strengthOf = (play, revolution) => (play.type === 'run' ? play.low : power(play.rank, revolution));

const isSingleJoker = (play) => play?.type === 'single' && play.rank === JOKER;
const isSpade3 = (play) => play.type === 'single' && play.cards[0] === 'S3';

/** スペ3返しになるか（第39〜42条の2）。 */
export const isSpade3Return = (play, field) => isSpade3(play) && isSingleJoker(field);

/** 縛りを満たすか。ジョーカーは足りないマークを補える（第55〜57条）。 */
const fitsLock = (play, lock) => !lock || play.suits.every((s) => lock.includes(s));

export const typeName = (play) =>
  play.type === 'run' ? `${play.count}枚の階段`
    : play.type === 'single' ? '1枚出し'
      : { 2: 'ペア（2枚）', 3: 'トリプル（3枚）' }[play.count] ?? `同じ数字${play.count}枚`;
export const lockLabel = (lock) => lock.map((s) => SUIT_MARKS[s]).join('');

const no = (code, article, message) => ({ ok: false, code, article, message });

function explainShape(cards) {
  const naturals = cards.filter((c) => !isJoker(c));
  const suits = new Set(naturals.map(suitOf));
  const ranks = naturals.map(rankOf).sort((a, b) => a - b);
  const consecutive = ranks.length >= 2 && ranks.every((r, i) => i === 0 || r === ranks[i - 1] + 1);
  if (consecutive && suits.size === 1 && cards.length === 2) return no('shape', '第35条', '階段は3枚以上から出せます。2枚の連番は出せません。');
  if (consecutive && suits.size > 1) return no('shape', '第23条', '階段は、全部同じマークでないと出せません。');
  if (suits.size === 1 && cards.length >= 3) return no('shape', '第23条', '数字がつながっていません。階段は強さの順に続く連番です。');
  return no('shape', '第19〜23条', '一緒に出せるのは「同じ数字」か「同じマークの3枚以上の連番（階段）」です。');
}

/**
 * 選んだカードを今出せるか判定する。出せないときは理由と条文番号を返す。
 * as: 「数字1枚＋ジョーカー2枚」を空の場に出すときの宣言（'set' | 'run'、第21条）。
 */
export function checkPlay(cards, ctx, as) {
  const { field, lock, revolution } = ctx;
  if (!cards.length) return no('empty', '', '出すカードを選んでください。');
  let options = interpret(cards, revolution);
  if (!options.length) return explainShape(cards);

  if (!field) {
    if (options.length > 1) {
      if (as !== 'set' && as !== 'run') return { ...no('declare', '第21条', '「同じ数字3枚」か「階段」かを選んでください。'), options };
      options = options.filter((o) => o.type === as);
    }
    return { ok: true, play: options[0] };
  }

  if (cards.length !== field.count) {
    return no('count', '第25条', `場は${typeName(field)}です。同じ${field.count}枚で出してください。`);
  }
  const play = options.find((o) => o.type === field.type);
  if (!play) {
    return no('type', '第25条', field.type === 'run' ? '場は階段です。階段で出してください。' : '場は同じ数字の組です。階段では出せません。');
  }
  if (isSpade3Return(play, field)) return { ok: true, play };
  if (isSingleJoker(field)) {
    return isSingleJoker(play)
      ? no('weak', '第28条', 'ジョーカーにジョーカーは重ねられません。返せるのは♠3だけです。')
      : no('weak', '第39条', '1枚のジョーカーに勝てるのは♠3だけです（スペ3返し）。');
  }
  if (!fitsLock(play, lock)) {
    return no('lock', '第55条', `${lockLabel(lock)}で縛られています。${lockLabel(lock)}のカード（とジョーカー）だけ出せます。`);
  }
  const mine = strengthOf(play, revolution);
  const theirs = strengthOf(field, revolution);
  if (mine === theirs) return no('weak', '第27条', '同じ強さのカードは出せません。場より強いカードが必要です。');
  if (mine < theirs) {
    return no('weak', '第26条', revolution
      ? '場より弱いカードです。革命中なので、数字は小さいほど強くなります。'
      : '場より弱いカードです。場より強いカードが必要です。');
  }
  return { ok: true, play };
}

/** この出し札で起きること（場流し・革命）。field は出す前の場。 */
export function effectsOf(play, field, players) {
  const eight = play.type !== 'run' && play.rank === 8; // 第44条・第72条（階段の8は対象外）
  const spade3 = isSpade3Return(play, field);
  const sixCards = play.type === 'set' && play.count === 6; // 第22条の2
  const jokerPair = play.type === 'set' && play.rank === JOKER; // 第17条
  const topRun = play.type === 'run' && play.low + play.count - 1 === JOKER; // 第38条の2
  const revolution = play.type === 'set' && play.count >= (players === 3 ? 3 : 4); // 第48条・第11条
  const clear = eight ? 'eight' : spade3 ? 'spade3' : sixCards ? 'six' : jokerPair ? 'jokerPair' : topRun ? 'topRun' : null;
  return { clear, revolution };
}

/** 縛りが新しく成立するなら、そのスートを返す（第54条・第57条補足）。 */
export function newLock(play, field) {
  if (!field || play.jokers || field.jokers) return null;
  return sameSuits(play.suits, field.suits) ? [...play.suits] : null;
}

/** この手で上がると反則になる理由。空なら正しい上がり。革命の有無は出す前の状態で見る（第60条・第61条）。 */
export function foulReasons(play, revolution) {
  const reasons = [];
  if (play.jokers) reasons.push('joker');
  if (!revolution && play.cards.some((c) => rankOf(c) === 15)) reasons.push('two');
  if (revolution && play.cards.some((c) => rankOf(c) === 3)) reasons.push('three');
  if (play.type !== 'run' && play.rank === 8) reasons.push('eight');
  if (!revolution && isSpade3(play)) reasons.push('spade3');
  return reasons;
}

export function groupBy(items, fn) {
  const m = new Map();
  for (const x of items) m.set(fn(x), [...(m.get(fn(x)) ?? []), x]);
  return m;
}

function combinations(items, k) {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const [head, ...tail] = items;
  return [...combinations(tail, k - 1).map((c) => [head, ...c]), ...combinations(tail, k)];
}

/** 手札から出せるものをすべて列挙する（2枚のジョーカーは同じものとして1通りに数える）。 */
export function legalPlays(hand, ctx) {
  const { field, revolution } = ctx;
  const jokers = hand.filter(isJoker);
  const naturals = hand.filter((c) => !isJoker(c));
  const groups = new Set();
  const add = (cards) => {
    if (!field || field.count === cards.length) groups.add(sortCards(cards).join(' '));
  };

  for (const c of naturals) add([c]);
  if (jokers.length) add([jokers[0]]);
  if (jokers.length === 2) add(jokers);

  if (!field || field.type === 'set') {
    for (const same of groupBy(naturals, rankOf).values()) {
      for (let k = 1; k <= same.length; k++) {
        for (const combo of combinations(same, k)) {
          for (let j = 0; j <= jokers.length; j++) if (k + j >= 2) add([...combo, ...jokers.slice(0, j)]);
        }
      }
    }
  }

  if (!field || field.type === 'run') {
    for (const suit of SUITS) {
      const at = new Map(naturals.filter((c) => suitOf(c) === suit).map((c) => [power(rankOf(c), revolution), c]));
      if (!at.size) continue;
      const longest = at.size + jokers.length;
      for (let count = field ? field.count : 3; count <= (field ? field.count : longest); count++) {
        for (let low = 3; low + count - 1 <= JOKER; low++) {
          const window = Array.from({ length: count }, (_, i) => low + i);
          for (let j = 0; j <= jokers.length; j++) {
            for (const holes of combinations(window, j)) {
              const cards = window.filter((p) => !holes.includes(p)).map((p) => at.get(p));
              if (cards.length && cards.every(Boolean)) add([...cards, ...jokers.slice(0, j)]);
            }
          }
        }
      }
    }
  }

  const out = [];
  for (const key of groups) {
    const cards = key.split(' ');
    const res = checkPlay(cards, ctx);
    if (res.ok) out.push(res.play);
    else if (res.code === 'declare') out.push(...res.options);
  }
  return out;
}

/** 残りの手札に「正しく上がれる最後の1手」が1つも作れないなら true（初心者向けの注意に使う）。 */
export function onlyFoulFinishes(hand, revolution, players) {
  if (!hand.length) return false;
  return legalPlays(hand, { field: null, lock: null, revolution, players }).every((p) => foulReasons(p, revolution).length > 0);
}

/** 場に対して何を出せばよいかを短い言葉で説明する。 */
export function describeNeed(ctx) {
  const { field, lock, revolution } = ctx;
  if (!field) return '場は空です。好きな出し方で出せます（パスはできません）。';
  if (isSingleJoker(field)) return '場はジョーカー1枚。出せるのは♠3だけです。';
  const base = field.type === 'run'
    ? `いちばん弱い数字が${rankLabel(rankAt(field.low, revolution))}より強い、${field.count}枚の階段`
    : `${rankLabel(field.rank)}より強い${field.type === 'single' ? '1枚' : `同じ数字${field.count}枚`}`;
  return `${base}${lock ? `（${lockLabel(lock)}だけ）` : ''}を出せます。`;
}
