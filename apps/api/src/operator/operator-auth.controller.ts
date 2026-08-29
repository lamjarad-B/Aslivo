import { Body, Controller, HttpCode, Inject, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import {
  operatorOtpRequestSchema,
  operatorOtpVerifySchema,
  type OperatorOtpRequest,
  type OperatorOtpVerify,
} from '@aslivo/contracts';
import { operators } from '@aslivo/database';
import { ApiException, ClientIp } from '../common';
import { Public } from '../auth/decorators/public.decorator';
import { OtpService } from '../auth/otp.service';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { TokenService } from '../auth/token.service';
import { OTP_SENDER, type OtpSender } from '../auth/messaging/otp-sender';
import { setRefreshCookie } from '../auth/refresh-cookie';
import { DATABASE, type Db } from '../database/database.module';
import { ZodValidationPipe } from '../common/zod-validation.pipe';

/**
 * Operator sign-in.
 *
 * A one-time code to a phone, not a password. Operators are onboarded in the
 * field, often by someone who will use the platform from a single phone, and a
 * password they must remember between two departures a week apart is a password
 * that gets written on the van.
 *
 * The flow deliberately never reveals whether a number is registered. An
 * attacker who could enumerate operator numbers would have the target list for
 * every subsequent attempt.
 */
@ApiTags('operator')
@Controller('operator/auth')
export class OperatorAuthController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly rateLimit: RateLimitService,
    @Inject(OTP_SENDER) private readonly sender: OtpSender,
  ) {}

  @Public()
  @Post('otp')
  @HttpCode(202)
  @ApiOperation({ summary: 'Sends a one-time code to an operator phone' })
  async requestCode(
    @Body(new ZodValidationPipe(operatorOtpRequestSchema)) body: OperatorOtpRequest,
    @ClientIp() clientIp: string,
  ): Promise<{ expiresInSeconds: number }> {
    // The address first, and the number the caller supplied second.
    //
    // Every send costs money and reaches a real phone, and the number is chosen
    // by whoever is calling — so a per-number budget alone stops nothing. An
    // attacker rotating numbers never reaches it, and each request is a message
    // we pay to send to someone who did not ask for one. The address budget is
    // what actually caps that, and it is consumed first so a caller cycling
    // numbers cannot burn through real operators' budgets on the way.
    await this.rateLimit.consume('operator-otp-ip', clientIp, RATE_LIMITS.otpPerIp);

    // Per-number, so one operator being targeted cannot lock out the others.
    await this.rateLimit.consume('operator-otp', body.phone, RATE_LIMITS.otpPerPhone);

    const [operator] = await this.db
      .select({ id: operators.id, status: operators.status })
      .from(operators)
      .where(eq(operators.phone, body.phone))
      .limit(1);

    // The same answer either way. Whether the number exists, and whether the
    // account is suspended, are both facts an attacker would find useful.
    if (!operator || operator.status === 'OFFBOARDED' || operator.status === 'SUSPENDED') {
      return { expiresInSeconds: 300 };
    }

    const { code, expiresInSeconds } = await this.otp.issueCode(body.phone);
    await this.sender.send(body.phone, code);

    return { expiresInSeconds };
  }

  @Public()
  @Post('session')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchanges a one-time code for a session' })
  async verify(
    @Body(new ZodValidationPipe(operatorOtpVerifySchema)) body: OperatorOtpVerify,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{
    accessToken: string;
    expiresInSeconds: number;
    operatorId: string;
    status: string;
  }> {
    // A six-digit code has a million values. Without an address budget, a
    // caller can spread guesses across numbers and keep every per-number
    // counter low while still working through the space.
    await this.rateLimit.consume('operator-otp-verify-ip', clientIp, RATE_LIMITS.otpVerifyPerIp);
    await this.rateLimit.consume('operator-otp-verify', body.phone, RATE_LIMITS.otpVerifyPerPhone);

    const valid = await this.otp.verifyCode(body.phone, body.code);
    if (!valid) throw ApiException.unauthorized('Code invalide ou expiré.');

    const [operator] = await this.db
      .select({ id: operators.id, status: operators.status })
      .from(operators)
      .where(eq(operators.phone, body.phone))
      .limit(1);

    // A code can only exist for a number that was looked up above, but the
    // account may have been suspended in between.
    if (!operator || operator.status === 'OFFBOARDED' || operator.status === 'SUSPENDED') {
      throw ApiException.unauthorized('Code invalide ou expiré.');
    }

    // Single use: a code that survives its own redemption is a code that can be
    // replayed from a screenshot or a shared phone.
    await this.otp.invalidate(body.phone);

    const session = await this.tokens.issue({
      sub: operator.id,
      typ: 'OPERATOR',
      // Reserved for a future per-principal token generation. Revocation today
      // is enforced by SessionRevocationService, which does not need the token
      // to carry anything: a stale claim cannot outlive the denylist entry.
      ver: 0,
    });

    // The refresh token leaves as an httpOnly cookie and never as JSON: an
    // operator's phone is a shared, browser-extension-laden device, and a
    // thirty-day credential readable by any script on the page is one XSS away
    // from being someone else's.
    setRefreshCookie(reply, session.refreshToken, process.env['NODE_ENV']);

    return {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      operatorId: operator.id,
      // A PENDING operator signs in and can prepare experiences; publication is
      // what verification gates, not access. Making them wait for a human
      // before they can do anything guarantees they never come back.
      status: operator.status,
    };
  }
}
