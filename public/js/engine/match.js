// 試合の進行（配札 → カード交換 → プレイ → 順位 → 次のゲーム）を管理する審判。
// 状態は JSON にできる素のオブジェクト。applyAction は元の状態を変えず、新しい状態を返す。
// 端末1台で遊ぶときはブラウザ、オンラインではサーバーが、同じこのファイルを実行する。

import { deckFor, isCard, isJoker, rankOf, secureInt, shuffle, sortCards, power } from './cards.js';
import { checkPlay, effectsOf, foulReasons, newLock } from './plays.js';

export const GAMES_PER_SET = 4; // 第79条
export const FINAL_GAME_BONUS = 2; // 第79条の2

/** 順位名と点数。4人制は第79条の2、3人制は連盟の3人制ルール。5人制の点数は公式に定めがないため独自。 */
export const RANKS = {
  3: { names: ['富豪', '平民', '貧民'], points: [6, 3, 0] },
  4: { names: ['大富豪', '富豪', '貧民', '大貧民'], points: [6, 4, 2, 0] },
  5: { names: ['大富豪', '富豪', '平民', '貧民', '大貧民'], points: [8, 6, 4, 2, 0] },
};
const BLIND = { 3: 1, 4: 2, 5: 4 }; // 第10条・第11条・第80条
/** カード交換 [上位の順位, 下位の順位, 枚数]（第67条・第11条） */
const EXCHANGES = { 3: [[0, 2, 1]], 4: [[0, 3, 2], [1, 2, 1]], 5: [[0, 4, 2], [1, 3, 1]] };

const next = (m, p) => (p + 1) % m.n;

export function createMatch(n, randInt = secureInt) {
  if (!RANKS[n]) throw new Error('players must be 3, 4 or 5');
  const m = { v: 1, n, seq: 0, setNo: 0 };
  startSet(m, randInt);
  return m;
}

function startSet(m, randInt) {
  m.setNo += 1;
  m.gameNo = 0;
  m.scores = Array(m.n).fill(0);
  m.results = [];
  m.lastRanking = null;
  // 席順はそのままに、♠の席（最初に始める人）だけを引き直す。
  m.spade = randInt(m.n);
  // ブラインドカードはジョーカー以外から選び、セットの間は変えない（第80条）。
  m.blind = shuffle(deckFor(m.n).filter((c) => !isJoker(c)), randInt).slice(0, BLIND[m.n]);
  startGame(m, randInt);
}

function startGame(m, randInt) {
  const { n, lastRanking } = m;
  m.gameNo += 1;
  const dealer = lastRanking ? lastRanking[n - 1] : m.spade; // 第13条・第14条
  const deck = shuffle(deckFor(n).filter((c) => !m.blind.includes(c)), randInt);
  m.hands = Array.from({ length: n }, () => []);
  let to = next(m, dealer);
  for (const card of deck) {
    m.hands[to].push(card);
    to = next(m, to);
  }
  m.hands = m.hands.map((h) => sortCards(h));
  Object.assign(m, {
    turn: dealer, pile: [], lock: null, lead: null, revolution: false,
    passed: Array(n).fill(false), finished: [], fouls: [], fallen: null, ranking: null,
    exchange: null, traded: [], log: [], trickStart: 0, prevTrickStart: 0,
  });
  if (lastRanking) {
    m.phase = 'exchange';
    m.exchange = {
      pairs: EXCHANGES[n].map(([hi, lo, count]) => ({ hi: lastRanking[hi], lo: lastRanking[lo], count })),
      give: Array(n).fill(null),
    };
  } else {
    m.phase = 'play';
    m.log.push({ t: 'start', p: dealer, why: 'spade' });
  }
}

/** p の交換条件。交換しない人は null。 */
export function exchangeDuty(m, p) {
  for (const { hi, lo, count } of m.exchange?.pairs ?? []) {
    if (p === hi) return { role: 'hi', partner: lo, count };
    if (p === lo) return { role: 'lo', partner: hi, count };
  }
  return null;
}

/** 下位者は最も強い札から順に渡す。同じ強さならマークは自由（第68条）。 */
export function isStrongestSet(hand, cards) {
  const top = (list) => list.map((c) => power(rankOf(c), false)).sort((a, b) => b - a);
  const need = top(hand).slice(0, cards.length);
  return top(cards).every((v, i) => v === need[i]);
}

const fail = (code, message, article = '') => ({ ok: false, code, message, article });
const inPlay = (m, p) => !m.finished.includes(p) && !m.fouls.includes(p) && m.fallen !== p;
export const activePlayers = (m) => [...Array(m.n).keys()].filter((p) => inPlay(m, p));

