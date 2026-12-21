import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PasswordService } from './password.service';
import { TotpService } from './totp.service';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';
import { SessionRevocationService } from './session-revocation.service';
import { RateLimitService, RATE_LIMITS } from './rate-limit.service';
import { JwtAuthGuard, extractBearerToken } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { EmailOtpSender, otpMessage } from './messaging/otp-sender';
import { ADMIN_ROLES_KEY, PRINCIPAL_TYPES_KEY } from './decorators/roles.decorator';
import { IS_PUBLIC_KEY } from './decorators/public.decorator';
import type { AccessTokenClaims } from '@aslivo/contracts';
import type { MessageSender, OutboundMessage } from '@aslivo/integrations';

/**
 * In-memory Redis stand-in.
 *
 * Only the handful of commands these services use, with real semantics for the
 * ones that matter — expiry-less TTL bookkeeping and atomic INCR. Enough to
 * assert single-use codes and rotation without a container.
 */
function fakeRedis() {
  const store = new Map<string, string>();

  return {
    store,
    get: vi.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    getdel: vi.fn((key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return Promise.resolve(value);
    }),
    sadd: vi.fn((key: string, member: string) => {
      const set = new Set<string>(JSON.parse(store.get(key) ?? '[]') as string[]);
      set.add(member);
      store.set(key, JSON.stringify([...set]));
      return Promise.resolve(1);
    }),
    srem: vi.fn((key: string, member: string) => {
      const set = new Set<string>(JSON.parse(store.get(key) ?? '[]') as string[]);
      const removed = set.delete(member) ? 1 : 0;
      store.set(key, JSON.stringify([...set]));
      return Promise.resolve(removed);
    }),
    smembers: vi.fn((key: string) =>
      Promise.resolve(JSON.parse(store.get(key) ?? '[]') as string[]),
    ),
    set: vi.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve('OK');
    }),
    del: vi.fn((...keys: string[]) => {
      let removed = 0;
      for (const key of keys) if (store.delete(key)) removed += 1;
      return Promise.resolve(removed);
    }),
    mget: vi.fn((...keys: string[]) => Promise.resolve(keys.map((key) => store.get(key) ?? null))),
    incr: vi.fn((key: string) => {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return Promise.resolve(next);
    }),
    expire: vi.fn(() => Promise.resolve(1)),
    ttl: vi.fn(() => Promise.resolve(60)),
    multi: vi.fn(function (this: unknown) {
      const ops: (() => void)[] = [];
      const chain = {
        set(key: string, value: string) {
          ops.push(() => store.set(key, value));
          return chain;
        },
        exec: () => {
          ops.forEach((op) => op());
          return Promise.resolve([]);
        },
      };
      return chain;
    }),
  } as never;
}

// -----------------------------------------------------------------------------

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('verifies a correct password', async () => {
    const hash = await passwords.hash('correct horse battery staple');

    await expect(passwords.verify(hash, 'correct horse battery staple')).resolves.toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await passwords.hash('correct horse battery staple');

    await expect(passwords.verify(hash, 'Correct horse battery staple')).resolves.toBe(false);
  });

  it('produces a different hash for the same password', async () => {
    // Distinct salts: identical hashes would reveal that two accounts share a
    // password.
    const [a, b] = await Promise.all([passwords.hash('same'), passwords.hash('same')]);

    expect(a).not.toBe(b);
  });

  it('treats a malformed stored hash as a failed verification', async () => {
    await expect(passwords.verify('not-a-hash', 'anything')).resolves.toBe(false);
  });

  it('uses argon2id', async () => {
    const hash = await passwords.hash('whatever');

    expect(hash.startsWith('$argon2id$')).toBe(true);
  });
});

// -----------------------------------------------------------------------------

describe('TotpService', () => {
  const totp = new TotpService();

  it('accepts a code generated from the same secret', async () => {
    const secret = totp.generateSecret();
    const { authenticator } = await import('otplib');

    expect(totp.verify(authenticator.generate(secret), secret)).toBe(true);
  });

  it('rejects a code from a different secret', async () => {
    const { authenticator } = await import('otplib');

    expect(totp.verify(authenticator.generate(totp.generateSecret()), totp.generateSecret())).toBe(
      false,
    );
  });

  it('rejects a malformed code without throwing', () => {
    expect(totp.verify('not-a-code', totp.generateSecret())).toBe(false);
  });

  it('builds an enrolment URI carrying the issuer', () => {
    const uri = totp.buildEnrolmentUri('karim@example.test', totp.generateSecret(), 'Aslivo');

    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain('Aslivo');
  });
});

// -----------------------------------------------------------------------------

