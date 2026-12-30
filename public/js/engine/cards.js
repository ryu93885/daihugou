// カードの表現と強さ。
// カードID: スート1文字 + ランク番号（例 'S3' = ♠3, 'H11' = ♥J, 'D14' = ♦A, 'C15' = ♣2）。ジョーカーは 'X1' 'X2'。
// ランク番号は公式ルールブックの表（J=11, Q=12, K=13, A=14, 2=15, JK=16）と同じ。

export const SUITS = ['S', 'H', 'D', 'C'];
export const JOKER = 16;
export const SUIT_NAMES = { S: 'スペード', H: 'ハート', D: 'ダイヤ', C: 'クラブ' };
export const SUIT_MARKS = { S: '♠', H: '♥', D: '♦', C: '♣' };

export const isJoker = (card) => card[0] === 'X';
export const suitOf = (card) => (isJoker(card) ? null : card[0]);
export const rankOf = (card) => (isJoker(card) ? JOKER : Number(card.slice(1)));

export function rankLabel(rank) {
  return { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2', 16: 'ジョーカー' }[rank] ?? String(rank);
}
export const cardLabel = (card) => (isJoker(card) ? 'ジョーカー' : SUIT_MARKS[suitOf(card)] + rankLabel(rankOf(card)));

/** 今の強さ（大きいほど強い）。革命中は数字だけが反転し、ジョーカーは常に最強（第7条・第8条）。 */
export function power(rank, revolution) {
  if (rank === JOKER) return JOKER;
  return revolution ? 18 - rank : rank;
}
/** power の逆変換。 */
export const rankAt = (pow, revolution) => (pow === JOKER ? JOKER : revolution ? 18 - pow : pow);

/** 人数に応じた使用カード（第5条・第10条・第11条）。3人制はクラブ13枚を抜き、ジョーカーは1枚。 */
export function deckFor(players) {
  const suits = players === 3 ? ['S', 'H', 'D'] : SUITS;
  const deck = [];
  for (const s of suits) for (let r = 3; r <= 15; r++) deck.push(s + r);
  deck.push('X1');
  if (players !== 3) deck.push('X2');
  return deck;
}
const VALID = new Set(deckFor(4));
export const isCard = (x) => typeof x === 'string' && VALID.has(x);

/** 弱い順に並べる（右ほど強い）。 */
export function sortCards(cards, revolution = false) {
  const s = (c) => (isJoker(c) ? Number(c[1]) : SUITS.indexOf(c[0]));
  return [...cards].sort((a, b) => power(rankOf(a), revolution) - power(rankOf(b), revolution) || s(a) - s(b));
}

/** 暗号学的に安全な乱数で 0 以上 max 未満の整数を返す（剰余の偏りを捨てる）。 */
export function secureInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

/** フィッシャー–イェーツのシャッフル。 */
export function shuffle(cards, randInt = secureInt) {
  const a = [...cards];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
