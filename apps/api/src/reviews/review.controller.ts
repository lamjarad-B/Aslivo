import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  reviewReplySchema,
  reviewReportSchema,
  reviewSubmissionSchema,
  type AccessTokenClaims,
  type ReviewReply,
  type ReviewReport,
  type ReviewSubmission,
} from '@aslivo/contracts';
import { ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { ReviewService } from './review.service';

/**
 * Reviews, from the traveller's side and the operator's.
 *
 * Submission is public because travellers have no account, and the voucher
 * reference is the capability that authorises it. That makes the endpoint worth
 * budgeting carefully: it writes a row that affects an operator's standing, and
 * the reference is guessable in principle.
 */
@ApiTags('reviews')
@Controller('reviews')
export class ReviewController {
  constructor(
    private readonly reviews: ReviewService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Records a review for a scanned, executed booking' })
  async submit(
    @Body(new ZodValidationPipe(reviewSubmissionSchema)) body: ReviewSubmission,
    @ClientIp() clientIp: string,
  ): Promise<{ id: string }> {
    // Per address. The reference identifies the booking, so a per-reference
    // budget would only limit someone to abusing one booking — and the unique
    // constraint already allows exactly one review there. What needs bounding
    // is a caller walking the reference space.
    await this.rateLimit.consume('review-submit', clientIp, RATE_LIMITS.reviewSubmit);

    return this.rateLimit.voucher(body.bookingReference, () => this.reviews.submit(body));
  }

  @Public()
  @Get('experiences/:experienceId/summary')
  @ApiOperation({ summary: 'Recency-weighted rating for one experience' })
  async summary(@Param('experienceId') experienceId: string, @ClientIp() clientIp: string) {
    // The ids this takes are published in the catalogue, so without a budget it
    // is a way to walk every experience on the platform aggregating reviews —
    // and each call reads an operator's whole history.
    await this.rateLimit.consume('review-summary', clientIp, RATE_LIMITS.reviewSummary);

    return this.reviews.summaryForExperience(experienceId);
  }

  @Public()
  @Get('experiences/:experienceId')
  @ApiOperation({ summary: 'Published reviews for one experience, most recent first' })
  async list(@Param('experienceId') experienceId: string, @ClientIp() clientIp: string) {
    // Same budget as the summary: the two are read together by the same page.
    await this.rateLimit.consume('review-summary', clientIp, RATE_LIMITS.reviewSummary);

    return this.reviews.listForExperience(experienceId);
  }

  @Public()
  @Post(':id/report')
  @HttpCode(202)
  @ApiOperation({ summary: 'Reports a review for moderation' })
  async report(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewReportSchema)) body: ReviewReport,
    @ClientIp() clientIp: string,
  ): Promise<{ status: string }> {
    // Reporting hides a review until a moderator looks at it, so an unbudgeted
    // endpoint is a way to empty a competitor's page one review at a time.
    await this.rateLimit.consume('review-report', clientIp, RATE_LIMITS.reviewReport);

    return this.reviews.report(id, body.reason);
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Post(':id/reply')
  @HttpCode(200)
  @ApiOperation({ summary: 'The operator’s right of reply (EF-252)' })
  async reply(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewReplySchema)) body: ReviewReply,
  ): Promise<{ replied: true }> {
    return this.reviews.reply(id, principal.sub, body.reply);
  }
}
