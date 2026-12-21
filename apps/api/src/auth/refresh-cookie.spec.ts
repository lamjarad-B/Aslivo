import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthController } from './auth.controller';
import { RATE_LIMITS, RateLimitService } from './rate-limit.service';
import {
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  clearRefreshCookie,
  setRefreshCookie,
} from './refresh-cookie';
import { REFRESH_TOKEN_TTL_SECONDS, type IssuedSession, type TokenService } from './token.service';

/**
 * The refresh token must never be readable by a script.
 *
 * It is valid for thirty days and mints access tokens for accounts that move
 * money. It used to be returned in the sign-in response body and kept in
 * `localStorage`, which means any injected script on any of the three
 * front-ends could take it and keep a session for a month. An httpOnly cookie
 * is the only storage a script genuinely cannot read, so these tests assert
 * both halves: that the cookie carries the right attributes, and that the token
 * does not also travel somewhere weaker.
 */

function fakeReply() {
  return {
    setCookie: vi.fn(),
    clearCookie: vi.fn(),
  } as unknown as FastifyReply & {
    setCookie: ReturnType<typeof vi.fn>;
    clearCookie: ReturnType<typeof vi.fn>;
  };
}

function requestWithCookie(token?: string): FastifyRequest {
  return { cookies: token ? { [REFRESH_COOKIE]: token } : {} } as unknown as FastifyRequest;
}

function countingRedis() {
  const store = new Map<string, number>();

  return {
    incr: vi.fn((key: string) => {
      const next = (store.get(key) ?? 0) + 1;
      store.set(key, next);
      return Promise.resolve(next);
    }),
    eval: vi.fn((_script: string, _keys: number, key: string) => {
      const next = Math.max(0, (store.get(key) ?? 0) - 1);
      store.set(key, next);
      return Promise.resolve(next);
    }),
    expire: vi.fn(() => Promise.resolve(1)),
    ttl: vi.fn(() => Promise.resolve(900)),
  };
}

describe('refresh cookie attributes', () => {
  it('is httpOnly, same-site and scoped to the auth routes', () => {
    const reply = fakeReply();

    setRefreshCookie(reply, 'token-value', 'production');

    expect(reply.setCookie).toHaveBeenCalledWith(REFRESH_COOKIE, 'token-value', {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: REFRESH_TOKEN_TTL_SECONDS,
    });
  });

  it('is not marked Secure outside production', () => {
    // The local stack runs over plain http; a Secure cookie would simply never
    // be stored, leaving developers debugging an empty cookie jar.
    const reply = fakeReply();

    setRefreshCookie(reply, 'token-value', 'development');

    expect(reply.setCookie.mock.calls[0]?.[2]).toMatchObject({ secure: false, httpOnly: true });
  });

  it('clears with the attributes it was set with', () => {
    // A mismatched path leaves the original cookie in place, and the sign-out
    // silently does nothing at all.
    const reply = fakeReply();

    clearRefreshCookie(reply, 'production');

    expect(reply.clearCookie.mock.calls[0]?.[1]).toMatchObject({
      httpOnly: true,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
    });
  });

  it('never lives longer than the token it carries', () => {
    const reply = fakeReply();

    setRefreshCookie(reply, 'token-value', 'production');

    // A cookie outliving the Redis entry means a browser that keeps presenting
    // a token the server has already forgotten.
    expect(reply.setCookie.mock.calls[0]?.[2]?.maxAge).toBe(REFRESH_TOKEN_TTL_SECONDS);
  });
});

