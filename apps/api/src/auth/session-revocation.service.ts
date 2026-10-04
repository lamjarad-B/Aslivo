import { Inject, Injectable, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { TokenService } from './token.service';

/**
 * Cuts off a session before its access token expires.
 *
 * Access tokens are stateless and live fifteen minutes, which is normally the
 * right trade. It stops being the right trade the moment an operator is
 * suspended: whatever they did to earn that suspension, they can keep doing for
 * another quarter of an hour, including checking travellers in and marking
 * departures executed.
 *
 * Revoking the refresh token alone does not help — it only stops the *next*
 * renewal. So a suspended principal is recorded here, and the guard rejects
 * them on their next request.
 *
 * A denylist rather than an allowlist, deliberately: it holds only the handful
 * of principals actually revoked, entries expire on their own once the tokens
 * they cover could no longer be valid, and a Redis outage fails towards the
 * ordinary fifteen-minute window rather than locking every operator out.
 */
@Injectable()
export class SessionRevocationService {
  /**
   * Must cover the access token lifetime. Beyond it, no token issued before the
   * revocation can still verify, so the entry has nothing left to protect.
   */
  private static readonly TTL_SECONDS = 20 * 60;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Optional() private readonly tokens?: TokenService,
  ) {}

  /**
   * Ends every session of a principal, now.
   *
   * Both halves, because each covers what the other cannot: the denylist stops
   * the access token already in hand, and revoking the refresh tokens stops the
   * next renewal. This existed in pieces and nothing ever called it — an
   * account suspended for cause went on working.
   */
  async endAllSessions(principalId: string): Promise<void> {
    await this.revoke(principalId);
    await this.tokens?.revokeAllFor(principalId);
  }

  private key(principalId: string): string {
    return `session:revoked:${principalId}`;
  }

  /** Invalidates every access token already issued to this principal. */
  async revoke(principalId: string): Promise<void> {
    await this.redis.set(this.key(principalId), '1', 'EX', SessionRevocationService.TTL_SECONDS);
  }

  async isRevoked(principalId: string): Promise<boolean> {
    return (await this.redis.exists(this.key(principalId))) === 1;
  }

  /** Clears the mark when a principal is reinstated. */
  async clear(principalId: string): Promise<void> {
    await this.redis.del(this.key(principalId));
  }
}
