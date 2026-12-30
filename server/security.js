// 部屋番号・合鍵・名前の扱い。

import { secureInt } from '../public/js/engine/cards.js';

// 見間違えやすい 0/O・1/I/L・U を除いた30文字 × 8桁 ＝ 約6,600億通り
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 8;
export const PROTOCOL = 'daihugou.v1';

export const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[secureInt(ALPHABET.length)]).join('');

/** 入力ゆれ（小文字・ハイフン・空白）を直す。部屋番号の形でなければ null。 */
export function normalizeCode(text) {
  const code = String(text).toUpperCase().replace(/[\s-]/g, '');
  return code.length === CODE_LENGTH && [...code].every((ch) => ALPHABET.includes(ch)) ? code : null;
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** 本人確認の合鍵（256ビット）。端末だけが持ち、サーバーはハッシュしか保存しない。 */
export const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const newId = () => hex(crypto.getRandomValues(new Uint8Array(6)));
export const isToken = (text) => /^[0-9a-f]{64}$/.test(text);
export async function hashToken(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

/** 表示名。制御文字や、文字の向きを変えて他人になりすます文字を取り除く。 */
export function cleanName(text) {
  const name = String(text).normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  const length = [...name].length;
  return length >= 1 && length <= 10 ? name : null;
}
export const nameKey = (name) => name.normalize('NFKC').toLowerCase().replace(/\s/g, '');
