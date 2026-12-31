// 「何を出せるか」の判定。状態を持たない純粋な関数だけを置く。
//
// play（出し札）の形:
//   { type:'single'|'set'|'run', count, cards, suits, jokers,
//     rank,            … single / set のランク
//     low, slots }     … run（階段）のいちばん弱い位置の強さと、各位置が表すランク
// ctx（場の状況）の形:
//   { field: play|null, lock: [スート]|null, players: 3|4|5,
//     revolution: 今の強さが逆か（革命と11バックを合わせた結果）,
//     base: 場が流れたあとの強さが逆か（革命だけ）,
//     rules: 使っているローカルルールの id, waiting: まだ番が回ってくる相手の人数 }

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
    if (new Set(pows).size === pows.length && low >= 3 && low + count - 1 >= max) out.push(runFrom(low, cards, revolution));
  }
  return out;
}

/** いちばん弱い位置の強さを low とした階段。足りない位置はジョーカーで埋める。 */
function runFrom(low, cards, revolution) {
  const naturals = cards.filter((c) => !isJoker(c));
  const spare = cards.filter(isJoker);
  const slots = cards.map((_, i) => {
    const rank = rankAt(low + i, revolution);
    return { card: naturals.find((c) => rankOf(c) === rank) ?? spare.shift(), rank };
  });
  return { type: 'run', count: cards.length, jokers: cards.length - naturals.length, cards: slots.map((s) => s.card), suits: [suitOf(naturals[0])], low, slots };
}

/** 比較用の強さ。階段はいちばん弱いカードで比べる（第23条・第36条）。階段革命で強さが変わることがあるので、毎回数え直す。 */
export const strengthOf = (play, revolution) => (play.type === 'run'
  ? Math.min(...play.slots.map((s) => power(s.rank, revolution))) : power(play.rank, revolution));

const isSingleJoker = (play) => play?.type === 'single' && play.rank === JOKER;
const isSpade3 = (play) => play.type === 'single' && play.cards[0] === 'S3';

/** スペ3返しになるか（第39〜42条の2）。 */
export const isSpade3Return = (play, field) => isSpade3(play) && isSingleJoker(field);

/** 縛りを満たすか。ジョーカーは足りないマークを補える（第55〜57条）。片縛りでは、縛りのマークを含んでいればよい。 */
const fitsLock = (play, lock) => !lock || (play.type === 'run' ? lock.includes(play.suits[0])
  : lock.filter((s) => !play.suits.includes(s)).length <= play.jokers);
const isHalfLock = (field, lock) => field.type === 'set' && lock.length < field.count;
/** 階段縛りのとき、次に出せるただ1つの強さ。なければ null。 */
const exactStrength = ({ field, lock, revolution, rules = [] }) => (field && lock && rules.includes('numLock') ? strengthOf(field, revolution) + 1 : null);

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
  let play = options.find((o) => o.type === field.type);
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
    return isHalfLock(field, lock)
      ? no('lock', '片縛り', `${lockLabel(lock)}で縛られています。${lockLabel(lock)}を含む組だけ出せます。`)
      : no('lock', '第55条', `${lockLabel(lock)}で縛られています。${lockLabel(lock)}のカード（とジョーカー）だけ出せます。`);
  }
  const exact = exactStrength(ctx);
  // 階段縛りでは、ジョーカーを含む階段を「ちょうど次の数字から」と読めるなら、その読み方にする。
  if (exact && play.type === 'run' && play.jokers && play.low > exact && naturalsFit(play, exact, revolution)) play = runFrom(exact, cards, revolution);
  const mine = strengthOf(play, revolution);
  const theirs = strengthOf(field, revolution);
  if (mine === theirs) return no('weak', '第27条', '同じ強さのカードは出せません。場より強いカードが必要です。');
  if (mine < theirs) {
    return no('weak', '第26条', revolution
      ? '場より弱いカードです。今は強さが逆なので、数字は小さいほど強くなります。'
      : '場より弱いカードです。場より強いカードが必要です。');
  }
  if (exact && mine !== exact && play.rank !== JOKER) {
    return no('number', '階段縛り', exact === JOKER ? '次に出せるのはジョーカーだけです。' : `縛りの間は、数字も1つずつです。次に出せるのは${rankLabel(rankAt(exact, revolution))}${play.type === 'run' ? 'から始まる階段' : ''}です。`);
  }
  return { ok: true, play };
}
const naturalsFit = (play, low, revolution) => play.cards.every((c) => isJoker(c) || (power(rankOf(c), revolution) >= low && power(rankOf(c), revolution) < low + play.count));

