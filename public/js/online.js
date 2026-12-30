// オンライン対戦の通信。判定はすべてサーバーが行い、端末は「操作を送る」「届いた状態を描く」だけ。

import { store } from './dom.js';

const KEY = 'online';
const PROTOCOL = 'daihugou.v1';
const FINAL = { 4001: 'removed', 4002: 'replaced', 4003: 'closed' };

export const savedOnline = () => store.get(KEY);
export const forgetOnline = () => store.del(KEY);

/** この配信先でオンライン対戦が使えるか。 */
export async function onlineAvailable() {
  try {
    const r = await fetch('api/health', { cache: 'no-store' });
    return r.ok && (await r.json()).online === true;
  } catch { return false; }
}

async function post(path, body) {
  let r;
  try {
    r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('通信できませんでした。電波の状態を確かめてください。'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.token) throw new Error(data.error ?? 'うまくいきませんでした。もう一度お試しください。');
  store.set(KEY, { code: data.code, token: data.token });
  return data;
}
export const createRoom = (name) => post('api/rooms', { name });
export const joinRoom = (code, name) => post(`api/rooms/${encodeURIComponent(code)}/join`, { name });

/** 部屋につなぐ。切れたら自動でつなぎ直す。 */
export function connect({ code, token }, { onState, onError, onStatus, onEnd }) {
  let ws = null;
  let tries = 0;
  let stopped = false;
  let retry = 0;
  let beat = 0;
  let alive = true;

  function open() {
    clearTimeout(retry);
    const url = new URL(`api/rooms/${code}/ws`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.hash = '';
    let opened = false;
    const socket = new WebSocket(url, [PROTOCOL, `t.${token}`]);
    ws = socket;
    socket.onopen = () => { opened = true; tries = 0; alive = true; onStatus('online'); };
    socket.onmessage = ({ data }) => {
      alive = true;
      if (data === 'pong') return;
      const msg = JSON.parse(data);
      if (msg.t === 'state') onState(msg);
      else if (msg.t === 'error') onError(msg);
    };
    socket.onclose = ({ code: why }) => {
      if (stopped || ws !== socket) return;
      if (FINAL[why]) { stop(); onEnd(FINAL[why]); return; }
      // 一度もつながらないまま続けて失敗するなら、部屋がもう無いとみなす
      if (!opened && ++tries >= 6) { stop(); onEnd('lost'); return; }
      onStatus('offline');
      retry = setTimeout(open, Math.min(8000, 600 * 2 ** tries));
    };
  }
  beat = setInterval(() => {
    if (ws?.readyState !== WebSocket.OPEN) return;
    if (!alive) { const old = ws; ws = null; old.close(); onStatus('offline'); open(); return; }
    alive = false;
    ws.send('ping');
  }, 15000);

  // iPhone はほかのアプリを開くと通信が止まるので、戻ってきたらすぐつなぎ直す
  const wake = () => { if (!document.hidden && !stopped && ws?.readyState > 1) { tries = 0; open(); } };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);

  function stop() {
    stopped = true;
    clearTimeout(retry);
    clearInterval(beat);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('online', wake);
    ws?.close();
  }
  open();
  return { send: (msg) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); }, stop };
}
