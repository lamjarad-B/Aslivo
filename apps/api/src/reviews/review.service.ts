import { safeErrorMessage } from '../common/database-error';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { bookings, reviews, vouchers } from '@aslivo/database';
import {
  canReview,
  moderate,
  needsAttention,
  reputationStandard,
  summarise,
  type ModerationAction,
  type RatingSummary,
  type Review,
  type ReviewStatus,
} from '@aslivo/domain';
import type { ReviewSubmission } from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { ALERT_SINK } from '../alerts/alerts.module';
import type { AlertSink } from '@aslivo/integrations';

/**
 * Reviews.
 *
 * Eligibility is decided from the scan, never from the booking status alone
 * (EF-250). The rest of the rules live in `@aslivo/domain` so they can be tested
 * at their boundaries without a database — the thresholds here decide whether an
 * operator is promoted or delisted, and those are the numbers most worth
 * pinning down.
 */

/** What a traveller is told when their review is refused. */
const REFUSAL_MESSAGES: Record<string, string> = {
  NOT_SCANNED:
    'Votre participation n’a pas encore été enregistrée par le prestataire. ' +
    'L’avis devient possible une fois le pointage effectué.',
  NOT_EXECUTED: 'Cette prestation n’a pas été réalisée.',
  ALREADY_REVIEWED: 'Vous avez déjà déposé un avis pour cette réservation.',
  WINDOW_CLOSED: 'Le délai de dépôt d’avis est dépassé.',
  TOO_EARLY: 'La prestation n’a pas encore eu lieu.',
};

@Injectable()
export class ReviewService {
  private readonly logger = new Logger(ReviewService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Optional() @Inject(ALERT_SINK) private readonly alerts?: AlertSink,
  ) {}

  /**
   * Records a review against a voucher reference.
   *
   * The reference is the capability: it reached the traveller by email and
   * WhatsApp and identifies exactly one booking. Requiring an account instead
   * is how a review system ends up with no reviews.
   */
  async submit(input: ReviewSubmission, now = new Date()): Promise<{ id: string }> {
    const [row] = await this.db
      .select({
        bookingId: bookings.id,
        experienceId: bookings.experienceId,
        operatorId: bookings.operatorId,
        customerId: bookings.customerId,
        status: bookings.status,
        startsAt: sql<Date>`(
          SELECT s.starts_at FROM availability_slots s WHERE s.id = ${bookings.slotId}
        )`.as('starts_at'),
        scannedAt: vouchers.scannedAt,
        existingReview: sql<string | null>`(
          SELECT r.id::text FROM reviews r WHERE r.booking_id = ${bookings.id}
        )`.as('existing_review'),
      })
      .from(bookings)
      .leftJoin(vouchers, eq(vouchers.bookingId, bookings.id))
      .where(
        and(
          eq(bookings.reference, input.bookingReference.toUpperCase()),
          // The pair, never the reference alone: references come from a sequence.
          eq(vouchers.shortCode, input.shortCode),
        ),
      )
      .limit(1);

    // One answer for an unknown reference and for an ineligible one would be
    // kinder to an attacker than to a traveller; a reference is not a secret
    // worth protecting at the cost of a useless error message.
    if (!row) throw ApiException.notFound('Booking');

    const verdict = canReview(
      {
        bookingStatus: row.status,
        scannedAt: row.scannedAt,
        startsAt: new Date(row.startsAt),
        alreadyReviewed: row.existingReview !== null,
      },
      now,
    );

    if (!verdict.allowed) {
      throw new ApiException(
        'REVIEW_NOT_ALLOWED',
        REFUSAL_MESSAGES[verdict.reason] ?? 'Cet avis ne peut pas être déposé.',
      );
    }

    const [created] = await this.db
      .insert(reviews)
      .values({
        bookingId: row.bookingId,
        experienceId: row.experienceId,
        operatorId: row.operatorId,
        customerId: row.customerId,
        rating: input.rating,
        ratingValueForMoney: input.detailed?.valueForMoney ?? null,
        ratingGuide: input.detailed?.guide ?? null,
        ratingOrganisation: input.detailed?.organisation ?? null,
        ratingAccuracy: input.detailed?.accuracy ?? null,
        title: input.title ?? null,
        body: input.body ?? null,
        submittedAt: now,
      })
      .returning({ id: reviews.id });

    if (!created) throw new Error('Review insert returned no row');

    // Best effort, after the review is safely stored. An operator who should be
    // called about a bad run must not be the reason the traveller's review
    // fails to save.
    await this.refreshOperatorStanding(row.operatorId, now).catch((error: unknown) => {
      this.logger.error(
        { operatorId: row.operatorId, error: safeErrorMessage(error) },
        'Could not refresh operator standing after a review',
      );
    });

    return { id: created.id };
  }

