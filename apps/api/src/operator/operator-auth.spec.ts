import { describe, expect, it, vi, beforeEach } from 'vitest';
import { OperatorAuthController } from './operator-auth.controller';
import { RateLimitService, RATE_LIMITS } from '../auth/rate-limit.service';
import type { OtpService } from '../auth/otp.service';
import type { TokenService } from '../auth/token.service';
import type { OtpSender } from '../auth/messaging/otp-sender';
import type { Db } from '../database/database.module';

/**
 * Regression test for an unbounded outbound-message cost.
 *
 * The OTP endpoint was budgeted per phone number, and the phone number comes
 * from the request body. A caller who changes it every time never approaches
 * that budget, and every attempt sends a message we pay for to a number we
 * never chose. Rotating the identifier is the obvious move precisely because
 * the per-identifier budget is the obvious defence, so the address has to be
 * budgeted as well.
 *
 * The controller is built by hand rather than through the Nest container: what
 * is under test is which buckets it consumes, and a real module would drag in
 * Redis and PostgreSQL to prove nothing extra.
 */

/** Counting Redis stand-in — INCR with real semantics is all that is needed. */
function countingRedis() {
  const store = new Map<string, number>();

  return {
    store,
    incr: vi.fn((key: string) => {
      const next = (store.get(key) ?? 0) + 1;
      store.set(key, next);
      return Promise.resolve(next);
    }),
    expire: vi.fn(() => Promise.resolve(1)),
    ttl: vi.fn(() => Promise.resolve(900)),
    del: vi.fn((key: string) => Promise.resolve(store.delete(key) ? 1 : 0)),
  };
}

/** Every lookup finds an active operator, so nothing short-circuits the send. */
function activeOperatorDb(): Db {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve([{ id: 'op-1', status: 'ACTIVE' }]),
    update: () => chain,
    set: () => chain,
  };

  return chain as unknown as Db;
}

describe('operator OTP request budgets', () => {
  let sent: string[];
  let controller: OperatorAuthController;

  beforeEach(() => {
    sent = [];

    const redis = countingRedis();
    const limiter = new RateLimitService(redis as never);

    const otp = {
      issueCode: vi.fn(() => Promise.resolve({ code: '123456', expiresInSeconds: 300 })),
    } as unknown as OtpService;

    const sender: OtpSender = {
      send: vi.fn((phone: string) => {
        sent.push(phone);
        return Promise.resolve();
      }),
    };

    controller = new OperatorAuthController(
      activeOperatorDb(),
      otp,
      {} as TokenService,
      limiter,
      sender,
    );
  });

  it('stops a caller who rotates the phone number', async () => {
    const attempts = RATE_LIMITS.otpPerIp.limit + 5;
    let refused = 0;

    for (let i = 0; i < attempts; i += 1) {
      // A different number every time, so no per-number counter ever climbs
      // above one. Only the address budget can see this at all.
      const phone = `+2126${String(10_000_000 + i)}`;

      try {
        await controller.requestCode({ phone } as never, '203.0.113.7');
      } catch {
        refused += 1;
      }
    }

    expect(refused).toBe(5);
    // The count that matters is messages actually sent: this is a cost, not
    // just a request count.
    expect(sent).toHaveLength(RATE_LIMITS.otpPerIp.limit);
  });

  it('does not let one address exhaust another address', async () => {
    for (let i = 0; i < RATE_LIMITS.otpPerIp.limit; i += 1) {
      await controller.requestCode(
        { phone: `+2126${String(10_000_000 + i)}` } as never,
        '198.51.100.1',
      );
    }

    await expect(
      controller.requestCode({ phone: '+212600000000' } as never, '203.0.113.9'),
    ).resolves.toEqual({ expiresInSeconds: 300 });
  });

  it('still protects a targeted number from a distributed caller', async () => {
    // The per-number budget is the one that stops a single operator being
    // spammed from many addresses. Both budgets exist because neither covers
    // the other's case.
    const victim = '+212600000000';

    for (let i = 0; i < RATE_LIMITS.otpPerPhone.limit; i += 1) {
      await controller.requestCode({ phone: victim } as never, `203.0.113.${i + 10}`);
    }

    await expect(
      controller.requestCode({ phone: victim } as never, '203.0.113.99'),
    ).rejects.toThrow(/too many attempts/i);
  });
});
