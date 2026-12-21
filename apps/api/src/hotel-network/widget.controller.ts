import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import {
  dashboardMonthSchema,
  hotelSelectionSchema,
  widgetSearchSchema,
  widgetSettingsSchema,
  type AccessTokenClaims,
  type DashboardMonth,
  type HotelSelectionInput,
  type WidgetSearch,
  type WidgetSettings,
} from '@aslivo/contracts';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import {
  WidgetService,
  type EstablishmentDashboard,
  type HotelSelectionRow,
  type WidgetOfferRow,
} from './widget.service';

/**
 * The public widget surface.
 *
 * Served cross-origin to a page the platform does not control. Two consequences
 * shape every route below.
 *
 * The **origin is the credential**, so it is resolved and checked on every
 * call — never once at the start of a session, because there is no session.
 *
 * `Access-Control-Allow-Origin` is set to the exact origin that was verified,
 * never to a wildcard. A wildcard would let any page read these responses, and
 * browsers refuse it outright for credentialed requests — so a wildcard here
 * would not even be permissive, it would simply be broken.
 */
@ApiTags('widget')
@Controller('widget')
export class WidgetController {
  constructor(
    private readonly widget: WidgetService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get(':slug/config')
  @ApiOperation({ summary: 'Theme and identity for an embedded widget (EF-239)' })
  async config(
    @Param('slug') slug: string,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('widget-config', clientIp, RATE_LIMITS.widgetPublic);

    const context = await this.widget.resolve(slug, origin);
    allowOrigin(reply, context.origin);

    return { hotelName: context.hotelName, theme: context.theme };
  }

  @Public()
  @Get(':slug/offer')
  @ApiOperation({ summary: 'What this establishment offers through its widget' })
  async offer(
    @Param('slug') slug: string,
    @Headers('origin') origin: string | undefined,
    @Query(new ZodValidationPipe(widgetSearchSchema)) query: WidgetSearch,
    @Res({ passthrough: true }) reply: FastifyReply,
    @ClientIp() clientIp: string,
  ): Promise<WidgetOfferRow[]> {
    await this.rateLimit.consume('widget-offer', clientIp, RATE_LIMITS.widgetPublic);

    const context = await this.widget.resolve(slug, origin);
    allowOrigin(reply, context.origin);

    return this.widget.offer(context.hotelId, query.horizonDays, query.pax);
  }
}

/**
 * The verified origin, echoed exactly.
 *
 * `Vary: Origin` is not optional: without it a cache serves one
 * establishment's allow header to another's page, and the browser then either
 * refuses a legitimate embed or accepts one it should not.
 */
function allowOrigin(reply: FastifyReply, origin: string): void {
  reply.header('Access-Control-Allow-Origin', origin);
  reply.header('Access-Control-Allow-Credentials', 'true');
  reply.header('Vary', 'Origin');
}

/**
 * The establishment's own back office.
 *
 * Authenticated as a hotel user, and scoped to their establishment by the token
 * rather than by anything in the path — a hotel id in a URL is a hotel id
 * somebody will eventually change.
 */
@ApiTags('concierge')
@ApiBearerAuth()
@AllowPrincipals('HOTEL_USER')
@Controller('concierge/establishment')
export class EstablishmentController {
  constructor(private readonly widget: WidgetService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Bookings, commission and what is still to come (EF-237)' })
  async dashboard(
    @Principal() principal: AccessTokenClaims,
    @Query(new ZodValidationPipe(dashboardMonthSchema)) query: DashboardMonth,
  ): Promise<EstablishmentDashboard> {
    return this.widget.dashboard(requireHotel(principal), query.month);
  }

  @Get('widget')
  @ApiOperation({ summary: 'Current widget configuration, so the settings screen has one' })
  async widgetSettings(@Principal() principal: AccessTokenClaims) {
    return this.widget.getSettings(requireHotel(principal));
  }

  @Put('widget')
  @HttpCode(200)
  @ApiOperation({ summary: 'Enables the widget and declares where it may run' })
  async configureWidget(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(widgetSettingsSchema)) body: WidgetSettings,
  ) {
    await this.widget.requireManager(principal.sub, requireHotel(principal));
    return this.widget.updateSettings(
      requireHotel(principal),
      body,
      process.env['NODE_ENV'] ?? 'development',
    );
  }

  @Get('selection')
  @ApiOperation({ summary: 'The establishment’s own curated list (EF-238)' })
  async selection(@Principal() principal: AccessTokenClaims): Promise<HotelSelectionRow[]> {
    return this.widget.listSelection(requireHotel(principal));
  }

  @Post('selection')
  @HttpCode(200)
  @ApiOperation({ summary: 'Adds an experience to the house selection' })
  async select(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(hotelSelectionSchema)) body: HotelSelectionInput,
  ) {
    await this.widget.requireManager(principal.sub, requireHotel(principal));
    return this.widget.addToSelection(requireHotel(principal), body);
  }

  @Delete('selection/:experienceId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Removes an experience from the house selection' })
  async deselect(
    @Principal() principal: AccessTokenClaims,
    @Param('experienceId') experienceId: string,
  ) {
    await this.widget.requireManager(principal.sub, requireHotel(principal));
    return this.widget.removeFromSelection(requireHotel(principal), experienceId);
  }
}

function requireHotel(principal: AccessTokenClaims): string {
  // A hotel token without an establishment cannot be scoped to anything, and an
  // unscoped query would read another establishment's guests and commission.
  if (!principal.hotelId) throw ApiException.forbidden();
  return principal.hotelId;
}
