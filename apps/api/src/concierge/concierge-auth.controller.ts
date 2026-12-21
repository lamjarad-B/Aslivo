import { Body, Controller, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { conciergePinLoginSchema, type ConciergePinLogin } from '@aslivo/contracts';
import { hotelUsers, hotels } from '@aslivo/database';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { PasswordService } from '../auth/password.service';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { TokenService } from '../auth/token.service';
import { setRefreshCookie } from '../auth/refresh-cookie';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Concierge sign-in.
 *
 * An individual PIN, not a password and not a shared code. A receptionist will
 * not manage a password; a shared code destroys accountability, and
 * accountability is the whole point — a booking taken at the desk has to be
 * attributable to the person who took it, including when a guest disputes it.
 *
 * Four digits is short. Brute force is contained by rate limiting per user
 * rather than by length: a longer PIN would simply be written on a sticky note
 * beside the terminal.
 */
@ApiTags('concierge')
@Controller('concierge/auth')
export class ConciergeAuthController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get('desk/:slug')
  @ApiOperation({ summary: 'The establishment and who may sign in at its desk' })
  async desk(@Param('slug') slug: string, @ClientIp() clientIp: string) {
    // Public by necessity — the terminal has no session yet — and it returns a
    // roster. Unbudgeted, the slug space can be walked to collect the staff of
    // every establishment on the platform, which is the target list for the PIN
    // endpoint below.
    await this.rateLimit.consume('concierge-desk', clientIp, RATE_LIMITS.conciergeDesk);

    const [hotel] = await this.db
      .select({ id: hotels.id, name: hotels.name, status: hotels.status })
      .from(hotels)
      .where(eq(hotels.accessSlug, slug))
      .limit(1);

    if (!hotel || hotel.status !== 'ACTIVE') throw ApiException.notFound('Desk');

    const staff = await this.db
      .select({ id: hotelUsers.id, fullName: hotelUsers.fullName, role: hotelUsers.role })
      .from(hotelUsers)
      .where(and(eq(hotelUsers.hotelId, hotel.id), eq(hotelUsers.status, 'ACTIVE')));

    // Names, never PINs or anything derived from one. This route is public by
    // necessity — the desk terminal has no session yet — so it returns only
    // what is already written on the receptionist's name badge.
    return { hotel: { name: hotel.name }, staff };
  }

  @Public()
  @Post('session')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchanges an individual PIN for a desk session' })
  async signIn(
    @Body(new ZodValidationPipe(conciergePinLoginSchema)) body: ConciergePinLogin,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{
    accessToken: string;
    expiresInSeconds: number;
    hotelName: string;
    userName: string;
  }> {
    // Four digits is ten thousand values, so the budget is the whole defence.
    // Per user it would only take spreading the guesses across the roster —
    // which the desk lookup publishes — to keep every counter low, so the
    // address is budgeted too.
    await this.rateLimit.consume('concierge-pin-ip', clientIp, RATE_LIMITS.conciergePinPerIp);

    // Per user, not per establishment: one receptionist mistyping their PIN
    // must not lock the rest of the desk out during a busy check-in.
    await this.rateLimit.consume('concierge-pin', body.userId, RATE_LIMITS.conciergePin);

    const [row] = await this.db
      .select({
        userId: hotelUsers.id,
        fullName: hotelUsers.fullName,
        pinHash: hotelUsers.pinCodeHash,
        hotelRole: hotelUsers.role,
        userStatus: hotelUsers.status,
        hotelId: hotels.id,
        hotelName: hotels.name,
        hotelStatus: hotels.status,
      })
      .from(hotelUsers)
      .innerJoin(hotels, eq(hotels.id, hotelUsers.hotelId))
      .where(and(eq(hotelUsers.id, body.userId), eq(hotels.accessSlug, body.hotelSlug)))
      .limit(1);

    // One message for every failure. Distinguishing "no such user" from "wrong
    // PIN" would let anyone with the public desk listing confirm which staff
    // are active, and a four-digit PIN needs every bit of obscurity it has.
    const refuse = (): never => {
      throw ApiException.unauthorized('Code incorrect.');
    };

    if (!row || row.userStatus !== 'ACTIVE' || row.hotelStatus !== 'ACTIVE') refuse();

    await this.rateLimit.consume('pin-day', body.userId, { limit: 20, windowSeconds: 86400 });
    const valid = await this.passwords.verify(row!.pinHash, body.pin);
    if (!valid) refuse();
    await this.rateLimit.refund('pin-day', body.userId);
    await this.rateLimit.refund('concierge-pin', body.userId);
    await this.rateLimit.refund('concierge-pin-ip', clientIp);

    await this.db
      .update(hotelUsers)
      .set({ lastLoginAt: new Date() })
      .where(eq(hotelUsers.id, row!.userId));

    const session = await this.tokens.issue({
      sub: row!.userId,
      typ: 'HOTEL_USER',
      // Scopes every subsequent query to this establishment. Without it a desk
      // session could read another hotel's guests.
      hotelId: row!.hotelId,
      hotelRole: row!.hotelRole,
      ver: 0,
    });

    // httpOnly, never JSON. A desk terminal is a shared machine in a public
    // lobby; a thirty-day credential that any script on the page can read is
    // the wrong thing to hand it.
    setRefreshCookie(reply, session.refreshToken, process.env['NODE_ENV']);

    return {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      hotelName: row!.hotelName,
      userName: row!.fullName,
    };
  }
}