describe('session renewal', () => {
  let controller: AuthController;
  let rotate: ReturnType<typeof vi.fn>;
  let revoke: ReturnType<typeof vi.fn>;

  const rotated: IssuedSession = {
    accessToken: 'new.access.token',
    refreshToken: 'new-refresh-token',
    expiresInSeconds: 900,
  };

  beforeEach(() => {
    rotate = vi.fn(() => Promise.resolve(rotated));
    revoke = vi.fn(() => Promise.resolve());

    controller = new AuthController(
      { rotate, revoke } as unknown as TokenService,
      new RateLimitService(countingRedis() as never),
    );
  });

  it('returns a new access token without ever echoing the refresh token', async () => {
    const reply = fakeReply();

    const result = await controller.refresh(requestWithCookie('old-token'), reply, '203.0.113.4');

    expect(result).toEqual({ accessToken: 'new.access.token', expiresInSeconds: 900 });
    // The assertion that matters: the rotated refresh token went into the
    // cookie and nowhere a script could reach it.
    expect(Object.keys(result)).not.toContain('refreshToken');
    expect(JSON.stringify(result)).not.toContain(rotated.refreshToken);
  });

  it('replaces the cookie on every rotation', async () => {
    // Rotation destroys the presented token. Leaving the old cookie in place
    // would mean the next renewal presents something that no longer exists,
    // signing the operator out mid-departure.
    const reply = fakeReply();

    await controller.refresh(requestWithCookie('old-token'), reply, '203.0.113.4');

    expect(rotate).toHaveBeenCalledWith('old-token');
    expect(reply.setCookie).toHaveBeenCalledWith(
      REFRESH_COOKIE,
      'new-refresh-token',
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('refuses when no cookie is presented', async () => {
    await expect(
      controller.refresh(requestWithCookie(), fakeReply(), '203.0.113.4'),
    ).rejects.toThrow(/session/i);

    expect(rotate).not.toHaveBeenCalled();
  });

  it('clears a cookie the server no longer recognises', async () => {
    // Expired, already rotated, or forged — all the same answer. Leaving it
    // behind means the client retries with it on every request from now on.
    rotate.mockResolvedValueOnce(null);
    const reply = fakeReply();

    await expect(
      controller.refresh(requestWithCookie('stale-token'), reply, '203.0.113.4'),
    ).rejects.toThrow(/session/i);

    expect(reply.clearCookie).toHaveBeenCalled();
  });

  it('never counts live sessions against the address they share', async () => {
    // One establishment is one address: its desk, its back office and its
    // phones reload far more than sixty times in a quarter of an hour.
    for (let i = 0; i < RATE_LIMITS.refreshPerIp.limit * 2; i += 1) {
      await controller.refresh(requestWithCookie('live-token'), fakeReply(), '203.0.113.4');
    }

    expect(rotate).toHaveBeenCalledTimes(RATE_LIMITS.refreshPerIp.limit * 2);
  });

  it('stops an address presenting tokens that open nothing', async () => {
    rotate.mockResolvedValue(null);
    const attempt = () =>
      controller.refresh(requestWithCookie('forged'), fakeReply(), '203.0.113.4');

    for (let i = 0; i < RATE_LIMITS.refreshPerIp.limit; i += 1) {
      await expect(attempt()).rejects.toThrow(/session/i);
    }

    await expect(attempt()).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    // Refused before the lookup, which is what the budget protects.
    expect(rotate).toHaveBeenCalledTimes(RATE_LIMITS.refreshPerIp.limit);
  });
});

describe('sign-out', () => {
  it('revokes server-side, not only in the browser', async () => {
    // Clearing the cookie alone leaves the token valid for thirty days for
    // anyone who captured it.
    const revoke = vi.fn(() => Promise.resolve());
    const controller = new AuthController(
      { revoke } as unknown as TokenService,
      new RateLimitService(countingRedis() as never),
    );
    const reply = fakeReply();

    await controller.logout(requestWithCookie('live-token'), reply, '203.0.113.9');

    expect(revoke).toHaveBeenCalledWith('live-token');
    expect(reply.clearCookie).toHaveBeenCalled();
  });

  it('answers the same way with no cookie at all', async () => {
    // Whether the browser held a live session is not something a caller needs
    // told, and signing out has to succeed regardless.
    const revoke = vi.fn(() => Promise.resolve());
    const controller = new AuthController(
      { revoke } as unknown as TokenService,
      new RateLimitService(countingRedis() as never),
    );
    const reply = fakeReply();

    await expect(
      controller.logout(requestWithCookie(), reply, '203.0.113.9'),
    ).resolves.toBeUndefined();

    expect(revoke).not.toHaveBeenCalled();
    expect(reply.clearCookie).toHaveBeenCalled();
  });
});
