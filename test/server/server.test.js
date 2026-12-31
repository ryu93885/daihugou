// 本物のサーバー（wrangler dev）を起動し、通信ごしに試合と攻撃を試す。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseAction } from '../../public/js/engine/cpu.js';

const PORT = 18787;
const BASE = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), 'daihugou-'));
let server;

before(async () => {
  server = spawn('node_modules/.bin/wrangler', ['dev', '--port', String(PORT), '--persist-to', dir, '--var', 'CPU_DELAY_MS:20', '--var', 'TAKEOVER_MS:300', '--var', 'MESSAGE_LIMIT:400', '--show-interactive-dev-session=false'],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* 起動待ち */ }
    await sleep(300);
  }
  throw new Error(`起動しませんでした\n${log}`);
}, { timeout: 40000 });
after(() => {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* 終了済み */ }
  rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body, headers = {}) => fetch(BASE + path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, ...headers }, body: JSON.stringify(body),
});
const created = async (name) => (await post('/api/rooms', { name })).json();
const joined = async (code, name) => (await post(`/api/rooms/${code}/join`, { name })).json();

/** 1人分の端末。 */
class Client {
  constructor(code, token, { origin = BASE, protocols = ['daihugou.v1', `t.${token}`] } = {}) {
    this.states = []; this.errors = []; this.raw = new Map(); this.waiters = [];
    this.ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/rooms/${code}/ws`, { protocols, headers: { origin } });
    this.opened = new Promise((r) => { this.ws.onopen = () => r(true); this.ws.onerror = () => r(false); });
    this.closed = new Promise((r) => { this.ws.onclose = (e) => r(e.code); });
    this.ws.onmessage = ({ data }) => {
      if (data === 'pong') return;
      const msg = JSON.parse(data);
      if (msg.t === 'error') this.errors.push(msg);
      else { this.states.push(msg); if (msg.view) this.raw.set(`${msg.view.setNo}-${msg.view.gameNo}-${msg.view.seq}`, { text: data, hand: msg.view.hand, over: msg.view.ranking }); }
      this.waiters = this.waiters.filter((w) => !w());
    };
  }
  get last() { return this.states.at(-1); }
  send(msg) { this.ws.send(JSON.stringify(msg)); }
  act(a, seq = this.last.view.seq) { this.send({ t: 'act', seq, a }); }
  until(fn, ms = 8000) {
    if (fn()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`待っていた状態になりませんでした: ${fn}\n${JSON.stringify([this.last?.room, this.errors.at(-1)])}`)), ms);
      this.waiters.push(() => { if (!fn()) return false; clearTimeout(timer); resolve(); return true; });
    });
  }
  async refused(msg) { const n = this.errors.length; this.send(msg); await this.until(() => this.errors.length > n); return this.errors.at(-1); }
}

/** 全員がこの条件を満たすまで、自分の view だけを見て打ち進める。 */
async function autoplay(clients, done) {
  const tick = (c) => () => {
    const v = c.last?.view;
    if (!v || c.sent === v.seq || done(v)) return false;
    const a = chooseAction(v);
    if (a) { c.sent = v.seq; c.act(a); }
    return false;
  };
  for (const c of clients) { const f = tick(c); c.waiters.push(f); f(); }
  await Promise.all(clients.map((c) => c.until(() => done(c.last.view), 30000)));
  for (const c of clients) c.waiters = [];
}

test('ほかのサイトからの操作・不正な入力を拒否する', async () => {
  assert.equal((await post('/api/rooms', { name: 'わるもの' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/rooms`, { method: 'POST', body: '{"name":"a"}' })).status, 403);
  assert.equal((await post('/api/rooms', { name: '' })).status, 400);
  assert.equal((await post('/api/rooms', { name: 'あ'.repeat(11) })).status, 400);
  assert.equal((await post('/api/rooms', { name: 'x'.repeat(2000) })).status, 400);
  assert.equal((await post('/api/rooms/ZZZZZZZZ/join', { name: 'だれか' })).status, 404);
  assert.equal((await post('/api/rooms/..%2f..%2f/join', { name: 'だれか' })).status, 404);
});

