// 入口。画面のファイルは Cloudflare が直接配り、ここは /api/ だけを受け持つ。
import { newCode, normalizeCode } from './security.js';
export { Room } from './room.js';

const MAX_BODY = 512;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'strict-transport-security': 'max-age=31536000',
  },
});
const error = (status, message) => json({ error: message }, status);

/** ほかのサイトに置かれたページから操作されないよう、同じサイトからの通信だけを受け付ける。 */
const sameOrigin = (request, url) => request.headers.get('origin') === url.origin;

async function allowed(limiter, request) {
  const { success } = await limiter.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  return success;
}

async function readName(request) {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const name = JSON.parse(text)?.name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

const BUSY = 'アクセスが集中しています。1分ほど待ってからもう一度お試しください。';
const NO_ROOM = 'その部屋は見つかりません。部屋番号を確かめてください。';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (path === '/api/health' && request.method === 'GET') return json({ online: true });
    if (!sameOrigin(request, url)) return error(403, 'このページからは利用できません。');

    if (path === '/api/rooms' && request.method === 'POST') {
      if (!(await allowed(env.CREATE_LIMIT, request))) return error(429, BUSY);
      const name = await readName(request);
      if (name === null) return error(400, '名前を入力してください。');
      const code = newCode();
      const r = await env.ROOMS.getByName(code).create(code, name);
      return r.error ? error(400, r.error) : json(r);
    }

    const m = /^\/api\/rooms\/([^/]{1,20})\/(join|ws)$/.exec(path);
    const code = m && normalizeCode(m[1]);
    if (!m) return error(404, 'ページが見つかりません。');
    if (!(await allowed(env.ENTER_LIMIT, request))) return error(429, BUSY);
    if (!code) return error(404, NO_ROOM);
    const room = env.ROOMS.getByName(code);

    if (m[2] === 'join' && request.method === 'POST') {
      const name = await readName(request);
      if (name === null) return error(400, '名前を入力してください。');
      const r = await room.join(name);
      return r.error ? error(r.status ?? 400, r.error) : json(r);
    }
    if (m[2] === 'ws' && request.method === 'GET') {
      if (request.headers.get('upgrade') !== 'websocket') return error(426, 'WebSocket で接続してください。');
      return room.fetch(request);
    }
    return error(405, '使えない操作です。');
  },
};
