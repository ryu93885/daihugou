// 公開したサイトを外から点検する。使い方: npm run check:live -- https://daihugou.example.workers.dev
// 部屋を1つ作って対戦を始め、最後に部屋ごと片付ける。
const base = new URL(process.argv[2] ?? '').origin;
const local = new URL(base).hostname === 'localhost';
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? '○' : '× 要確認'} ${name}${ok || detail === '' ? '' : `（${detail}）`}`); };
const get = (path, options) => fetch(base + path, { redirect: 'manual', ...options });
const json = (r) => r.json().catch(() => ({}));
const post = (path, body, origin = base) => get(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin && { origin }) }, body: JSON.stringify(body) });

check('HTTPSで公開されている', base.startsWith('https:') || local, base);
const top = await get('/');
check('ホーム画面が開く', top.status === 200, top.status);
const csp = top.headers.get('content-security-policy') ?? '';
check('外部プログラムの実行を禁止している', csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && !csp.includes('unsafe'), csp);
check('暗号化なしの接続を拒む設定がある', /max-age=\d{7,}/.test(top.headers.get('strict-transport-security') ?? ''));
check('ほかのサイトへの埋め込みを禁止している', csp.includes("frame-ancestors 'none'") && top.headers.get('x-frame-options') === 'DENY');
check('検索に載らない設定がある', (top.headers.get('x-robots-tag') ?? '').includes('noindex'));

const hidden = ['/server/worker.js', '/server/room.js', '/wrangler.jsonc', '/package.json', '/_headers', '/.git/config', '/.npmrc', '/.dev.vars', '/README.md'];
const shown = (await Promise.all(hidden.map(async (p) => ((await get(p)).status === 200 ? p : null)))).filter(Boolean);
check('画面以外のファイルが外から見えない', shown.length === 0, shown.join(' '));

check('対戦サーバーが動いている', (await json(await get('/api/health'))).online === true);
check('ほかのサイトからの操作を拒む', (await post('/api/rooms', { name: 'x' }, 'https://example.com')).status === 403);
check('出どころ不明の操作を拒む', (await post('/api/rooms', { name: 'x' }, null)).status === 403);

const room = await json(await post('/api/rooms', { name: '点検1' }));
const guest = await json(await post(`/api/rooms/${room.code}/join`, { name: '点検2' }));
check('部屋を作り、もう1人が入れる', !!room.token && !!guest.token, room.error ?? guest.error);

const connect = (token, origin = base) => new Promise((resolve) => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/rooms/${room.code}/ws`, { protocols: ['daihugou.v1', `t.${token}`], headers: { origin } });
  const c = { ws, texts: [], last: null };
  ws.onmessage = ({ data }) => { c.texts.push(data); const m = JSON.parse(data); if (m.t === 'state') c.last = m; };
  ws.onopen = () => resolve(c);
  ws.onerror = () => resolve(null);
});
const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 100)); return !!fn(); };

if (room.token && guest.token) {
  check('違う合鍵では席に着けない', (await connect('0'.repeat(64))) === null);
  check('ほかのサイトからの対戦接続を拒む', (await connect(room.token, 'https://example.com')) === null);
  const [a, b] = [await connect(room.token), await connect(guest.token)];
  check('正しい合鍵なら席に着ける', !!a && !!b);
  if (a && b) {
    await until(() => a.last?.room.players.length === 2);
    a.ws.send(JSON.stringify({ t: 'addCpu' }));
    await until(() => a.last?.room.players.length === 3);
    a.ws.send(JSON.stringify({ t: 'start' }));
    check('対戦が始まり、手札が配られる', await until(() => a.last?.view?.hand?.length && b.last?.view?.hand?.length));
    const [ha, hb] = [a, b].map((c) => JSON.parse(c.texts.find((t) => JSON.parse(t).view)).view.hand);
    const first = (c) => c.texts.find((t) => JSON.parse(t).view?.log.every((e) => e.t !== 'play')) ?? '';
    check('相手の手札が通信に含まれない', ha?.length === 13 && hb.every((x) => !first(a).includes(`"${x}"`)) && ha.every((x) => !first(b).includes(`"${x}"`)));
    for (const c of [a, b]) c.ws.send(JSON.stringify({ t: 'leave' }));
    await until(() => a.ws.readyState === 3 && b.ws.readyState === 3);
    await new Promise((r) => setTimeout(r, 500));
    check('全員が出ると部屋が消える', (await post(`/api/rooms/${room.code}/join`, { name: '点検3' })).status === 404);
  }
}
console.log(failed ? `\n要確認が ${failed} 件あります。` : '\nすべて問題ありません。');
process.exit(failed ? 1 : 0);
