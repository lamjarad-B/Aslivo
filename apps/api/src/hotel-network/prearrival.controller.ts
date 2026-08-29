import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  prearrivalImportSchema,
  prearrivalOptOutSchema,
  type AccessTokenClaims,
  type PrearrivalImport,
  type PrearrivalOptOut,
} from '@aslivo/contracts';
import { ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { PrearrivalService, requireHotelScope } from './prearrival.service';

/**
 * The pre-arrival message (EF-240).
 *
 * The import is the establishment's own act — they hold the relationship with
 * these guests, and the platform processes the list on their behalf. The
 * opt-out is public and needs no account, because the person clicking it never
 * had one.
 */
@ApiTags('concierge')
@Controller('concierge/prearrival')
export class PrearrivalController {
  constructor(
    private readonly prearrival: PrearrivalService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @ApiBearerAuth()
  @AllowPrincipals('HOTEL_USER')
  @Post('import')
  @HttpCode(201)
  @ApiOperation({ summary: 'Imports an arrival list with its legal basis' })
  async importList(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(prearrivalImportSchema)) body: PrearrivalImport,
  ) {
    return this.prearrival.importList(requireHotelScope(principal.hotelId), principal.sub, body);
  }

  @Public()
  @Post('opt-out')
  @HttpCode(200)
  @ApiOperation({ summary: 'Records a refusal from the link in the message' })
  async optOut(
    @Body(new ZodValidationPipe(prearrivalOptOutSchema)) body: PrearrivalOptOut,
    @ClientIp() clientIp: string,
  ) {
    // Budgeted because it is public and takes a token: unlimited attempts would
    // be a way to work through the token space. The answer is the same either
    // way, so a refused attempt reveals nothing.
    await this.rateLimit.consume('prearrival-optout', clientIp, RATE_LIMITS.prearrivalOptOut);

    return this.prearrival.optOut(body.token);
  }
}
