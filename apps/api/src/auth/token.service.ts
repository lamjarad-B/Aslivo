import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { accessTokenClaimsSchema, type AccessTokenClaims } from '@aslivo/contracts';

/**
 * Access and refresh tokens.
 *
 * Access tokens are short-lived and stateless; refresh tokens are long-lived
 * and tracked in Redis so a session can actually be revoked. A stateless
 * refresh token cannot be withdrawn before it expires, which for a thirty-day
 * lifetime is not acceptable on an account that can move money.
 */

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwt: JwtService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async issue(claims: AccessTokenClaims): Promise<IssuedSession> {
    const accessToken = await this.jwt.signAsync(claims, {
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });

    // Opaque and random rather than a JWT: a refresh token carries no claims
    // anyone needs to read, and an opaque value cannot be replayed for its
    // contents if it leaks.
    const refreshToken = randomUUID();

    await this.redis.set(
      this.refreshKey(refreshToken),
      JSON.stringify(claims),
      'EX',
      REFRESH_TOKEN_TTL_SECONDS,
    );

    return {
      accessToken,
      refreshToken,
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims | null> {
    try {
      const payload: unknown = await this.jwt.verifyAsync(token);
      const parsed = accessTokenClaimsSchema.safeParse(payload);
      return parsed.success ? parsed.data : null;
    } catch {
      // Expired or tampered: both are simply "not authenticated". Reporting
      // which one would tell an attacker whether a forged signature was close.
      return null;
    }
  }

  /**
   * Exchanges a refresh token for a new session, rotating it in the process.
   *
   * Rotation means a stolen refresh token is usable at most once before the
   * legitimate holder's next refresh invalidates it.
   */
  async rotate(refreshToken: string): Promise<IssuedSession | null> {
    const key = this.refreshKey(refreshToken);
    const stored = await this.redis.get(key);

    if (!stored) return null;

    // Deleted before reissuing: a concurrent replay finds nothing.
    await this.redis.del(key);

    const parsed = accessTokenClaimsSchema.safeParse(JSON.parse(stored));
    if (!parsed.success) {
      this.logger.error('Stored refresh claims failed validation — session dropped');
      return null;
    }

    return this.issue(parsed.data);
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.redis.del(this.refreshKey(refreshToken));
  }

  /** Revokes every session of a principal — used on password change or lockout. */
  async revokeAllFor(principalId: string): Promise<number> {
    let cursor = '0';
    let revoked = 0;

    // SCAN rather than KEYS: KEYS blocks Redis, and Redis holds the seat locks.
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'auth:refresh:*', 'COUNT', 200);
      cursor = next;

      for (const key of keys) {
        const stored = await this.redis.get(key);
        if (!stored) continue;

        // Parsed per key rather than across the loop. This runs on password
        // change and on lockout, so one unreadable entry must not abort the
        // sweep and leave every session after it alive — which is precisely
        // the moment those sessions most need to go.
        let sub: string | null = null;
        try {
          sub = (JSON.parse(stored) as AccessTokenClaims).sub;
        } catch {
          // Unreadable: it can authenticate nobody, so it is only litter.
          await this.redis.del(key);
          continue;
        }

        if (sub === principalId) {
          await this.redis.del(key);
          revoked += 1;
        }
      }
    } while (cursor !== '0');

    return revoked;
  }

  private refreshKey(token: string): string {
    return `auth:refresh:${token}`;
  }
}
