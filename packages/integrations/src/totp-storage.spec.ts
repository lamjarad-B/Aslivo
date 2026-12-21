import { randomBytes } from 'node:crypto';
import { it, expect } from 'vitest';
import { sealTotp, openTotp } from './totp-storage';
it('binds each encrypted TOTP secret to its account', () => {
  const key = randomBytes(32).toString('hex'),
    secret = 'EXAMPLE';
  const a = sealTotp(secret, 'first', key);
  expect(a).not.toContain(secret);
  expect(openTotp(a, 'first', key)).toBe(secret);
  expect(() => openTotp(a, 'second', key)).toThrow();
  expect(sealTotp(secret, 'first', key)).not.toBe(a);
});
