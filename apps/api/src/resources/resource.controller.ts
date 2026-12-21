import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  promotionQuoteSchema,
  rescheduleSchema,
  resourceAssignmentSchema,
  resourceCreateSchema,
  surchargeCreateSchema,
  type AccessTokenClaims,
  type PromotionQuote,
  type RescheduleInput,
  type ResourceAssignment,
  type ResourceCreate,
  type SurchargeCreate,
} from '@aslivo/contracts';
import { ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { ResourceService, type ResourceCalendarRow } from './resource.service';

const calendarWindowSchema = z.object({
  from: z.union([z.iso.date(), z.iso.datetime({ offset: true })]),
  to: z.union([z.iso.date(), z.iso.datetime({ offset: true })]),
});

/**
 * The operator's fleet, roster and calendar.
 *
 * Every route is scoped to the signed-in operator inside its own query rather
 * than by a check afterwards: attaching one operator's minibus to another's
 * experience would silently constrain a stranger's departures, and a check that
 * can be forgotten is one that eventually is.
 */
@ApiTags('operator')
@ApiBearerAuth()
@AllowPrincipals('OPERATOR')
@Controller('operator/resources')
export class OperatorResourceController {
  constructor(private readonly resources: ResourceService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Declares a guide, vehicle or venue (EF-127)' })
  async create(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(resourceCreateSchema)) body: ResourceCreate,
  ) {
    return this.resources.createResource(principal.sub, body);
  }

  @Get()
  @ApiOperation({ summary: 'The operator’s resources' })
  async list(@Principal() principal: AccessTokenClaims) {
    return this.resources.listResources(principal.sub);
  }

  @Post(':id/experiences')
  @HttpCode(200)
  @ApiOperation({ summary: 'Attaches a resource to one of the operator’s experiences' })
  async assign(
    @Principal() principal: AccessTokenClaims,
    @Param('id') resourceId: string,
    @Body(new ZodValidationPipe(resourceAssignmentSchema)) body: ResourceAssignment,
  ) {
    return this.resources.assignResource(principal.sub, resourceId, body);
  }

  @Get('calendar')
  @ApiOperation({ summary: 'What each resource is committed to, over a window' })
  async calendar(
    @Principal() principal: AccessTokenClaims,
    @Query(new ZodValidationPipe(calendarWindowSchema)) query: { from: string; to: string },
  ): Promise<ResourceCalendarRow[]> {
    return this.resources.resourceCalendar(principal.sub, query.from, query.to);
  }

  @Get('conflicts')
  @ApiOperation({ summary: 'Moments committed beyond capacity (EF-212)' })
  async conflicts(@Principal() principal: AccessTokenClaims) {
    // Reported rather than prevented: an operator who reassigns a vehicle by
    // hand can over-commit it without any booking passing through the seat
    // lock, and they need telling — not refusing later at the meeting point.
    return this.resources.conflicts(principal.sub);
  }
}

/**
 * Date surcharges.
 *
 * Owned by the operator, because they are the one who knows their season.
 */
@ApiTags('operator')
@ApiBearerAuth()
@AllowPrincipals('OPERATOR')
@Controller('operator/surcharges')
export class OperatorSurchargeController {
  constructor(private readonly resources: ResourceService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Adds a premium on a date range (EF-110)' })
  async create(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(surchargeCreateSchema)) body: SurchargeCreate,
  ) {
    return this.resources.createSurcharge(principal.sub, body);
  }

  @Get(':experienceId')
  @ApiOperation({ summary: 'Premiums declared on one experience' })
  async list(
    @Principal() principal: AccessTokenClaims,
    @Param('experienceId') experienceId: string,
  ) {
    return this.resources.listSurcharges(principal.sub, experienceId);
  }
}

/**
 * What a traveller can do without calling anyone: check a code, move a date.
 *
 * Both are public and authorised by what the traveller holds — a code they were
 * given, a voucher reference that reached them by email and WhatsApp. Requiring
 * an account first is how a date change becomes a cancellation.
 */
@ApiTags('bookings')
@Controller('bookings')
export class TravellerChangeController {
  constructor(
    private readonly resources: ResourceService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('promotions/quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'What a promotional code is worth on this basket' })
  async quote(
    @Body(new ZodValidationPipe(promotionQuoteSchema)) body: PromotionQuote,
    @ClientIp() clientIp: string,
  ) {
    // Quoting reserves nothing, so the budget is against someone working
    // through the code space rather than against consuming a campaign.
    await this.rateLimit.consume('promotion-quote', clientIp, RATE_LIMITS.promotionQuote);

    return this.resources.quotePromotion(body);
  }

  @Public()
  @Post('reschedule')
  @HttpCode(200)
  @ApiOperation({ summary: 'Moves a booking to another departure (EF-167)' })
  async reschedule(
    @Body(new ZodValidationPipe(rescheduleSchema)) body: RescheduleInput,
    @ClientIp() clientIp: string,
  ) {
    // A move takes a seat on one departure and gives one back on another.
    // Unbudgeted, it is a way to churn an operator's week.
    await this.rateLimit.consume('reschedule', clientIp, RATE_LIMITS.reschedule);

    return this.rateLimit.voucher(body.bookingReference, () =>
      this.resources.reschedule(body.bookingReference, body.shortCode, body.targetSlotId),
    );
  }
}
