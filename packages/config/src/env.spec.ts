import { describe, expect, it } from 'vitest';
import { loadApiEnv, parseCorsOrigins } from './env.js';

const minimalApiEnv = {
  DATABASE_URL: 'postgresql://user:pass@postgres:5432/aslivo',
  REDIS_URL: 'redis://redis:6379',
  VOUCHER_SIGNING_SECRET: 'x'.repeat(48),
} as unknown as NodeJS.ProcessEnv;

describe('loadApiEnv', () => {
  it('applies defaults when optional variables are absent', () => {
    const env = loadApiEnv(minimalApiEnv);

    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(3001);
    expect(env.BRAND_NAME).toBe('Aslivo');
  });

  it('coerces the port to a number', () => {
    const env = loadApiEnv({ ...minimalApiEnv, API_PORT: '8080' } as NodeJS.ProcessEnv);

    expect(env.API_PORT).toBe(8080);
  });

  it('refuses to start without a voucher signing secret', () => {
    // The signature is what a guide with no signal verifies a voucher against.
    // Booting without one would mean either unsigned vouchers or a crash at the
    // first departure — both worse than refusing here.
    const { VOUCHER_SIGNING_SECRET: _omitted, ...withoutSecret } = minimalApiEnv;

    expect(() => loadApiEnv(withoutSecret as NodeJS.ProcessEnv)).toThrow(/VOUCHER_SIGNING_SECRET/);
  });

  it('refuses a voucher signing secret that is too short', () => {
    // A short secret is one an attacker can search: anyone who works out the
    // scheme could then mint a voucher and walk onto a departure.
    expect(() =>
      loadApiEnv({ ...minimalApiEnv, VOUCHER_SIGNING_SECRET: 'too-short' } as NodeJS.ProcessEnv),
    ).toThrow(/VOUCHER_SIGNING_SECRET/);
  });

  it('never echoes a secret in the error it raises', () => {
    // Configuration errors land in logs and crash reports.
    const secret = 'super-secret-value-that-must-not-leak-anywhere';

    expect(() =>
      loadApiEnv({ ...minimalApiEnv, API_PORT: '70000', SMTP_USER: secret } as NodeJS.ProcessEnv),
    ).toThrow(expect.not.stringContaining(secret) as unknown as string);
  });

  it('rejects a missing database url', () => {
    expect(() => loadApiEnv({ REDIS_URL: 'redis://redis:6379' } as NodeJS.ProcessEnv)).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadApiEnv({ ...minimalApiEnv, API_PORT: '70000' } as NodeJS.ProcessEnv)).toThrow(
      /API_PORT/,
    );
  });

  it('never includes environment values in the error message', () => {
    const secret = 'super-secret-value';

    expect(() => loadApiEnv({ ...minimalApiEnv, NODE_ENV: secret } as NodeJS.ProcessEnv)).toThrow(
      expect.not.stringContaining(secret) as unknown as string,
    );
  });
});

describe('parseCorsOrigins', () => {
  it('splits and trims a comma-separated list', () => {
    expect(parseCorsOrigins('http://a.test, http://b.test ', 'development')).toEqual([
      'http://a.test',
      'http://b.test',
    ]);
  });

  it('allows a wildcard in development', () => {
    expect(parseCorsOrigins('*', 'development')).toEqual(['*']);
  });

  it('rejects a wildcard outside development', () => {
    expect(() => parseCorsOrigins('*', 'production')).toThrow(/must not contain/);
  });
});