describe('OtpService', () => {
  const passwords = new PasswordService();
  let redis: ReturnType<typeof fakeRedis>;
  let otp: OtpService;

  beforeEach(() => {
    redis = fakeRedis();
    otp = new OtpService(redis, passwords);
  });

  it('issues a six-digit code', async () => {
    const { code } = await otp.issueCode('atlas@example.invalid');

    expect(code).toMatch(/^\d{6}$/);
  });

  it('never stores the code in clear text', async () => {
    const { code } = await otp.issueCode('atlas@example.invalid');
    const stored = [...(redis as unknown as { store: Map<string, string> }).store.values()];

    // A Redis dump must not hand over live authentication codes.
    expect(stored).not.toContain(code);
  });

  it('accepts the issued code', async () => {
    const email = 'atlas@example.invalid';
    const { code } = await otp.issueCode(email);

    await expect(otp.verifyCode(email, code)).resolves.toBe(true);
  });

  it('consumes the code — a replay fails', async () => {
    const email = 'atlas@example.invalid';
    const { code } = await otp.issueCode(email);

    await expect(otp.verifyCode(email, code)).resolves.toBe(true);
    await expect(otp.verifyCode(email, code)).resolves.toBe(false);
  });

  it('rejects a wrong code', async () => {
    const email = 'atlas@example.invalid';
    const { code } = await otp.issueCode(email);
    const wrong = code === '000000' ? '111111' : '000000';

    await expect(otp.verifyCode(email, wrong)).resolves.toBe(false);
  });

  it('burns the challenge once the attempt budget is exhausted', async () => {
    const email = 'atlas@example.invalid';
    const { code } = await otp.issueCode(email);
    const wrong = code === '000000' ? '111111' : '000000';

    // A six-digit code is brute-forceable within its lifetime without a cap.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await otp.verifyCode(email, wrong);
    }

    // Even the correct code no longer works: the challenge is spent.
    await expect(otp.verifyCode(email, code)).resolves.toBe(false);
  });

  it('returns false for an address with no outstanding challenge', async () => {
    await expect(otp.verifyCode('nobody@example.invalid', '123456')).resolves.toBe(false);
  });
});

// -----------------------------------------------------------------------------

describe('TokenService', () => {
  const jwt = new JwtService({
    secret: 'test-secret-that-is-long-enough-to-be-valid',
    signOptions: { issuer: 'aslivo', algorithm: 'HS256' },
    verifyOptions: { issuer: 'aslivo', algorithms: ['HS256'] },
  });

  const claims: AccessTokenClaims = {
    sub: '11111111-1111-4111-8111-111111111111',
    typ: 'ADMIN',
    role: 'OPS',
    ver: 0,
  };

  let redis: ReturnType<typeof fakeRedis>;
  let tokens: TokenService;

  beforeEach(() => {
    redis = fakeRedis();
    tokens = new TokenService(jwt, redis);
  });

  it('issues a verifiable access token', async () => {
    const session = await tokens.issue(claims);

    await expect(tokens.verifyAccessToken(session.accessToken)).resolves.toMatchObject({
      sub: claims.sub,
      typ: 'ADMIN',
      role: 'OPS',
    });
  });

  it('issues an opaque refresh token, not a second JWT', async () => {
    const session = await tokens.issue(claims);

    // Nothing to read if it leaks, and nothing a client can forge.
    expect(session.refreshToken).not.toContain('.');
  });

  it('rejects a tampered token', async () => {
    const session = await tokens.issue(claims);
    const tampered = `${session.accessToken.slice(0, -3)}abc`;

    await expect(tokens.verifyAccessToken(tampered)).resolves.toBeNull();
  });

  it('rejects a token signed with another key', async () => {
    const foreign = new JwtService({
      secret: 'a-completely-different-secret-value-here',
      signOptions: { issuer: 'aslivo' },
    });

    const forged = await foreign.signAsync(claims);

    await expect(tokens.verifyAccessToken(forged)).resolves.toBeNull();
  });

  it('rotates the refresh token, invalidating the old one', async () => {
    const first = await tokens.issue(claims);

    const rotated = await tokens.rotate(first.refreshToken);
    expect(rotated).not.toBeNull();

    // A stolen refresh token is usable at most once.
    await expect(tokens.rotate(first.refreshToken)).resolves.toBeNull();
  });

  it('refuses an unknown refresh token', async () => {
    await expect(tokens.rotate('never-issued')).resolves.toBeNull();
  });

  it('revokes a session', async () => {
    const session = await tokens.issue(claims);

    await tokens.revoke(session.refreshToken);

    await expect(tokens.rotate(session.refreshToken)).resolves.toBeNull();
  });

  it('revokes every session of one principal and leaves the others alone', async () => {
    const phone = await tokens.issue(claims);
    const laptop = await tokens.issue(claims);
    const colleague = await tokens.issue({
      ...claims,
      sub: '77777777-7777-4777-8777-777777777777',
    });

    await expect(tokens.revokeAllFor(claims.sub)).resolves.toBe(2);

    await expect(tokens.rotate(phone.refreshToken)).resolves.toBeNull();
    await expect(tokens.rotate(laptop.refreshToken)).resolves.toBeNull();
    await expect(tokens.rotate(colleague.refreshToken)).resolves.not.toBeNull();
  });

  it('refuses to renew the session of an account suspended since sign-in', async () => {
    // Renewal used to trust the claims stored beside the refresh token, so a
    // suspended account renewed every fifteen minutes for as long as it liked.
    const suspended = new TokenService(jwt, redis, {
      isActive: () => Promise.resolve(false),
    } as never);
    const session = await suspended.issue(claims);

    await expect(suspended.rotate(session.refreshToken)).resolves.toBeNull();
    // And the token is spent, not left for another try.
    await expect(tokens.rotate(session.refreshToken)).resolves.toBeNull();
  });
});