/** 操作を1つ適用する。成功すると { ok:true, state }、だめなら理由つきの { ok:false }。 */
export function applyAction(state, p, action, randInt = secureInt) {
  if (!Number.isInteger(p) || p < 0 || p >= state.n || !action) return fail('bad', '不正な操作です。');
  const m = structuredClone(state);
  let res;
  switch (action.type) {
    case 'play': res = doPlay(m, p, action.cards, action.as); break;
    case 'pass': res = doPass(m, p); break;
    case 'give': res = doGive(m, p, action.cards); break;
    case 'next': res = doNext(m, randInt); break;
    default: return fail('bad', '不正な操作です。');
  }
  if (!res.ok) return res;
  m.seq += 1;
  return { ok: true, state: m };
}

function ownCards(m, p, cards) {
  return Array.isArray(cards) && cards.length > 0 && cards.length <= m.hands[p].length
    && cards.every(isCard) && new Set(cards).size === cards.length && cards.every((c) => m.hands[p].includes(c));
}
const removeCards = (hand, cards) => hand.filter((c) => !cards.includes(c));

function doGive(m, p, cards) {
  if (m.phase !== 'exchange') return fail('phase', '今はカード交換の時間ではありません。');
  const duty = exchangeDuty(m, p);
  if (!duty) return fail('duty', '平民はカード交換をしません。', '第11条');
  if (m.exchange.give[p]) return fail('duty', 'もう渡すカードを決めています。');
  if (!ownCards(m, p, cards) || cards.length !== duty.count) return fail('count', `${duty.count}枚選んでください。`, '第67条');
  if (duty.role === 'lo' && !isStrongestSet(m.hands[p], cards)) {
    return fail('strongest', 'いちばん強いカードから順に渡します。同じ強さならマークは選べます。', '第68条');
  }
  m.exchange.give[p] = [...cards];

  // 全員が決めてから同時に交換する（第66条）。
  if (m.exchange.pairs.every(({ hi, lo }) => m.exchange.give[hi] && m.exchange.give[lo])) {
    const { pairs, give } = m.exchange;
    for (const { hi, lo } of pairs) {
      for (const [from, to] of [[hi, lo], [lo, hi]]) {
        m.hands[from] = removeCards(m.hands[from], give[from]);
        m.traded.push({ from, to, cards: give[from] });
      }
      m.hands[hi] = sortCards([...m.hands[hi], ...give[lo]]);
      m.hands[lo] = sortCards([...m.hands[lo], ...give[hi]]);
    }
    m.exchange = null;
    m.phase = 'play';
    m.log.push({ t: 'start', p: m.turn, why: 'last' });
  }
  return { ok: true };
}

const fieldOf = (m) => m.pile.at(-1)?.play ?? null;
export const contextOf = (m) => ({ field: fieldOf(m), lock: m.lock, revolution: m.revolution, players: m.n });

function doPlay(m, p, cards, as) {
  if (m.phase !== 'play') return fail('phase', '今はカードを出せません。');
  if (m.turn !== p) return fail('turn', 'あなたの番ではありません。', '第15条');
  if (!ownCards(m, p, cards)) return fail('cards', '手札にないカードです。');
  const check = checkPlay(cards, contextOf(m), as);
  if (!check.ok) return fail(check.code, check.message, check.article);

  const { play } = check;
  const field = fieldOf(m);
  const effects = effectsOf(play, field, m.n);
  const hand = removeCards(m.hands[p], cards);
  const fouls = hand.length ? [] : foulReasons(play, m.revolution);

  m.hands[p] = hand;
  m.pile.push({ by: p, play });
  m.lead = p;
  m.log.push({ t: 'play', p, play, left: hand.length });

  if (!m.lock && !effects.clear) {
    m.lock = newLock(play, field);
    if (m.lock) m.log.push({ t: 'lock', suits: m.lock });
  }
  if (effects.revolution) {
    m.revolution = !m.revolution;
    m.log.push({ t: 'revolution', on: m.revolution });
  }

  if (!hand.length) {
    if (fouls.length) {
      m.fouls.push(p); // 上がりには数えない（第62条）
      m.log.push({ t: 'foul', p, reasons: fouls });
    } else {
      m.finished.push(p);
      m.log.push({ t: 'finish', p, place: m.finished.length });
      const champion = m.lastRanking?.[0];
      if (m.finished.length === 1 && champion !== undefined && champion !== p && inPlay(m, champion)) {
        m.fallen = champion; // 都落ち（第65条の2）
        m.log.push({ t: 'fallen', p: champion });
      }
    }
  }
  if (activePlayers(m).length <= 1) return endGame(m);
  if (effects.clear) clearField(m, effects.clear);
  else advance(m);
  return { ok: true };
}