  /** Published reviews for one experience, weighted by recency. */
  async summaryForExperience(experienceId: string, now = new Date()): Promise<RatingSummary> {
    return summarise(await this.load(eq(reviews.experienceId, experienceId)), now);
  }

  /**
   * The reviews themselves, most recent first — what `summaryForExperience`
   * deliberately does not return. A number on its own convinces nobody; the
   * catalogue's own `AggregateRating` markup already carries the average,
   * and this is the text a reader actually came to compare against it.
   */
  async listForExperience(
    experienceId: string,
    limit = 20,
  ): Promise<
    {
      id: string;
      rating: number;
      title: string | null;
      body: string | null;
      submittedAt: Date;
      operatorReply: string | null;
      operatorRepliedAt: Date | null;
    }[]
  > {
    return (
      this.db
        .select({
          id: reviews.id,
          rating: reviews.rating,
          title: reviews.title,
          body: reviews.body,
          submittedAt: reviews.submittedAt,
          operatorReply: reviews.operatorReply,
          operatorRepliedAt: reviews.operatorRepliedAt,
        })
        .from(reviews)
        // PUBLISHED only, matching `reviews_experience_published_idx` — a
        // reported review disappears from this list the instant it is reported,
        // which is the entire reason reporting exists.
        .where(and(eq(reviews.experienceId, experienceId), eq(reviews.status, 'PUBLISHED')))
        .orderBy(desc(reviews.submittedAt))
        .limit(limit)
    );
  }

  async summaryForOperator(operatorId: string, now = new Date()): Promise<RatingSummary> {
    return summarise(await this.load(eq(reviews.operatorId, operatorId)), now);
  }

  /**
   * Recomputes an operator's average and standing.
   *
   * `operators.rating_avg` is a cache of what the reviews say, refreshed here
   * rather than computed per page: the catalogue reads it on every search, and
   * a weighted average over an operator's whole history is not a query to run
   * per result row.
   */
  async refreshOperatorStanding(
    operatorId: string,
    now = new Date(),
  ): Promise<{ summary: RatingSummary; standard: string; attention: boolean }> {
    const loaded = await this.load(eq(reviews.operatorId, operatorId));
    const summary = summarise(loaded, now);
    const standard = reputationStandard(summary);

    await this.db.execute(sql`
      UPDATE operators
      SET rating_avg = ${summary.average === null ? null : summary.average.toFixed(2)},
          updated_at = now()
      WHERE id = ${operatorId}
    `);

    // EF-254. Two poor reviews in a month is usually one fixable problem — a
    // guide who stopped turning up, a vehicle that broke. Catching it here
    // costs a phone call; catching it at the twenty reviews RG-250 needs costs
    // the operator their promotion.
    const attention = needsAttention(loaded, now);

    if (attention) {
      this.logger.warn(
        { operatorId, average: summary.average, count: summary.count },
        'Operator has two or more poor reviews within 30 days',
      );

      // EF-254 asks for an internal *alert*, and a log line is not one: the
      // whole point is a phone call while the problem is still one guide or
      // one vehicle. Grouped by operator in the title, so a third poor review
      // reads as the same alert rather than a new subject.
      void this.alerts?.report({
        severity: 'ERROR',
        title: `Avis en baisse : opérateur ${operatorId}`,
        detail:
          'Au moins deux avis sous 3/5 en trente jours. Un appel maintenant coûte moins ' +
          'que la perte de la mise en avant plus tard.',
        context: { operatorId, average: summary.average, count: summary.count, standard },
      });
    }

    if (standard !== 'GOOD') {
      this.logger.warn(
        { operatorId, average: summary.average, count: summary.count, standard },
        'Operator is below a reputation floor (RG-250)',
      );
    }

    return { summary, standard, attention };
  }