// -----------------------------------------------------------------------------

describe('RateLimitService', () => {
  let redis: ReturnType<typeof fakeRedis>;
  let limiter: RateLimitService;

  beforeEach(() => {
    redis = fakeRedis();
    limiter = new RateLimitService(redis);
  });

  it('allows requests up to the budget', async () => {
    for (let i = 0; i < RATE_LIMITS.otpPerEmail.limit; i += 1) {
      await expect(
        limiter.consume('otp', 'atlas@example.invalid', RATE_LIMITS.otpPerEmail),
      ).resolves.toBeUndefined();
    }
  });

  it('refuses beyond the budget', async () => {
    for (let i = 0; i < RATE_LIMITS.otpPerEmail.limit; i += 1) {
      await limiter.consume('otp', 'atlas@example.invalid', RATE_LIMITS.otpPerEmail);
    }

    await expect(
      limiter.consume('otp', 'atlas@example.invalid', RATE_LIMITS.otpPerEmail),
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  });

  it('budgets each identifier separately', async () => {
    for (let i = 0; i < RATE_LIMITS.otpPerEmail.limit; i += 1) {
      await limiter.consume('otp', 'atlas@example.invalid', RATE_LIMITS.otpPerEmail);
    }

    // One operator exhausting their budget must not lock out everyone else.
    await expect(
      limiter.consume('otp', 'nobody@example.invalid', RATE_LIMITS.otpPerEmail),
    ).resolves.toBeUndefined();
  });

  it('budgets each bucket separately', async () => {
    // The same identifier under two buckets must not share a counter, or the
    // per-IP budget would eat the per-address one and both would be wrong.
    for (let i = 0; i < RATE_LIMITS.otpPerEmail.limit; i += 1) {
      await limiter.consume('operator-otp', 'atlas@example.invalid', RATE_LIMITS.otpPerEmail);
    }

    await expect(
      limiter.consume(
        'operator-otp-verify',
        'atlas@example.invalid',
        RATE_LIMITS.otpVerifyPerEmail,
      ),
    ).resolves.toBeUndefined();
  });

  it('caps OTP sends per IP more tightly than the address space is large', () => {
    // The per-address budget cannot bound cost: the address is chosen by the
    // caller, so rotating it resets that counter for free. Only the per-IP
    // budget puts a ceiling on how many messages one caller can make us pay
    // for, which is why it has to exist at all.
    expect(RATE_LIMITS.otpPerIp.limit).toBeLessThanOrEqual(20);
    expect(RATE_LIMITS.otpPerIp.windowSeconds).toBeGreaterThanOrEqual(3600);
  });

  it('gives every public budget a finite window and limit', () => {
    // Guards against a budget being added as a placeholder — a zero window
    // never expires the key, and an enormous limit is a limit in name only.
    for (const [name, rule] of Object.entries(RATE_LIMITS)) {
      expect(rule.limit, name).toBeGreaterThan(0);
      expect(rule.limit, name).toBeLessThanOrEqual(100);
      expect(rule.windowSeconds, name).toBeGreaterThan(0);
    }
  });
});

// -----------------------------------------------------------------------------

describe('extractBearerToken', () => {
  it('extracts a bearer token', () => {
    expect(extractBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
  });

  it('accepts any scheme casing, per RFC 7235', () => {
    expect(extractBearerToken('bearer abc')).toBe('abc');
  });

  it.each([
    ['an absent header', undefined],
    ['another scheme', 'Basic dXNlcjpwYXNz'],
    ['a scheme with no value', 'Bearer'],
  ])('returns null for %s', (_label, header) => {
    expect(extractBearerToken(header)).toBeNull();
  });
});

// -----------------------------------------------------------------------------

describe('JwtAuthGuard', () => {
  const jwt = new JwtService({
    secret: 'test-secret-that-is-long-enough-to-be-valid',
    signOptions: { issuer: 'aslivo', algorithm: 'HS256' },
    verifyOptions: { issuer: 'aslivo', algorithms: ['HS256'] },
  });

  function contextWith(headers: Record<string, string>, request = {}) {
    const req = { headers, ...request };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => undefined,
      getClass: () => undefined,
      _req: req,
    } as never;
  }

  function guardWith(isPublic: boolean, tokens: TokenService, revokedIds: string[] = []) {
    const reflector = { getAllAndOverride: vi.fn(() => isPublic) } as unknown as Reflector;
    const revocations = {
      isRevoked: (id: string) => Promise.resolve(revokedIds.includes(id)),
    } as unknown as SessionRevocationService;

    return new JwtAuthGuard(tokens, revocations, reflector);
  }

  it('lets a public route through without a token', async () => {
    const tokens = new TokenService(jwt, fakeRedis());

    await expect(guardWith(true, tokens).canActivate(contextWith({}))).resolves.toBe(true);
  });

  it('refuses a protected route with no token', async () => {
    const tokens = new TokenService(jwt, fakeRedis());

    await expect(guardWith(false, tokens).canActivate(contextWith({}))).rejects.toThrow(
      /authentication is required/i,
    );
  });

  it('refuses an invalid token', async () => {
    const tokens = new TokenService(jwt, fakeRedis());
    const context = contextWith({ authorization: 'Bearer forged.token.value' });

    await expect(guardWith(false, tokens).canActivate(context)).rejects.toThrow(
      /invalid or has expired/i,
    );
  });

  it('attaches the verified principal to the request', async () => {
    const tokens = new TokenService(jwt, fakeRedis());
    const session = await tokens.issue({
      sub: '22222222-2222-4222-8222-222222222222',
      typ: 'OPERATOR',
      ver: 0,
    });

    const context = contextWith({ authorization: `Bearer ${session.accessToken}` });
    await guardWith(false, tokens).canActivate(context);

    // Handlers read identity from here, never from the request body.
    expect(
      (context as unknown as { _req: { principal?: AccessTokenClaims } })._req.principal,
    ).toMatchObject({ typ: 'OPERATOR' });
  });

  it('refuses a revoked session whose token has not yet expired', async () => {
    // The whole reason the denylist exists. An operator suspended two minutes
    // ago still holds a signature that verifies for another thirteen, and must
    // not be able to keep checking travellers in with it.
    const operatorId = '33333333-3333-4333-8333-333333333333';
    const tokens = new TokenService(jwt, fakeRedis());
    const session = await tokens.issue({ sub: operatorId, typ: 'OPERATOR', ver: 0 });

    const context = contextWith({ authorization: `Bearer ${session.accessToken}` });

    await expect(guardWith(false, tokens, [operatorId]).canActivate(context)).rejects.toThrow(
      /invalid or has expired/i,
    );
  });

  it('says nothing about why a revoked session was refused', async () => {
    // "Your account was suspended" told to whoever holds a stolen token is a
    // fact they did not have. Revoked and expired must be indistinguishable.
    const operatorId = '44444444-4444-4444-8444-444444444444';
    const tokens = new TokenService(jwt, fakeRedis());
    const session = await tokens.issue({ sub: operatorId, typ: 'OPERATOR', ver: 0 });

    const revoked = await guardWith(false, tokens, [operatorId])
      .canActivate(contextWith({ authorization: `Bearer ${session.accessToken}` }))
      .catch((error: Error) => error.message);

    const forged = await guardWith(false, tokens)
      .canActivate(contextWith({ authorization: 'Bearer forged.token.value' }))
      .catch((error: Error) => error.message);

    expect(revoked).toBe(forged);
  });

  it('lets an unrevoked principal through', async () => {
    const tokens = new TokenService(jwt, fakeRedis());
    const session = await tokens.issue({
      sub: '55555555-5555-4555-8555-555555555555',
      typ: 'OPERATOR',
      ver: 0,
    });

    const context = contextWith({ authorization: `Bearer ${session.accessToken}` });

    // Someone else being revoked must not affect this session.
    await expect(
      guardWith(false, tokens, ['66666666-6666-4666-8666-666666666666']).canActivate(context),
    ).resolves.toBe(true);
  });
});

// -----------------------------------------------------------------------------

describe('RolesGuard', () => {
  function guardFor(metadata: Record<string, unknown>) {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) => metadata[key]),
    } as unknown as Reflector;
    return new RolesGuard(reflector);
  }

  function contextFor(principal?: Partial<AccessTokenClaims>) {
    return {
      switchToHttp: () => ({ getRequest: () => ({ principal }) }),
      getHandler: () => undefined,
      getClass: () => undefined,
    } as never;
  }

  const operator: AccessTokenClaims = {
    sub: '33333333-3333-4333-8333-333333333333',
    typ: 'OPERATOR',
    ver: 0,
  };

  const admin: AccessTokenClaims = {
    sub: '44444444-4444-4444-8444-444444444444',
    typ: 'ADMIN',
    role: 'OPS',
    ver: 0,
  };

  it('allows a route with no declared constraint', () => {
    expect(guardFor({}).canActivate(contextFor(operator))).toBe(true);
  });

  it('allows a permitted principal type', () => {
    const guard = guardFor({ [PRINCIPAL_TYPES_KEY]: ['OPERATOR'] });

    expect(guard.canActivate(contextFor(operator))).toBe(true);
  });

  it('refuses an operator token on a back-office route', () => {
    const guard = guardFor({ [PRINCIPAL_TYPES_KEY]: ['ADMIN'] });

    expect(() => guard.canActivate(contextFor(operator))).toThrow(/do not have access/i);
  });

  it('allows a matching admin role', () => {
    const guard = guardFor({ [ADMIN_ROLES_KEY]: ['OPS', 'ADMIN'] });

    expect(guard.canActivate(contextFor(admin))).toBe(true);
  });

  it('refuses a non-matching admin role', () => {
    const guard = guardFor({ [ADMIN_ROLES_KEY]: ['ADMIN'] });

    expect(() => guard.canActivate(contextFor(admin))).toThrow(/do not have access/i);
  });

  it('refuses a role-restricted route to a non-admin principal', () => {
    // An operator token must never satisfy a role constraint, whatever it claims.
    const guard = guardFor({ [ADMIN_ROLES_KEY]: ['OPS'] });

    expect(() => guard.canActivate(contextFor(operator))).toThrow(/do not have access/i);
  });

  it('refuses when no principal is present', () => {
    const guard = guardFor({ [PRINCIPAL_TYPES_KEY]: ['ADMIN'] });

    expect(() => guard.canActivate(contextFor(undefined))).toThrow(/authentication is required/i);
  });
});

