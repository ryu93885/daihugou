// 1台で遊ぶ（1人＋CPU、または端末を回して複数人）。通信は一切しない。

import { applyAction, createMatch, viewFor } from './engine/match.js';
import { chooseAction } from './engine/cpu.js';
import { ask, settings, store } from './dom.js';
import { createTable } from './table.js';

const KEY = 'local';
const SPEED = { slow: 2400, normal: 1300, fast: 500 };

export const savedLocal = () => {
  const s = store.get(KEY);
  return s?.m?.v === 1 && Array.isArray(s.players) && s.players.length === s.m.n ? s : null;
};

/** players: [{ name, cpu }] を席順に。saved を渡すと続きから。 */
export function startLocal(host, { players, rules, saved }, { onQuit, openMenu }) {
  let m = saved?.m ?? createMatch(players.length, undefined, rules);
  const seats = saved?.players ?? players;
  const names = seats.map((p) => p.name);
  const humans = seats.flatMap((p, i) => (p.cpu ? [] : [i]));
  const solo = humans.length === 1 ? humans[0] : null;
  let viewer = solo; // 今、手札を見せている人
  let timer = 0;
  let paused = false;

  const table = createTable(host, {
    act(action) {
      const p = action.type === 'next' ? 0 : viewer;
      const r = applyAction(m, p, action);
      if (!r.ok) { ask('出せません', r.message, [['わかった', true, 'main']]); return; }
      m = r.state;
      if (solo === null && !(m.phase === 'play' && m.turn === p && ['play', 'step'].includes(action.type))) viewer = null; // 続けて出せるとき以外は、すぐ手札を伏せる
      flow();
    },
    menu: () => {
      paused = true;
      clearTimeout(timer);
      openMenu(m.rules).then((choice) => {
        paused = false;
        if (choice === 'quit') quit(); else flow();
      });
    },
    reveal() { viewer = actor(); draw(); },
    cover() { viewer = null; draw(); },
  });

  /** 次に操作する人（いなければ null）。人間より CPU を先に済ませる。 */
  function actor() {
    if (m.phase === 'play') return m.turn;
    if (m.phase !== 'exchange') return null;
    const waiting = m.exchange.pairs.flatMap((x) => [x.hi, x.lo]).filter((p) => !m.exchange.give[p]);
    return waiting.find((p) => seats[p].cpu) ?? waiting[0] ?? null;
  }

  function flow() {
    if (paused) return;
    store.set(KEY, { m, players: seats });
    clearTimeout(timer);
    const p = actor();
    draw();
    if (p === null || !seats[p].cpu) return;
    const wait = m.phase === 'exchange' ? 0 : Math.max(SPEED[settings.speed] ?? SPEED.normal, settings.speed === 'fast' ? 0 : table.readingTime());
    timer = setTimeout(() => {
      const r = applyAction(m, p, chooseAction(viewFor(m, p), settings.cpu));
      if (r.ok) { m = r.state; flow(); }
    }, wait);
  }

  function draw() {
    const p = actor();
    const human = p !== null && !seats[p].cpu;
    table.show({
      view: viewFor(m, viewer), names, canNext: true, canCover: solo === null && viewer !== null,
      cover: solo === null && viewer === null && human ? { name: names[p] } : null,
    });
  }

  // 画面を離れたら手札を伏せる（アプリ切り替え画面にも残さない）
  const onHide = () => { if (document.hidden && solo === null && viewer !== null) { viewer = null; draw(); } };
  document.addEventListener('visibilitychange', onHide);

  function quit() {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onHide);
    table.destroy();
    onQuit();
  }
  flow();
}
export const forgetLocal = () => store.del(KEY);