  /**
   * Records a report, which takes the review out of the catalogue pending
   * moderation.
   *
   * Hidden while in doubt rather than left up: a review that turns out to be
   * defamatory has already done its damage by the time a moderator sees it, and
   * one wrongly hidden for a day is restored by UPHOLD.
   */
  async report(reviewId: string, reason: string, now = new Date()): Promise<{ status: string }> {
    return this.applyModeration(reviewId, 'REPORT', reason, null, now);
  }

  async moderateReview(
    reviewId: string,
    action: Exclude<ModerationAction, 'REPORT'>,
    reason: string | null,
    moderatorId: string,
    now = new Date(),
  ): Promise<{ status: string }> {
    return this.applyModeration(reviewId, action, reason, moderatorId, now);
  }

  private async applyModeration(
    reviewId: string,
    action: ModerationAction,
    reason: string | null,
    moderatorId: string | null,
    now: Date,
  ): Promise<{ status: string }> {
    const [existing] = await this.db
      .select({ id: reviews.id, status: reviews.status, operatorId: reviews.operatorId })
      .from(reviews)
      .where(eq(reviews.id, reviewId))
      .limit(1);

    if (!existing) throw ApiException.notFound('Review');

    const outcome = moderate(existing.status as ReviewStatus, action, reason);

    await this.db
      .update(reviews)
      .set({
        status: outcome.status,
        moderationReason: outcome.reason,
        ...(moderatorId ? { moderatedBy: moderatorId, moderatedAt: now } : {}),
      })
      .where(eq(reviews.id, reviewId));

    // The average changed: a rejected review stops counting, an upheld one
    // starts again.
    await this.refreshOperatorStanding(existing.operatorId, now).catch(() => undefined);

    return { status: outcome.status };
  }

  /**
   * EF-252. One reply, and only from the operator concerned.
   *
   * Scoped inside the WHERE clause rather than checked afterwards: a check that
   * can be forgotten is a check that lets one operator answer another's
   * reviews.
   */
  async reply(
    reviewId: string,
    operatorId: string,
    text: string,
    now = new Date(),
  ): Promise<{ replied: true }> {
    const updated = await this.db
      .update(reviews)
      .set({ operatorReply: text, operatorRepliedAt: now })
      .where(and(eq(reviews.id, reviewId), eq(reviews.operatorId, operatorId)))
      .returning({ id: reviews.id });

    if (updated.length === 0) throw ApiException.notFound('Review');

    return { replied: true };
  }

  private async load(condition: ReturnType<typeof eq>): Promise<Review[]> {
    const rows = await this.db
      .select({
        id: reviews.id,
        rating: reviews.rating,
        status: reviews.status,
        submittedAt: reviews.submittedAt,
        valueForMoney: reviews.ratingValueForMoney,
        guide: reviews.ratingGuide,
        organisation: reviews.ratingOrganisation,
        accuracy: reviews.ratingAccuracy,
      })
      .from(reviews)
      .where(condition);

    return rows.map((row) => ({
      id: row.id,
      rating: row.rating,
      status: row.status as ReviewStatus,
      submittedAt: row.submittedAt,
      // Present only when the traveller filled all four; a partial set would
      // make one criterion's average rest on a different population from
      // another's, which is worse than showing none.
      ...(row.valueForMoney !== null &&
      row.guide !== null &&
      row.organisation !== null &&
      row.accuracy !== null
        ? {
            detailed: {
              valueForMoney: row.valueForMoney,
              guide: row.guide,
              organisation: row.organisation,
              accuracy: row.accuracy,
            },
          }
        : {}),
    }));
  }
}