/** この出し札で起きること。ctx は出す前の場の状況。 */
export function effectsOf(play, { field, players, rules = [], waiting = Infinity }) {
  const has = (id) => rules.includes(id);
  const same = play.type !== 'run'; // 数字の効果は、同じ数字の組で出したときだけ起きる
  const eight = same && play.rank === 8; // 第44条・第72条（公式では階段の8は対象外）
  const run8 = has('run8') && isRunWith8(play);
  const spade3 = isSpade3Return(play, field);
  const sixCards = play.type === 'set' && play.count === 6; // 第22条の2
  const jokerPair = play.type === 'set' && play.rank === JOKER; // 第17条
  const topRun = play.type === 'run' && play.slots.at(-1).rank === JOKER; // 第38条の2
  const skip = has('skip5') && same && play.rank === 5 ? play.count : 0;
  const revolution = (play.type === 'set' && play.count >= (players === 3 ? 3 : 4)) // 第48条・第11条
    || (has('runRev') && play.type === 'run' && play.count >= 4);
  const clear = eight ? 'eight' : run8 ? 'run8' : spade3 ? 'spade3' : sixCards ? 'six' : jokerPair ? 'jokerPair' : topRun ? 'topRun'
    : skip && skip >= waiting ? 'skip' : null;
  const step = same && has('give7') && play.rank === 7 ? 'give7' : same && has('drop10') && play.rank === 10 ? 'drop10' : null;
  return { clear, revolution, back: !clear && has('back11') && same && play.rank === 11, skip: clear ? 0 : skip, step };
}
const isRunWith8 = (play) => play.type === 'run' && play.slots.some((s) => s.rank === 8);

/** 縛りが新しく成立するなら、そのスートを返す（第54条・第57条補足）。 */
export function newLock(play, field, rules = []) {
  if (!field || play.jokers || field.jokers) return null;
  if (sameSuits(play.suits, field.suits)) return [...play.suits];
  const common = rules.includes('halfLock') && play.type === 'set' ? play.suits.filter((s) => field.suits.includes(s)) : [];
  return common.length ? common : null;
}

/** この手で上がると反則になる理由。空なら正しい上がり。強さが逆かどうかは出す前の状態で見る（第60条・第61条）。 */
export function foulReasons(play, revolution, rules = []) {
  const reasons = [];
  if (play.jokers) reasons.push('joker');
  if (!revolution && play.cards.some((c) => rankOf(c) === 15)) reasons.push('two');
  if (revolution && play.cards.some((c) => rankOf(c) === 3)) reasons.push('three');
  if (play.type !== 'run' ? play.rank === 8 : rules.includes('run8') && isRunWith8(play)) reasons.push('eight');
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
export function onlyFoulFinishes(hand, revolution, players, rules = []) {
  if (!hand.length) return false;
  return legalPlays(hand, { field: null, lock: null, revolution, players, rules }).every((p) => foulReasons(p, revolution, rules).length > 0);
}

/** 場に対して何を出せばよいかを短い言葉で説明する。 */
export function describeNeed(ctx) {
  const { field, lock, revolution } = ctx;
  if (!field) return '場は空です。好きな出し方で出せます（パスはできません）。';
  if (isSingleJoker(field)) return '場はジョーカー1枚。出せるのは♠3だけです。';
  const exact = exactStrength(ctx);
  const suits = !lock ? '' : isHalfLock(field, lock) ? `（${lockLabel(lock)}を含む組）` : `（${lockLabel(lock)}だけ）`;
  const count = field.type === 'single' ? '1枚' : `同じ数字${field.count}枚`;
  if (exact === JOKER) return '階段縛りなので、出せるのはジョーカーだけです。';
  if (exact) {
    const label = rankLabel(rankAt(exact, revolution));
    return field.type === 'run' ? `階段縛り：${label}から始まる${field.count}枚の階段${suits}だけ出せます。`
      : `階段縛り：${label}の${field.count}枚${suits}${field.count < 3 ? 'か、ジョーカー' : ''}です。`;
  }
  const label = rankLabel(rankAt(strengthOf(field, revolution), revolution));
  return `${field.type === 'run' ? `いちばん弱い数字が${label}より強い、${field.count}枚の階段` : `${label}より強い${count}`}${suits}を出せます。`;
}
