// 1部屋 = 1つの Durable Object。山札・全員の手札・審判はここだけにあり、
// 各端末へは viewFor が選んだ「その人に見えてよい情報」だけを送る。

import { DurableObject } from 'cloudflare:workers';
import { applyAction, createMatch, viewFor } from '../public/js/engine/match.js';
import { chooseAction } from '../public/js/engine/cpu.js';
import { cleanLevel, cleanRules } from '../public/js/engine/options.js';
import { shuffle } from '../public/js/engine/cards.js';
import { cleanName, hashToken, isToken, nameKey, newId, newToken, PROTOCOL } from './security.js';

const MAX_PLAYERS = 5;
const MIN_PLAYERS = 3;
const MAX_MESSAGE = 1024;
const MESSAGES_PER_10S = 40;
const CPU_DELAY = 1300; // CPU が考えているように見せる間（ミリ秒）
const READING_DELAY = 2600; // 8切りなどの直後は、知らせを読む時間を取る
const IDLE_LIMIT = 3 * 60 * 60 * 1000; // 3時間だれも操作しなければ部屋ごと消す
const TAKEOVER_AFTER = 20 * 1000; // 切断からこの時間がたてば CPU に代われる

const OPEN = 1;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rates = new WeakMap();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get('room')) ?? null;
    });
  }

  // ---- 入室（Worker から呼ばれる） ----

  async create(code, rawName) {
    const name = cleanName(rawName);
    if (!name) return { error: '名前は1〜10文字で入力してください。' };
    const token = newToken();
    const hash = await hashToken(token);
    if (this.room) return { error: 'もう一度お試しください。' };
    const player = { id: newId(), name, hash, cpu: false, auto: false, goneAt: Date.now() };
    this.room = { code, host: player.id, players: [player], rules: [], cpu: 'normal', match: null, cpuAt: null, expireAt: 0 };
    await this.save(true);
    return { code, token };
  }

  async join(rawName) {
    if (!this.room) return { status: 404, error: 'その部屋は見つかりません。部屋番号を確かめてください。' };
    const name = cleanName(rawName);
    if (!name) return { error: '名前は1〜10文字で入力してください。' };
    const token = newToken();
    const hash = await hashToken(token);
    const { room } = this;
    if (!room) return { status: 404, error: 'その部屋は見つかりません。' };
    if (room.match) return { status: 409, error: 'この部屋はもうゲームが始まっています。' };
    if (room.players.length >= MAX_PLAYERS) return { status: 409, error: 'この部屋は満員です（5人まで）。' };
    if (room.players.some((p) => nameKey(p.name) === nameKey(name))) return { status: 409, error: '同じ名前の人がいます。別の名前にしてください。' };
    room.players.push({ id: newId(), name, hash, cpu: false, auto: false, goneAt: Date.now() });
    await this.save(true);
    this.broadcast();
    return { code: room.code, token };
  }

  /** WebSocket 接続。合鍵は URL ではなくサブプロトコル欄で受け取る（URL は記録に残りやすいため）。 */
  async fetch(request) {
    const offered = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim());
    const token = offered.find((s) => s.startsWith('t.'))?.slice(2) ?? '';
    if (!offered.includes(PROTOCOL) || !isToken(token)) return new Response(null, { status: 401 });
    const hash = await hashToken(token);
    const player = this.room?.players.find((p) => p.hash === hash);
    if (!player) return new Response(null, { status: this.room ? 401 : 404 });

    // 同じ人の古い接続は閉じ、いつも1人1接続にする。
    for (const ws of this.ctx.getWebSockets(player.id)) this.close(ws, 4002, 'replaced');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [player.id]);
    server.serializeAttachment({ id: player.id });
    player.goneAt = null;
    player.auto = false;
    await this.save(false);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client, headers: { 'sec-websocket-protocol': PROTOCOL } });
  }

  // ---- 受信 ----

  async webSocketMessage(ws, data) {
    if (!this.withinRate(ws) || typeof data !== 'string' || data.length > MAX_MESSAGE) return this.close(ws, 1008, 'policy');
    let msg;
    try { msg = JSON.parse(data); } catch { return this.close(ws, 1007, 'bad json'); }
    const { id } = ws.deserializeAttachment() ?? {};
    const player = this.room?.players.find((p) => p.id === id && !p.cpu);
    if (!player || !msg || typeof msg !== 'object') return this.close(ws, 4001, 'removed');

    const problem = this.handle(player, msg);
    if (problem) return ws.send(JSON.stringify({ t: 'error', message: problem.message, article: problem.article ?? '', stale: !!problem.stale }));
    if (!this.room) return undefined;
    await this.save(true);
    this.broadcast();
    return undefined;
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* もう閉じている */ }
    await this.gone(ws);
  }
  async webSocketError(ws) { await this.gone(ws); }

  async gone(ws) {
    const { id } = ws.deserializeAttachment() ?? {};
    const player = this.room?.players.find((p) => p.id === id);
    if (!player || this.isOnline(id, ws)) return;
    player.goneAt = Date.now();
    await this.save(false);
    this.broadcast(ws);
  }

  /** 操作を1つ処理する。問題があれば { message } を返す。 */
  handle(player, msg) {
    const { room } = this;
    const isHost = this.actingHost() === player.id;
    const target = typeof msg.id === 'string' ? room.players.find((p) => p.id === msg.id) : null;
    switch (msg.t) {
      case 'act': {
        if (!room.match) return { message: 'まだ始まっていません。' };
        // 画面が古いままの操作（二重タップや行き違い）は受け付けず、最新の状態を送り直す。
        if (msg.seq !== room.match.seq) { this.broadcast(); return { message: '画面を最新の状態に更新しました。', stale: true }; }
        const action = pickAction(msg.a);
        if (action.type === 'next' && !isHost) return { message: '次へ進めるのは部屋の主だけです。' };
        const r = applyAction(room.match, room.players.indexOf(player), action);
        if (!r.ok) return r;
        room.match = r.state;
        return null;
      }
      case 'start':
        if (!isHost) return { message: '始められるのは部屋の主だけです。' };
        if (room.match) return { message: 'もう始まっています。' };
        if (room.players.length < MIN_PLAYERS) return { message: '3人以上で始められます。CPUを加えることもできます。' };
        room.players = shuffle(room.players); // 席決め
        room.match = createMatch(room.players.length, undefined, room.rules);
        return null;
      case 'setup': // ルールと CPU の強さ。始まったら変えられない。
        if (!isHost || room.match) return { message: '今は変えられません。始める前に、部屋の主が決めます。' };
        if (msg.rules !== undefined) room.rules = cleanRules(msg.rules);
        if (msg.cpu !== undefined) room.cpu = cleanLevel(msg.cpu);
        return null;
      case 'addCpu': {
        if (!isHost || room.match) return { message: '今は CPU を加えられません。' };
        if (room.players.length >= MAX_PLAYERS) return { message: '満員です（5人まで）。' };
        const name = ['CPU あずき', 'CPU きなこ', 'CPU よもぎ', 'CPU みたらし'].find((x) => !room.players.some((p) => p.name === x));
        room.players.push({ id: newId(), name, hash: null, cpu: true, auto: false, goneAt: null });
        return null;
      }
      case 'remove':
        if (!isHost || room.match || !target || target.id === player.id) return { message: '今はできません。' };
        room.players = room.players.filter((p) => p !== target);
        this.kick(target.id, 'removed');
        return null;
      case 'takeover':
        if (!room.match || !target || target.cpu || target.auto || this.isOnline(target.id)) return { message: 'その人はつながっています。' };
        if (Date.now() - (target.goneAt ?? Date.now()) < Number(this.env.TAKEOVER_MS ?? TAKEOVER_AFTER)) return { message: '切断から20秒たつと CPU に代われます。もう少し待ってください。' };
        target.auto = true; // 本人が戻ってきたら自動で本人に返す
        return null;
      case 'leave':
        if (room.match) Object.assign(player, { cpu: true, hash: null, auto: false }); // 途中で抜けた席は CPU が引き継ぐ
        else room.players = room.players.filter((p) => p !== player);
        this.kick(player.id, 'left');
        if (!room.players.some((p) => !p.cpu)) this.ctx.waitUntil(this.destroy());
        return null;
      default:
        return { message: '不正な操作です。' };
    }
  }

  // ---- CPU・後片付け（アラーム） ----

  async alarm() {
    const { room } = this;
    if (!room) return;
    const now = Date.now();
    if (now >= room.expireAt) { await this.destroy(); return; }
    if (room.cpuAt && now >= room.cpuAt - 50) {
      this.playCpu();
      await this.save(false);
      this.broadcast();
      return;
    }
    await this.schedule();
  }

  isBot(seat) { const p = this.room.players[seat]; return p.cpu || p.auto; }

  /** CPU の番（交換なら CPU 全員分）を1回進める。CPU にも本人の view しか渡さない。 */
  playCpu() {
    const { room } = this;
    const seats = room.match.phase === 'play' ? [room.match.turn] : room.players.map((_, i) => i);
    for (const seat of seats) {
      if (!this.isBot(seat)) continue;
      const action = chooseAction(viewFor(room.match, seat), cleanLevel(room.cpu));
      if (!action) continue;
      const r = applyAction(room.match, seat, action);
      if (r.ok) room.match = r.state;
    }
  }

  cpuPending() {
    const m = this.room.match;
    if (!m) return false;
    if (m.phase === 'play') return this.isBot(m.turn);
    if (m.phase === 'exchange') return m.exchange.pairs.flatMap((x) => [x.hi, x.lo]).some((p) => this.isBot(p) && !m.exchange.give[p]);
    return false;
  }

  async save(active) {
    const { room } = this;
    if (!room) return;
    if (active) room.expireAt = Date.now() + IDLE_LIMIT;
    const quiet = ['play', 'pass'].includes(room.match?.log.at(-1)?.t);
    room.cpuAt = this.cpuPending() ? Date.now() + Number(this.env.CPU_DELAY_MS ?? (quiet ? CPU_DELAY : READING_DELAY)) : null;
    await this.ctx.storage.put('room', room);
    await this.schedule();
  }
  async schedule() {
    const { cpuAt, expireAt } = this.room;
    await this.ctx.storage.setAlarm(Math.min(cpuAt ?? Infinity, expireAt));
  }
  async destroy() {
    this.room = null;
    for (const ws of this.ctx.getWebSockets()) this.close(ws, 4003, 'closed');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // ---- 送信 ----

  broadcast(except) {
    const { room } = this;
    if (!room) return;
    const online = new Set(this.sockets(except).map((ws) => ws.deserializeAttachment()?.id));
    const now = Date.now();
    const players = room.players.map((p) => ({
      id: p.id, name: p.name, cpu: p.cpu, auto: p.auto, online: p.cpu || online.has(p.id),
      goneFor: p.cpu || online.has(p.id) || !p.goneAt ? 0 : now - p.goneAt,
    }));
    const host = this.actingHost(except);
    for (const ws of this.sockets(except)) {
      const { id } = ws.deserializeAttachment() ?? {};
      const seat = room.players.findIndex((p) => p.id === id);
      if (seat < 0) continue;
      const msg = { t: 'state', room: { code: room.code, you: id, host, players, rules: room.rules ?? [], cpu: cleanLevel(room.cpu) }, view: room.match && viewFor(room.match, seat) };
      try { ws.send(JSON.stringify(msg)); } catch { /* 切断直後。close で処理される */ }
    }
  }

  sockets(except) { return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === OPEN); }
  isOnline(id, except) { return this.sockets(except).some((ws) => ws.deserializeAttachment()?.id === id); }

  /** 部屋の主。切断中は、つながっている先頭の人が代わりを務める。 */
  actingHost(except) {
    const { host, players } = this.room;
    const online = players.filter((p) => !p.cpu && this.isOnline(p.id, except));
    return (online.find((p) => p.id === host) ?? online[0])?.id ?? host;
  }

  kick(id, why) { for (const ws of this.ctx.getWebSockets(id)) this.close(ws, 4001, why); }
  close(ws, code, reason) { try { ws.close(code, reason); } catch { /* もう閉じている */ } }

  withinRate(ws) {
    const now = Date.now();
    let r = this.rates.get(ws);
    if (!r || now - r.from > 10000) this.rates.set(ws, (r = { from: now, count: 0 }));
    return ++r.count <= Number(this.env.MESSAGE_LIMIT ?? MESSAGES_PER_10S);
  }
}

/** 受け取った操作から、審判が使う項目だけを取り出す。 */
function pickAction(a) {
  if (!a || typeof a !== 'object') return { type: '' };
  return { type: String(a.type), cards: Array.isArray(a.cards) ? a.cards.slice(0, 13) : undefined, as: a.as };
}
