import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, clientKey, newCode, newToken, normalizeCode, readLimited } from '../server/security.js';

test('回数制限は、IPv4はアドレスごと、IPv6は先頭64ビットごとにかかる', () => {
  assert.equal(clientKey('203.0.113.5'), '203.0.113.5');
  assert.equal(clientKey('2001:db8:1:2:aaaa::1'), clientKey('2001:DB8:1:2:ffff:1:2:3'));
  assert.equal(clientKey('2001:db8::1'), '2001:db8:0:0');
  assert.notEqual(clientKey('2001:db8:1:2::1'), clientKey('2001:db8:1:3::1'));
  assert.equal(clientKey(null), 'unknown');
});

test('大きすぎる本文は、最後まで読まずに打ち切る', async () => {
  let sent = 0;
  const endless = new ReadableStream({ pull(c) { sent += 1; c.enqueue(new Uint8Array(100)); } });
  assert.equal(await readLimited(endless, 512), null);
  assert.ok(sent < 10);
  assert.equal(await readLimited(new Blob(['{"name":"あき"}']).stream(), 512), '{"name":"あき"}');
});

test('部屋番号と合鍵は推測できない形で作られ、名前からは紛らわしい文字を除く', () => {
  const codes = new Set(Array.from({ length: 2000 }, newCode));
  assert.equal(codes.size, 2000);
  for (const c of codes) assert.equal(normalizeCode(`${c.slice(0, 4).toLowerCase()}-${c.slice(4)}`), c);
  assert.equal(normalizeCode('../../etc'), null);
  assert.match(newToken(), /^[0-9a-f]{64}$/);
  assert.equal(cleanName('  あ\u202Eき\u0000  '), 'あき');
  assert.equal(cleanName('\u200B'), null);
  assert.equal(cleanName('12345678901'), null);
});
