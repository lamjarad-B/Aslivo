import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { accessTokenClaimsSchema, type AccessTokenClaims } from '@aslivo/contracts';
import { PrincipalStatusService } from './principal-status.service';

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
    // Optional so the token mechanics can be tested without a database; the
    // application always provides it, and renewal checks it whenever present.
    @Optional() private readonly status?: PrincipalStatusService,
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

    // Indexed by principal, so ending every session of one account reads one
    // set instead of scanning every refresh token in Redis — the same Redis
    // that holds the seat locks.
    const index = this.principalKey(claims.sub);
    await this.redis.sadd(index, refreshToken);
    await this.redis.expire(index, REFRESH_TOKEN_TTL_SECONDS);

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
    // Read and deleted in one command. A GET followed by a DEL let two
    // concurrent renewals with the same stolen token both read it before
    // either deleted it, and both walk away with a fresh session.
    const stored = await this.redis.getdel(this.refreshKey(refreshToken));

    if (!stored) return null;

    let parsed: ReturnType<typeof accessTokenClaimsSchema.safeParse>;
    try {
      parsed = accessTokenClaimsSchema.safeParse(JSON.parse(stored));
    } catch {
      return null;
    }

    if (!parsed.success) {
      this.logger.error('Stored refresh claims failed validation — session dropped');
      return null;
    }

    await this.redis.srem(this.principalKey(parsed.data.sub), refreshToken);

    // The account may have been suspended since the session began. Renewing
    // on the stored claims alone made suspension unable to end anything.
    if (this.status && !(await this.status.isActive(parsed.data))) {
      this.logger.warn(
        { sub: parsed.data.sub, typ: parsed.data.typ },
        'Renewal refused: account no longer active',
      );
      return null;
    }

    return this.issue(parsed.data);
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.redis.del(this.refreshKey(refreshToken));
  }

  /**
   * Revokes every refresh token of a principal — on suspension, lockout or
   * password change.
   *
   * Sessions opened before the per-principal index existed are not in it; they
   * are stopped at their next renewal by the account status check instead.
   */
  async revokeAllFor(principalId: string): Promise<number> {
    const index = this.principalKey(principalId);
    const tokens = await this.redis.smembers(index);

    let revoked = 0;
    for (const token of tokens) {
      revoked += await this.redis.del(this.refreshKey(token));
    }
    await this.redis.del(index);

    return revoked;
  }

  private refreshKey(token: string): string {
    return `auth:refresh:${token}`;
  }

  private principalKey(principalId: string): string {
    return `auth:principal:${principalId}`;
  }
}
