import { describe, expect, it } from 'vitest';
import { loadApiEnv, parseCorsOrigins } from './env.js';

const minimalApiEnv = {
  DATABASE_URL: 'postgresql://user:pass@postgres:5432/aslivo',
  REDIS_URL: 'redis://redis:6379',
  VOUCHER_SIGNING_SECRET: 'x'.repeat(48),
  PAYMENT_WEBHOOK_SECRET: 'y'.repeat(48),
  // Object storage has no safe default: an API that silently pointed at the
  // wrong bucket would serve one deployment's photographs from another's.
  S3_ACCESS_KEY: 'local-access-key',
  S3_SECRET_KEY: 'local-secret-key',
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

  it('trusts no proxy unless told which ones', () => {
    // The trusted proxies decide which X-Forwarded-For entry is read as the
    // client address, and therefore what the per-IP rate limits count.
    // Trusting by default would believe a header the caller writes, and every
    // address budget would reset on demand.
    //
    // Nothing is the failure that shows: behind an unconfigured proxy every
    // client shares one bucket and someone notices within the hour. The
    // opposite mistake is silent until the message bill arrives.
    expect(loadApiEnv(minimalApiEnv).API_TRUSTED_PROXIES).toEqual([]);
  });

  it('accepts proxies as addresses, ranges and presets', () => {
    const env = loadApiEnv({
      ...minimalApiEnv,
      API_TRUSTED_PROXIES: ' 10.0.0.5, 172.16.0.0/12 ,uniquelocal,::1,fd00::/8',
    } as NodeJS.ProcessEnv);

    expect(env.API_TRUSTED_PROXIES).toEqual([
      '10.0.0.5',
      '172.16.0.0/12',
      'uniquelocal',
      '::1',
      'fd00::/8',
    ]);
  });

  it.each(['1', 'nginx', '10.0.0.0/33', '10.0.0.1/8/2', 'true'])(
    'refuses %s as a trusted proxy',
    (value) => {
      expect(() =>
        loadApiEnv({ ...minimalApiEnv, API_TRUSTED_PROXIES: value } as NodeJS.ProcessEnv),
      ).toThrow(/API_TRUSTED_PROXIES/);
    },
  );

  it('refuses the retired hop count instead of ignoring it', () => {
    // Fastify 5.12 ignores a hop count. Left in place it would boot, read every
    // client as the proxy, and put the whole world in one rate-limit bucket.
    expect(() =>
      loadApiEnv({ ...minimalApiEnv, API_TRUSTED_PROXY_HOPS: '1' } as NodeJS.ProcessEnv),
    ).toThrow(/API_TRUSTED_PROXIES/);
    expect(() =>
      loadApiEnv({ ...minimalApiEnv, API_TRUSTED_PROXY_HOPS: '0' } as NodeJS.ProcessEnv),
    ).not.toThrow();
  });

  it('bounds the request body by default', () => {
    // Every write endpoint takes a small JSON document. The ceiling is stated
    // as configuration so it is reviewable, rather than inherited silently.
    expect(loadApiEnv(minimalApiEnv).API_BODY_LIMIT_BYTES).toBe(512 * 1024);
  });

  it('refuses an unbounded request body', () => {
    expect(() =>
      loadApiEnv({ ...minimalApiEnv, API_BODY_LIMIT_BYTES: '0' } as NodeJS.ProcessEnv),
    ).toThrow(/API_BODY_LIMIT_BYTES/);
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

  it('refuses to start without a payment webhook secret', () => {
    // The webhook endpoint is unauthenticated, publicly reachable, and it
    // confirms orders. The signature is the only thing between a provider's
    // callback and anyone who guesses the URL, so an absent secret has to stop
    // the process rather than disable a check.
    const { PAYMENT_WEBHOOK_SECRET: _omitted, ...withoutSecret } = minimalApiEnv;

    expect(() => loadApiEnv(withoutSecret as NodeJS.ProcessEnv)).toThrow(/PAYMENT_WEBHOOK_SECRET/);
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

describe('an empty variable is an unset one', () => {
  /**
   * Compose writes `${ALERT_WEBHOOK_URL:-}` as an empty string, and this
   * exact combination refused to boot the API on a deployment that had
   * deliberately not configured an alert webhook.
   */
  it('does not reject an optional URL that the orchestrator left blank', () => {
    const env = loadApiEnv({
      ...minimalApiEnv,
      ALERT_WEBHOOK_URL: '',
    } as unknown as NodeJS.ProcessEnv);

    expect(env.ALERT_WEBHOOK_URL).toBeUndefined();
  });

  it('falls back to the default rather than accepting a blank', () => {
    const env = loadApiEnv({
      ...minimalApiEnv,
      API_CORS_ORIGINS: '',
    } as unknown as NodeJS.ProcessEnv);

    expect(env.API_CORS_ORIGINS).toBe('http://localhost:3000');
  });

  it('still refuses a required secret that is blank', () => {
    expect(() =>
      loadApiEnv({
        ...minimalApiEnv,
        VOUCHER_SIGNING_SECRET: '',
      } as unknown as NodeJS.ProcessEnv),
    ).toThrow(/VOUCHER_SIGNING_SECRET/);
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
