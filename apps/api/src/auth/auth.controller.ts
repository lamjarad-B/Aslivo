import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AccessTokenClaims } from '@aslivo/contracts';
import { ApiException, ClientIp } from '../common';
import { Principal } from './decorators/principal.decorator';
import { Public } from './decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from './rate-limit.service';
import { TokenService } from './token.service';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie';

/**
 * Session lifecycle, shared by all three surfaces.
 *
 * Signing *in* belongs with the surface that does it — the operator space by
 * one-time code, the desk by PIN, the back-office by password and TOTP — because
 * each proves identity differently. What happens afterwards is identical
 * everywhere: an access token expires after fifteen minutes and has to be
 * renewed, and a session has to be endable. Those two live here.
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly tokens: TokenService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Returns the authenticated principal' })
  me(@Principal() principal: AccessTokenClaims): {
    id: string;
    type: AccessTokenClaims['typ'];
    role?: AccessTokenClaims['role'];
    hotelId?: string;
  } {
    // Only identity is returned. The token version and any future internal
    // claim stay server-side: a client has no use for them, and echoing
    // internals back is how they end up in logs and bug reports.
    return {
      id: principal.sub,
      type: principal.typ,
      ...(principal.role ? { role: principal.role } : {}),
      ...(principal.hotelId ? { hotelId: principal.hotelId } : {}),
    };
  }

  /**
   * Renews an expired access token.
   *
   * Public, necessarily: the access token has expired, which is the entire
   * reason for the call. Authority comes from the refresh cookie, which the
   * browser attaches on its own and no script can read.
   */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotates the refresh cookie and returns a new access token' })
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @ClientIp() clientIp: string,
  ): Promise<{ accessToken: string; expiresInSeconds: number }> {
    // Nobody signed in on this browser: every surface asks on its first load.
    // Answered before the budget, since it costs Redis nothing.
    const presented = readRefreshCookie(request);
    if (!presented) throw ApiException.unauthorized('Session expirée.');

    // An unauthenticated endpoint that does a Redis lookup per call, on the
    // same Redis that holds the seat locks.
    await this.rateLimit.consume('auth-refresh', clientIp, RATE_LIMITS.refreshPerIp);

    const rotated = await this.tokens.rotate(presented);

    if (!rotated) {
      // Whatever the browser is holding is worthless — expired, already
      // rotated, or forged. Clearing it stops the client retrying with it on
      // every subsequent request.
      clearRefreshCookie(reply, process.env['NODE_ENV']);
      throw ApiException.unauthorized('Session expirée.');
    }

    // A live session is not an attempt at one: the address gets its unit back.
    await this.rateLimit.refund('auth-refresh', clientIp);

    // Rotation issues a new refresh token and destroys the old one, so the
    // cookie has to be replaced in the same response or the next renewal
    // presents a token that no longer exists.
    setRefreshCookie(reply, rotated.refreshToken, process.env['NODE_ENV']);

    return { accessToken: rotated.accessToken, expiresInSeconds: rotated.expiresInSeconds };
  }

  /**
   * Ends the session.
   *
   * Public on purpose. Requiring a valid access token would mean that signing
   * out fifteen minutes after the last action is impossible, leaving a live
   * refresh token in Redis for thirty days — exactly the case where signing out
   * matters most, on a shared or lost device.
   */
  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revokes the refresh token and clears the cookie' })
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @ClientIp() clientIp: string,
  ): Promise<void> {
    // Public by necessity — the caller's access token may already be expired —
    // and it touches Redis on every call, the same Redis that holds the seat
    // locks. A legitimate client signs out once.
    await this.rateLimit.consume('auth-logout', clientIp, RATE_LIMITS.logoutPerIp);

    const presented = readRefreshCookie(request);

    // Revoked server-side, not merely forgotten client-side. Clearing the
    // cookie alone would leave the token valid for anyone who captured it.
    if (presented) await this.tokens.revoke(presented);

    // Cleared either way, and answered the same either way: whether the cookie
    // held a live session is not something a caller needs told.
    clearRefreshCookie(reply, process.env['NODE_ENV']);
  }
}