// -----------------------------------------------------------------------------

describe('EmailOtpSender', () => {
  function capturingTransport() {
    const sent: OutboundMessage[] = [];
    const transport: MessageSender = {
      channel: 'EMAIL',
      send: (message) => {
        sent.push(message);
        return Promise.resolve({ messageId: `msg-${sent.length}` });
      },
    };

    return { sent, transport };
  }

  it('sends the code to the address it was asked to, and nowhere else', async () => {
    const { sent, transport } = capturingTransport();

    await new EmailOtpSender(transport).send('atlas@example.invalid', '482913');

    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('atlas@example.invalid');
  });

  it('puts the code in the plain-text body, not in the subject', async () => {
    const { sent, transport } = capturingTransport();

    await new EmailOtpSender(transport).send('atlas@example.invalid', '482913');

    // The text body is what a bare client shows; the subject is what a
    // notification preview on a shared desk phone shows to whoever walks past.
    expect(sent[0]?.text).toContain('482913');
    expect(sent[0]?.html).toContain('482913');
    expect(sent[0]?.subject).not.toContain('482913');
  });

  it('carries no link', () => {
    // A link in a sign-in email is what a phishing email looks like, and the
    // operator already has the sign-in screen open.
    const { text, html } = otpMessage('482913');

    expect(text).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<a\b/i);
  });

  it('lets a transport failure surface rather than reporting a send', async () => {
    const failing: MessageSender = {
      channel: 'EMAIL',
      send: () => Promise.reject(new Error('SMTP unreachable')),
    };

    // The controller has already told the caller a code is on its way; a
    // swallowed failure here would leave an operator waiting for a message
    // that was never handed to any transport.
    await expect(new EmailOtpSender(failing).send('atlas@example.invalid', '1')).rejects.toThrow(
      /SMTP unreachable/,
    );
  });
});

// -----------------------------------------------------------------------------

describe('public route metadata', () => {
  it('uses a namespaced key, so it cannot collide with other metadata', () => {
    expect(IS_PUBLIC_KEY).toBe('auth:isPublic');
  });
});
