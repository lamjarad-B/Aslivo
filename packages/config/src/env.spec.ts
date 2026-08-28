import { describe, expect, it } from 'vitest';
import { loadApiEnv, parseCorsOrigins } from './env.js';

const minimalApiEnv = {
  DATABASE_URL: 'postgresql://user:pass@postgres:5432/aslivo',
  REDIS_URL: 'redis://redis:6379',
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
