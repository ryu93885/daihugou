// 画面づくりの部品。文字は必ずテキストとして入れ、HTML としては解釈させない（innerHTML は使わない）。

import { SUIT_NAMES, cardLabel, isJoker, rankLabel, rankOf, suitOf } from './engine/cards.js';

const SVG = 'http://www.w3.org/2000/svg';

// ♠♥♦♣ が iPhone で絵文字に置き換わらないように、「文字として表示」の印を付ける。
const plainSuits = (c) => (typeof c === 'string' ? c.replace(/[♠♥♦♣](?!\uFE0E)/g, '$&\uFE0E') : c);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false).map(plainSuits));
  return el;
}

export function svg(viewBox, paths, cls = '') {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('class', cls);
  el.setAttribute('aria-hidden', 'true');
  for (const d of [paths].flat()) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    el.append(p);
  }
  return el;
}

const SUIT_PATHS = {
  S: 'M12 2C16 6.500 21 9.600 21 14c0 2.800-2 4.600-4.400 4.600-1.500 0-2.700-.6-3.500-1.700.2 2 1 3.600 2.400 5.100h-7c1.400-1.500 2.200-3.100 2.400-5.100-.8 1.100-2 1.700-3.500 1.700C5 18.600 3 16.800 3 14 3 9.600 8 6.500 12 2Z',
  H: 'M12 21.500C5 15.500 2 12 2 8c0-3 2.200-5 4.900-5C9 3 10.900 4.200 12 6.300 13.100 4.200 15 3 17.100 3 19.800 3 22 5 22 8c0 4-3 7.500-10 13.500Z',
  D: 'M12 1.500 20.500 12 12 22.500 3.500 12Z',
  C: 'M12 2a4.700 4.700 0 0 1 3.700 7.600A4.700 4.700 0 1 1 13.100 16.500c.2 2.100 1 4 2.400 5.500h-7c1.400-1.500 2.200-3.400 2.400-5.500A4.700 4.700 0 1 1 8.300 9.600 4.700 4.700 0 0 1 12 2Z',
};
export const suitIcon = (suit) => svg('0 0 24 24', SUIT_PATHS[suit], `suit suit-${suit}`);
export const suitChip = (suits) => h('span', { class: 'suits', role: 'img', 'aria-label': suits.map((s) => SUIT_NAMES[s]).join('と') }, suits.map(suitIcon));

const HAT = ['M4 17c0-6 1-9-2.500-12C6 4 9 6 10 9c.4-3 1.200-5.500 2-7.500.8 2 1.600 4.500 2 7.500 1-3 4-5 8.500-4C19 8 20 11 20 17Z', 'M4 18.500h16V22H4Z'];
export const crownIcon = () => svg('0 0 24 24', 'M2 6l5 5 5-8 5 8 5-5-2 13H4Z', 'crown');

/** カード1枚。as を渡すと、ジョーカーが何の代わりをしているかを小さく添える。 */
export function cardFace(card, { as, tag = 'span', ...props } = {}) {
  const joker = isJoker(card);
  const label = cardLabel(card) + (joker && as && as !== 16 ? `（${rankLabel(as)}の代わり）` : '');
  const cls = `card ${joker ? 'joker' : `s-${suitOf(card)}`} ${props.class ?? ''}`;
  const body = joker
    ? [svg('0 0 24 24', HAT, 'hat'), h('span', { class: 'jk' }, 'JOKER'), as && as !== 16 ? h('span', { class: 'as' }, `${rankLabel(as)}役`) : null]
    : [h('span', { class: 'rank' }, rankLabel(rankOf(card))), suitIcon(suitOf(card))];
  return h(tag, { ...(tag === 'span' ? { role: 'img' } : { type: 'button' }), ...props, class: cls, 'aria-label': label }, body);
}
/** 出し札（play）をまとめて表示する。 */
export function playCards(play) {
  const roles = play.type === 'run' ? play.slots.map((s) => s.rank) : play.cards.map(() => play.rank);
  return h('span', { class: `cards n${play.count}` }, play.cards.map((c, i) => cardFace(c, { as: play.type === 'single' ? undefined : roles[i] })));
}

function openDialog(cls, build) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: cls });
    let result;
    const close = (value) => { result = value; dialog.close(); };
    dialog.append(...[build(close)].flat());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
/** 選択肢つきの確認。choices は [表示, 値, 種類] の配列。背景を押すなどで閉じると undefined。 */
export const ask = (title, body, choices) => openDialog('ask', (close) => [
  h('h2', {}, title), ...[body].flat().filter(Boolean).map((b) => (typeof b === 'string' ? h('p', {}, b) : b)),
  h('div', { class: 'choices' }, choices.map(([label, value, kind = 'plain']) => h('button', { type: 'button', class: `btn ${kind}`, onclick: () => close(value) }, label))),
]);
export const sheet = (build) => openDialog('sheet', build);

/** 端末内の保存。使えない環境（プライベートブラウズなど）でも遊べるように、失敗は無視する。 */
export const store = {
  get(key, fallback = null) { try { return JSON.parse(localStorage.getItem(`daihugou.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`daihugou.${key}`, JSON.stringify(value)); } catch { /* 保存できなくても続ける */ } },
  del(key) { try { localStorage.removeItem(`daihugou.${key}`); } catch { /* 同上 */ } },
};
export const settings = { guide: true, fourColor: false, speed: 'normal', cpu: 'normal', ...store.get('settings', {}) };
export function setSetting(key, value) {
  settings[key] = value;
  store.set('settings', settings);
  document.body.classList.toggle('four', settings.fourColor);
}
document.body.classList.toggle('four', settings.fourColor);
