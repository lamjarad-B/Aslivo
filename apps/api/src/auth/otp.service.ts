import { randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { PasswordService } from './password.service';

/**
 * One-time codes for operator sign-in.
 *
 * Operators are onboarded in the field and will not manage a password. A code
 * sent to the email they already use for business is both the usable option and
 * a genuine possession factor.
 *
 * Codes live in Redis, never in PostgreSQL: they expire in minutes, and a table
 * of short-lived secrets is a liability with no upside.
 */

export interface OtpChallenge {
  /** Always returned, even for an unknown address — see requestCode. */
  expiresInSeconds: number;
}

const CODE_TTL_SECONDS = 300;
const MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly passwords: PasswordService,
  ) {}

  /**
   * Issues a code for an email address.
   *
   * The caller must not vary its response based on whether the address is known:
   * a different answer for an unregistered address turns this endpoint into a
   * directory of registered operators.
   */
  async issueCode(email: string): Promise<{ code: string; expiresInSeconds: number }> {
    // randomInt is cryptographically secure; Math.random is not, and a
    // predictable code is no factor at all.
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');

    // Stored hashed: a Redis snapshot or an accidental dump must not hand over
    // live authentication codes.
    const hash = await this.passwords.hash(code);

    await this.redis
      .multi()
      .set(this.codeKey(email), hash, 'EX', CODE_TTL_SECONDS)
      .set(this.attemptsKey(email), '0', 'EX', CODE_TTL_SECONDS)
      .exec();

    return { code, expiresInSeconds: CODE_TTL_SECONDS };
  }

  /**
   * Verifies a submitted code.
   *
   * A code is single-use and the attempt budget is bounded: without a cap, a
   * six-digit code is guessable by brute force within its lifetime.
   */
  async verifyCode(email: string, code: string): Promise<boolean> {
    const [hash, attemptsRaw] = await this.redis.mget(this.codeKey(email), this.attemptsKey(email));

    if (!hash) {
      // Equalise timing against the success path, so a missing challenge is
      // indistinguishable from a wrong code.
      await this.passwords.verifyDummy();
      return false;
    }

    const attempts = Number(attemptsRaw ?? 0);
    if (attempts >= MAX_ATTEMPTS) {
      await this.invalidate(email);
      this.logger.warn({ event: 'otp.attempts_exhausted' }, 'OTP challenge burned');
      return false;
    }

    const valid = await this.passwords.verify(hash, code);

    if (!valid) {
      await this.redis.incr(this.attemptsKey(email));
      return false;
    }

    // Single use: consumed on success, so a replayed code buys nothing.
    await this.invalidate(email);
    return true;
  }

  async invalidate(email: string): Promise<void> {
    await this.redis.del(this.codeKey(email), this.attemptsKey(email));
  }

  /**
   * Addresses are namespaced but not hashed: Redis is not a durable store
   * and the key is meaningless without the code, which is hashed.
   */
  private codeKey(email: string): string {
    return `otp:code:${email}`;
  }

  private attemptsKey(email: string): string {
    return `otp:attempts:${email}`;
  }
}

/** Constant-time comparison for short secrets of equal length. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
