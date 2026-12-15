import { createHmac, randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { openToken, sealToken, validSignature } from './security';

it('binds ciphertext to its user and uses a fresh nonce on every write', () => {
  const key = randomBytes(32);
  const first = sealToken('test-token', key, 'user-a');
  expect(openToken(first, key, 'user-a')).toBe('test-token');
  expect(sealToken('test-token', key, 'user-a')).not.toBe(first);
  expect(() => openToken(first, key, 'user-b')).toThrow();
});
it('authenticates original webhook bytes, not re-serialized JSON', () => {
  const raw = Buffer.from('{\n "push":true\n}');
  const signature = 'sha256=' + createHmac('sha256', 'test').update(raw).digest('hex');
  expect(validSignature(raw, signature, 'test')).toBe(true);
  expect(validSignature(Buffer.from('{"push":true}'), signature, 'test')).toBe(false);
  expect(validSignature(raw, 'sha256=0', 'test')).toBe(false);
});