test('画面の配信に安全のためのヘッダーが付く', async () => {
  const r = await fetch(`${BASE}/`);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  for (const x of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'"]) assert.ok(csp.includes(x), x);
  assert.ok(!csp.includes('unsafe'));
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
});

test('3人＋CPUで1セット（4ゲーム）を通しで対戦でき、他人の手札は一度も届かない', { timeout: 90000 }, async () => {
  const host = await created('  あき\u202e ');
  assert.match(host.code, /^[2-9A-HJKMNP-TV-Z]{8}$/);
  assert.equal((await post(`/api/rooms/${host.code}/join`, { name: 'ＡＫＩ' })).status, 200);
  assert.equal((await post(`/api/rooms/${host.code}/join`, { name: 'aki' })).status, 409); // 紛らわしい同名は不可
  const third = await joined(host.code.toLowerCase(), 'はる');

  // 偽の合鍵・合鍵なし・他サイトからの接続は開かない
  for (const c of [new Client(host.code, 'f'.repeat(64)), new Client(host.code, '', { protocols: ['daihugou.v1'] }), new Client(host.code, host.token, { origin: 'https://evil.example' })]) {
    assert.equal(await c.opened, false);
  }

  const a = new Client(host.code, host.token);
  const c = new Client(host.code, third.token);
  assert.ok(await a.opened && await c.opened);
  await a.until(() => a.last?.room.players.filter((p) => p.online).length === 2);
  assert.equal(a.last.room.players[0].name, 'あき'); // 向きを変える制御文字は除かれる
  assert.ok(!JSON.stringify(a.last).includes(host.token) && !('hash' in a.last.room.players[0]));

  assert.match((await c.refused({ t: 'start' })).message, /部屋の主/);
  assert.match((await c.refused({ t: 'remove', id: a.last.room.you })).message, /できません/);
  assert.match((await c.refused({ t: 'setup', rules: ['back11'] })).message, /部屋の主/); // ルールを変えられるのは主だけ
  // 接続していない人を外して、CPUを入れる
  a.send({ t: 'remove', id: a.last.room.players.find((p) => p.name === 'ＡＫＩ').id });
  await a.until(() => a.last.room.players.length === 2);
  assert.match((await a.refused({ t: 'start' })).message, /3人以上/);
  const fourth = await joined(host.code, 'なつ');
  const d = new Client(host.code, fourth.token);
  await d.opened;
  a.send({ t: 'addCpu' });
  await a.until(() => a.last.room.players.length === 4);
  a.send({ t: 'setup', rules: ['give7', '__proto__', 'drop10', { x: 1 }, 'back11', 'skip5', 'run8', 'runRev', 'numLock', 'halfLock', 'give7'], cpu: 'まおう' });
  await c.until(() => c.last.room.rules.length === 8); // 知っているものだけが、全員に同じ内容で届く
  assert.equal(c.last.room.cpu, 'normal');
  a.send({ t: 'start' });
  const all = [a, c, d];
  await Promise.all(all.map((x) => x.until(() => x.last?.view)));
  assert.deepEqual(a.last.view.rules, a.last.room.rules);
  assert.match((await a.refused({ t: 'setup', rules: [] })).message, /今は変えられません/);
  assert.equal((await post(`/api/rooms/${host.code}/join`, { name: 'おくれ' })).status, 409); // 開始後は入れない

  for (let g = 1; g <= 4; g++) {
    await autoplay(all, (v) => v.gameNo === g && v.ranking);
    assert.match((await c.refused({ t: 'act', seq: c.last.view.seq, a: { type: 'next' } })).message, /部屋の主/);
    if (g < 4) { a.act({ type: 'next' }); await Promise.all(all.map((x) => x.until(() => x.last.view.gameNo === g + 1))); }
  }
  assert.equal(a.last.view.phase, 'setEnd');

  // 受信した生データを突き合わせ、同じ瞬間の他人の手札が混ざっていないことを確かめる
  let compared = 0;
  const traded = (x) => new Set(x.states.flatMap((s) => [...(s.view?.traded ?? []), ...(s.view?.handed ?? [])]).flatMap((t) => t.cards));
  for (const me of all) {
    for (const [key, { text }] of me.raw) {
      for (const other of all) {
        const theirs = other !== me && other.raw.get(key);
        if (!theirs) continue;
        for (const card of theirs.hand) if (!traded(me).has(card)) { assert.ok(!text.includes(`"${card}"`)); compared++; }
      }
    }
  }
  assert.ok(compared > 500, String(compared));
  a.send({ t: 'leave' });
  assert.equal(await a.closed, 4001);
  c.ws.close(); d.ws.close();
});

test('手番外・古い画面・持っていない札・規格外の通信を拒否し、再接続で席に戻れる', { timeout: 40000 }, async () => {
  const host = await created('ふゆ');
  const guest = await joined(host.code, 'ゆき');
  const a = new Client(host.code, host.token);
  const b = new Client(host.code, guest.token);
  await a.opened; await b.opened;
  a.send({ t: 'addCpu' });
  await a.until(() => a.last?.room.players.length === 3);
  a.send({ t: 'start' });
  await Promise.all([a, b].map((x) => x.until(() => x.last?.view && x.last.view.turn !== null && !x.last.room.players[x.last.view.turn].cpu)));
  await sleep(150);
  const { view } = a.last;
  const [now, wait] = view.turn === view.me ? [a, b] : [b, a];
  assert.match((await wait.refused({ t: 'act', seq: view.seq, a: { type: 'play', cards: [wait.last.view.hand[0]] } })).message, /番ではありません/);
  assert.match((await now.refused({ t: 'act', seq: view.seq, a: { type: 'play', cards: [wait.last.view.hand[0]] } })).message, /手札にない/);
  assert.equal((await now.refused({ t: 'act', seq: view.seq - 1, a: { type: 'pass' } })).stale, true);
  assert.match((await now.refused({ t: 'act', seq: view.seq, a: { type: '__proto__' } })).message, /不正/);
  assert.match((await now.refused({ t: 'nope' })).message, /不正/);

  // 同じ合鍵で入り直すと、古い接続が閉じて同じ手札に戻る
  const hand = now.last.view.hand;
  const again = new Client(host.code, now === a ? host.token : guest.token);
  assert.equal(await now.closed, 4002);
  await again.until(() => again.last?.view);
  assert.deepEqual(again.last.view.hand, hand);

  // 切断した人は、一定時間がたつと CPU に代われる
  const other = now === a ? b : a;
  const gone = again.last.room.you;
  again.ws.close();
  await other.until(() => other.last.room.players.find((p) => p.id === gone).online === false);
  assert.match((await other.refused({ t: 'takeover', id: gone })).message, /20秒/);
  await sleep(350);
  other.send({ t: 'takeover', id: gone });
  await other.until(() => other.last.room.players.find((p) => p.id === gone).auto && other.last.view.turn !== view.turn);

  other.ws.send('x'.repeat(5000));
  assert.equal(await other.closed, 1008);
});

test('通信を連打すると切断される', async () => {
  const { code, token } = await created('れんだ');
  const c = new Client(code, token);
  await c.opened;
  for (let i = 0; i < 450; i++) if (c.ws.readyState === 1) c.send({ t: 'nope' });
  assert.equal(await c.closed, 1008);
});

test('部屋番号の総当たりは途中で止められる', async () => {
  const codes = await Promise.all(Array.from({ length: 60 }, () => post('/api/rooms/ZZZZZZZZ/join', { name: 'だれか' }).then((r) => r.status)));
  assert.ok(codes.includes(429), codes.join());
});
