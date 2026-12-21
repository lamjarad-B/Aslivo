import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  disputeEvidenceSchema,
  disputeMessageSchema,
  disputeOpenSchema,
  incidentReportSchema,
  travellerIncidentReportSchema,
  type AccessTokenClaims,
  type DisputeEvidenceInput,
  type DisputeMessageInput,
  type DisputeOpen,
  type IncidentReport,
  type TravellerIncidentReport,
} from '@aslivo/contracts';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { DisputeService } from './dispute.service';

/**
 * Opening and following a dispute.
 *
 * Opening is public: the voucher reference is the capability, and a traveller
 * has no account. Requiring one before somebody can complain is how a complaint
 * becomes a chargeback instead — which costs the fee, the operator's
 * confidence, and any chance of fixing what went wrong.
 */
@ApiTags('disputes')
@Controller('disputes')
export class DisputeController {
  constructor(
    private readonly disputes: DisputeService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Opens a dispute against a booking (EF-272)' })
  async open(
    @Body(new ZodValidationPipe(disputeOpenSchema)) body: DisputeOpen,
    @ClientIp() clientIp: string,
  ) {
    // Opening one freezes an operator's payout, so an unbudgeted endpoint is a
    // way to withhold a competitor's money one booking at a time.
    await this.rateLimit.consume('dispute-open', clientIp, RATE_LIMITS.disputeOpen);

    return this.rateLimit.voucher(body.bookingReference, () =>
      this.disputes.open(body, 'CUSTOMER'),
    );
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR', 'ADMIN')
  @Post(':id/messages')
  @HttpCode(201)
  @ApiOperation({ summary: 'Adds a message to a dispute' })
  async message(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(disputeMessageSchema)) body: DisputeMessageInput,
  ) {
    if (
      principal.typ === 'ADMIN' &&
      (!principal.role || !['ADMIN', 'OPS', 'SUPPORT'].includes(principal.role))
    )
      throw ApiException.forbidden();
    const isAdmin = principal.typ === 'ADMIN';

    return this.disputes.addMessage(
      id,
      body.body,
      isAdmin ? 'ADMIN' : 'OPERATOR',
      principal.sub,
      // An internal note is a back-office thing. An operator marking their own
      // message internal would hide it from the person meant to read it.
      isAdmin ? (body.internal ?? false) : false,
    );
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR', 'ADMIN')
  @Post(':id/evidence/upload-url')
  async upload(
    @Principal() p: AccessTokenClaims,
    @Param('id') id: string,
    @Body() input: { mimeType: string },
  ) {
    if (p.typ === 'ADMIN' && (!p.role || !['ADMIN', 'OPS', 'SUPPORT'].includes(p.role)))
      throw ApiException.forbidden();
    return this.disputes.evidenceUpload(
      id,
      p.typ === 'ADMIN' ? 'ADMIN' : 'OPERATOR',
      p.sub,
      input?.mimeType,
    );
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR', 'ADMIN')
  @Post(':id/evidence')
  @HttpCode(201)
  @ApiOperation({ summary: 'Attaches a document to a dispute' })
  async evidence(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(disputeEvidenceSchema)) body: DisputeEvidenceInput,
  ) {
    if (
      principal.typ === 'ADMIN' &&
      (!principal.role || !['ADMIN', 'OPS', 'SUPPORT'].includes(principal.role))
    )
      throw ApiException.forbidden();
    return this.disputes.addEvidence(
      id,
      body,
      principal.typ === 'ADMIN' ? 'ADMIN' : 'OPERATOR',
      principal.sub,
    );
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('mine/summary')
  @ApiOperation({ summary: 'The operator’s own dispute record' })
  async mine(@Principal() principal: AccessTokenClaims) {
    return this.disputes.operatorRecord(principal.sub);
  }
}

/**
 * Incident reporting.
 *
 * Separate from disputes on purpose: an incident is information, and its value
 * is entirely in arriving quickly.
 */
@ApiTags('incidents')
@Controller('incidents')
export class IncidentController {
  constructor(
    private readonly disputes: DisputeService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'An operator reports an incident during a departure' })
  async reportAsOperator(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(incidentReportSchema)) body: IncidentReport,
  ) {
    return this.disputes.reportIncident(body, 'OPERATOR', principal.sub, principal.sub);
  }

  @Public()
  @Post('traveller')
  @HttpCode(201)
  @ApiOperation({ summary: 'A traveller reports an incident against their booking' })
  async reportAsTraveller(
    @Body(new ZodValidationPipe(travellerIncidentReportSchema)) body: TravellerIncidentReport,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('incident-report', clientIp, RATE_LIMITS.incidentReport);

    // A traveller has only their voucher, so the booking is required here —
    // there is no operator to fall back on.
    return this.rateLimit.voucher(body.bookingReference, () =>
      this.disputes.reportIncident(body, 'CUSTOMER', null),
    );
  }
}
