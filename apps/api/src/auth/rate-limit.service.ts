import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { ApiException } from '../common/api-exception';

/**
 * Rate limiting for authentication endpoints.
 *
 * Kept in Redis rather than in process memory: the API runs several replicas in
 * production, and a per-process counter would multiply every budget by the
 * replica count — which is the same as having no limit.
 */

export interface RateLimitRule {
  /** Requests allowed within the window. */
  limit: number;
  windowSeconds: number;
}

/**
 * Budgets. The OTP limit is the tightest deliberately: each request sends a
 * message that costs money and, more importantly, reaches a real phone. An
 * unthrottled endpoint is a way to harass an operator at our expense.
 */
export const RATE_LIMITS = {
  otpPerPhone: { limit: 5, windowSeconds: 3600 },
  otpPerIp: { limit: 20, windowSeconds: 3600 },
  adminLogin: { limit: 10, windowSeconds: 900 },
  conciergePin: { limit: 10, windowSeconds: 900 },
} as const satisfies Record<string, RateLimitRule>;

@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /**
   * Consumes one unit from a budget, throwing when it is exhausted.
   *
   * INCR then conditional EXPIRE: the counter is created and expired in one
   * round trip, and the window starts at the first request rather than sliding
   * forward with each one — a sliding reset would let a steady attacker never
   * hit the limit.
   */
  async consume(bucket: string, identifier: string, rule: RateLimitRule): Promise<void> {
    const key = `ratelimit:${bucket}:${identifier}`;

    const count = await this.redis.incr(key);

    if (count === 1) {
      await this.redis.expire(key, rule.windowSeconds);
    }

    if (count > rule.limit) {
      const retryAfter = await this.redis.ttl(key);
      throw new ApiException(
        'RATE_LIMITED',
        `Too many attempts. Try again in ${Math.max(retryAfter, 1)} seconds.`,
      );
    }
  }

  /** Clears a budget after a successful authentication. */
  async reset(bucket: string, identifier: string): Promise<void> {
    await this.redis.del(`ratelimit:${bucket}:${identifier}`);
  }
}