function doPass(m, p) {
  if (m.phase !== 'play') return fail('phase', '今はパスできません。');
  if (m.turn !== p) return fail('turn', 'あなたの番ではありません。', '第15条');
  if (!m.pile.length) return fail('starter', '場が空のときはパスできません。必ずカードを出します。', '第16条');
  m.passed[p] = true;
  m.log.push({ t: 'pass', p });
  advance(m);
  return { ok: true };
}

/** 次の手番へ。最後に出した人以外が全員パスしていれば場を流す（第17条）。 */
function advance(m) {
  const waiting = activePlayers(m).filter((q) => q !== m.lead && !m.passed[q]);
  if (!waiting.length) return clearField(m, 'pass');
  let q = next(m, m.turn);
  while (!waiting.includes(q)) q = next(m, q);
  m.turn = q;
}

/** 場を流す。次は最後に出した人、抜けていればその左隣から順に見て最初に残っている人（第18条）。 */
function clearField(m, why) {
  let q = m.lead;
  while (!inPlay(m, q)) q = next(m, q);
  m.log.push({ t: 'clear', why, p: q });
  m.pile = [];
  m.lock = null;
  m.passed = Array(m.n).fill(false);
  m.turn = q;
  m.prevTrickStart = m.trickStart;
  m.trickStart = m.log.length;
}

function endGame(m) {
  // 有効な上がり → 残った人 → 都落ち → 反則上がり（先に反則した人ほど下位）（第62条・第65条・第65条の2）
  m.ranking = [...m.finished, ...activePlayers(m), ...(m.fallen === null ? [] : [m.fallen]), ...[...m.fouls].reverse()];
  const { points } = RANKS[m.n];
  const gained = Array(m.n).fill(0);
  m.ranking.forEach((p, i) => {
    gained[p] = points[i] + (i === 0 && m.gameNo === GAMES_PER_SET ? FINAL_GAME_BONUS : 0);
    m.scores[p] += gained[p];
  });
  m.results.push({ ranking: m.ranking, gained, fouls: m.fouls, fallen: m.fallen });
  m.log.push({ t: 'end' });
  m.phase = m.gameNo === GAMES_PER_SET ? 'setEnd' : 'gameEnd';
  return { ok: true };
}

function doNext(m, randInt) {
  if (m.phase === 'gameEnd') {
    m.lastRanking = m.ranking;
    startGame(m, randInt);
  } else if (m.phase === 'setEnd') {
    startSet(m, randInt);
  } else return fail('phase', 'まだゲームの途中です。');
  return { ok: true };
}

/** セットの順位。合計点が同じなら最終ゲームの順位が上の人が上位（第79条の2）。 */
export function standings(m) {
  const last = m.results.at(-1)?.ranking ?? [...Array(m.n).keys()];
  return [...Array(m.n).keys()].sort((a, b) => m.scores[b] - m.scores[a] || last.indexOf(a) - last.indexOf(b));
}

/**
 * プレイヤー p（観戦・画面共有は null）に見せてよい情報だけを取り出す。
 * 端末へ送るのは必ずこの結果だけにする。他人の手札とブラインドカードは含めない。
 */
export function viewFor(m, p) {
  const over = m.phase === 'gameEnd' || m.phase === 'setEnd';
  const duty = m.phase === 'exchange' && p !== null ? exchangeDuty(m, p) : null;
  // 流れた札は伏せるのが公式（第17条）。直前の場までを残し、全記録はゲーム終了後にだけ見せる。
  const from = over ? 0 : m.prevTrickStart;
  return {
    n: m.n, seq: m.seq, me: p, phase: m.phase, setNo: m.setNo, gameNo: m.gameNo, spade: m.spade,
    hand: p === null ? null : sortCards(m.hands[p], m.revolution),
    counts: m.hands.map((h) => h.length),
    turn: m.phase === 'play' ? m.turn : null,
    pile: m.pile, lock: m.lock, lead: m.lead, revolution: m.revolution,
    passed: m.passed, finished: m.finished, fouls: m.fouls, fallen: m.fallen,
    ranking: m.ranking, lastRanking: m.lastRanking, scores: m.scores, results: m.results,
    standings: over ? standings(m) : null,
    blind: m.phase === 'setEnd' ? m.blind : null,
    exchange: m.phase === 'exchange'
      ? { duty, done: m.exchange.give.map(Boolean), players: m.exchange.pairs.flatMap((x) => [x.hi, x.lo]), mine: p === null ? null : m.exchange.give[p] }
      : null,
    traded: p === null ? [] : m.traded.filter((t) => t.from === p || t.to === p),
    log: m.log.slice(from).map((e, i) => ({ ...e, i: from + i })),
    trickStart: m.trickStart,
  };
}
export const contextOfView = (v) => ({ field: v.pile.at(-1)?.play ?? null, lock: v.lock, revolution: v.revolution, players: v.n });
