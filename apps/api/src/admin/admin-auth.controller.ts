import { openTotp } from '@aslivo/integrations';
import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, Inject, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import Redis from 'ioredis';
import {
  adminLoginSchema,
  adminTotpVerifySchema,
  type AdminLogin,
  type AdminTotpVerify,
} from '@aslivo/contracts';
import { adminUsers } from '@aslivo/database';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { PasswordService } from '../auth/password.service';
import { TotpService } from '../auth/totp.service';
import { TokenService } from '../auth/token.service';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { setRefreshCookie } from '../auth/refresh-cookie';
import { REDIS } from '../redis/redis.module';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Internal sign-in.
 *
 * Two steps, and the second is not optional. These accounts refund payments,
 * unpublish operators and read customer data; a password alone is not a
 * proportionate control for that, so an account whose second factor is not
 * enrolled cannot sign in at all rather than being allowed through with a
 * warning.
 *
 * There is deliberately **no route that creates an account**. An HTTP endpoint
 * that mints administrators is a privilege-escalation endpoint however it is
 * guarded — the first one is created from the machine that runs the database,
 * by `pnpm run admin:create`, and subsequent ones by an existing administrator.
 */

/**
 * How long the challenge between the two steps lives.
 *
 * Ninety seconds: long enough to open an authenticator app and read a code,
 * short enough that a challenge captured from a log or a proxy is worthless by
 * the time anybody looks at it.
 */
const CHALLENGE_TTL_SECONDS = 90;

@ApiTags('admin')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly passwords: PasswordService,
    private readonly totp: TotpService,
    private readonly tokens: TokenService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Password step — never issues a session on its own' })
  async login(
    @Body(new ZodValidationPipe(adminLoginSchema)) body: AdminLogin,
    @ClientIp() clientIp: string,
  ): Promise<{ challengeToken: string; expiresInSeconds: number }> {
    await this.rateLimit.consume('admin-login', clientIp, RATE_LIMITS.adminLogin);

    await this.rateLimit.consume('admin-email', body.email.toLowerCase(), RATE_LIMITS.adminLogin);
    const [account] = await this.db
      .select({
        id: adminUsers.id,
        role: adminUsers.role,
        passwordHash: adminUsers.passwordHash,
        totpSecret: adminUsers.totpSecret,
        totpConfirmedAt: adminUsers.totpConfirmedAt,
        status: adminUsers.status,
      })
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email.toLowerCase()))
      .limit(1);

    // A dummy verification when the account does not exist, so the response
    // takes the same time either way. Without it the endpoint answers faster
    // for unknown addresses and becomes a way to enumerate staff accounts.
    if (!account) {
      await this.passwords.verifyDummy();
      throw ApiException.unauthorized();
    }

    const correct = await this.passwords.verify(account.passwordHash, body.password);

    // One answer for every cause — wrong password, suspended account, second
    // factor not enrolled. Distinguishing them tells an attacker which half of
    // a credential pair they have already got right.
    if (!correct || account.status !== 'ACTIVE') throw ApiException.unauthorized();
    if (!account.totpSecret || !account.totpConfirmedAt) throw ApiException.unauthorized();

    // The challenge is a random opaque value, not a token carrying claims. It
    // proves one thing — that the password step succeeded for this account —
    // and it is consumed on use.
    await this.rateLimit.refund('admin-email', body.email.toLowerCase());
    await this.rateLimit.refund('admin-login', clientIp);
    const challengeToken = randomUUID();

    await this.redis.set(
      this.challengeKey(challengeToken),
      JSON.stringify({ sub: account.id, role: account.role }),
      'EX',
      CHALLENGE_TTL_SECONDS,
    );

    return { challengeToken, expiresInSeconds: CHALLENGE_TTL_SECONDS };
  }

  @Public()
  @Post('totp')
  @HttpCode(200)
  @ApiOperation({ summary: 'Second factor — the only step that issues a session' })
  async verifyTotp(
    @Body(new ZodValidationPipe(adminTotpVerifySchema)) body: AdminTotpVerify,
    @Res({ passthrough: true }) reply: FastifyReply,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('admin-login', clientIp, RATE_LIMITS.adminLogin);

    const key = this.challengeKey(body.challengeToken);

    // Read and delete in one round trip: a challenge is single-use, and
    // reading then deleting leaves a window in which two concurrent attempts
    // both see it live.
    const raw = await this.redis.getdel(key);
    if (!raw) throw ApiException.unauthorized();

    const challenge = JSON.parse(raw) as { sub: string; role: string };

    const [account] = await this.db
      .select({
        email: adminUsers.email,
        role: adminUsers.role,
        totpSecret: adminUsers.totpSecret,
        status: adminUsers.status,
      })
      .from(adminUsers)
      .where(eq(adminUsers.id, challenge.sub))
      .limit(1);

    if (!account?.totpSecret || account.status !== 'ACTIVE') throw ApiException.unauthorized();

    await this.rateLimit.consume('admin-totp', challenge.sub, RATE_LIMITS.adminLogin);
    if (
      !this.totp.verify(
        body.code,
        openTotp(account.totpSecret, account.email, process.env['TOTP_ENCRYPTION_KEY']),
      )
    ) {
      // The challenge was already consumed above, so a wrong code costs the
      // whole password step again. That is the intent: brute-forcing six digits
      // must not be possible against one surviving challenge.
      throw ApiException.unauthorized();
    }

    await this.rateLimit.refund('admin-totp', challenge.sub);
    await this.rateLimit.refund('admin-login', clientIp);
    const session = await this.tokens.issue({
      sub: challenge.sub,
      typ: 'ADMIN',
      role: account.role,
      ver: 0,
    });

    await this.db
      .update(adminUsers)
      .set({ lastLoginAt: new Date() })
      .where(eq(adminUsers.id, challenge.sub));

    // The refresh token travels as an httpOnly cookie, never in the body: no
    // script on the back-office page can read a thirty-day credential.
    setRefreshCookie(reply, session.refreshToken, process.env['NODE_ENV']);

    return {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      role: account.role,
    };
  }

  private challengeKey(token: string): string {
    return `admin:challenge:${token}`;
  }
}
