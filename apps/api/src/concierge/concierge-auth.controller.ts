import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, eq } from 'drizzle-orm';
import { conciergePinLoginSchema, type ConciergePinLogin } from '@aslivo/contracts';
import { hotelUsers, hotels } from '@aslivo/database';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { PasswordService } from '../auth/password.service';
import { RateLimitService } from '../auth/rate-limit.service';
import { TokenService } from '../auth/token.service';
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
  async desk(@Param('slug') slug: string) {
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
  ): Promise<{ accessToken: string; refreshToken: string; hotelName: string; userName: string }> {
    // Per user, not per establishment: one receptionist mistyping their PIN
    // must not lock the rest of the desk out during a busy check-in.
    await this.rateLimit.consume('concierge-pin', body.userId, {
      limit: 10,
      windowSeconds: 900,
    });

    const [row] = await this.db
      .select({
        userId: hotelUsers.id,
        fullName: hotelUsers.fullName,
        pinHash: hotelUsers.pinCodeHash,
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

    const valid = await this.passwords.verify(row!.pinHash, body.pin);
    if (!valid) refuse();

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
      ver: 0,
    });

    return {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      hotelName: row!.hotelName,
      userName: row!.fullName,
    };
  }
}
