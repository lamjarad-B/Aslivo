import { describe, expect, it } from 'vitest';
import {
  ALERT_WINDOW_DAYS,
  LISTING_FLOOR,
  PROMOTION_FLOOR,
  RATING_HALF_LIFE_DAYS,
  REVIEW_WINDOW_DAYS,
  SANCTION_MINIMUM_REVIEWS,
  canReview,
  moderate,
  needsAttention,
  reputationStandard,
  summarise,
  type Review,
} from './reviews';

/**
 * These rules decide which operators are promoted and which leave the
 * catalogue, so the boundaries are tested at the boundary rather than near it.
 */

const NOW = new Date('2026-08-29T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: Math.random().toString(36).slice(2),
    rating: 5,
    status: 'PUBLISHED',
    submittedAt: daysAgo(1),
    ...overrides,
  };
}

// -----------------------------------------------------------------------------

describe('review eligibility (EF-250)', () => {
  const executed = {
    bookingStatus: 'EXECUTED',
    scannedAt: daysAgo(2),
    startsAt: daysAgo(2),
    alreadyReviewed: false,
  };

  it('allows a review after a scanned, executed departure', () => {
    expect(canReview(executed, NOW)).toEqual({ allowed: true });
  });

  it('refuses without a scan, whatever the booking says', () => {
    // The scan is the only evidence the traveller was there. A booking marked
    // executed by the operator is the operator's own word, and accepting it
    // would let them manufacture eligibility for reviews they solicit.
    const result = canReview({ ...executed, scannedAt: null }, NOW);

    expect(result).toEqual({ allowed: false, reason: 'NOT_SCANNED' });
  });

  it('reports the missing scan before the booking status', () => {
    // Both are wrong here; the scan is the actionable one. "Your guide has not
    // checked you in" is something a traveller can act on.
    const result = canReview({ ...executed, scannedAt: null, bookingStatus: 'CONFIRMED' }, NOW);

    expect(result).toEqual({ allowed: false, reason: 'NOT_SCANNED' });
  });

  it('refuses a booking that was never executed', () => {
    const result = canReview({ ...executed, bookingStatus: 'NO_SHOW' }, NOW);

    expect(result).toEqual({ allowed: false, reason: 'NOT_EXECUTED' });
  });

  it('refuses before the departure has happened', () => {
    // A scan can land four hours early; there is still nothing to say yet.
    const result = canReview(
      { ...executed, startsAt: new Date(NOW.getTime() + 3_600_000), scannedAt: NOW },
      NOW,
    );

    expect(result).toEqual({ allowed: false, reason: 'TOO_EARLY' });
  });

  it('refuses a second review of the same booking', () => {
    expect(canReview({ ...executed, alreadyReviewed: true }, NOW)).toEqual({
      allowed: false,
      reason: 'ALREADY_REVIEWED',
    });
  });

  it('accepts on the last day of the window', () => {
    const result = canReview({ ...executed, startsAt: daysAgo(REVIEW_WINDOW_DAYS) }, NOW);

    expect(result).toEqual({ allowed: true });
  });

  it('refuses once the window has closed', () => {
    const result = canReview({ ...executed, startsAt: daysAgo(REVIEW_WINDOW_DAYS + 1) }, NOW);

    expect(result).toEqual({ allowed: false, reason: 'WINDOW_CLOSED' });
  });
});

// -----------------------------------------------------------------------------

describe('rating summary (EF-251)', () => {
  it('reports nothing when there is nothing published', () => {
    expect(summarise([], NOW)).toEqual({ average: null, count: 0, detailed: {} });
  });

  it('averages same-day reviews plainly', () => {
    const reviews = [review({ rating: 4 }), review({ rating: 5 })];

    expect(summarise(reviews, NOW).average).toBe(4.5);
  });

  it('counts real reviews, never weighted ones', () => {
    // `reviewCount` in structured data has to be an honest integer. Publishing
    // "43.2 reviews" would be markup that lies.
    const reviews = [
      review({ rating: 5, submittedAt: daysAgo(0) }),
      review({ rating: 5, submittedAt: daysAgo(720) }),
    ];

    expect(summarise(reviews, NOW).count).toBe(2);
  });

  it('halves a review’s say every half-life', () => {
    // One five and one one, the one being exactly one half-life old, so it
    // carries half the weight: (5·1 + 1·0.5) / 1.5 = 3.67.
    const reviews = [
      review({ rating: 5, submittedAt: NOW }),
      review({ rating: 1, submittedAt: daysAgo(RATING_HALF_LIFE_DAYS) }),
    ];

    expect(summarise(reviews, NOW).average).toBe(3.67);
  });

  it('lets an operator recover as old reviews decay', () => {
    // The whole purpose of weighting: a bad patch two years ago must not decide
    // today's standing for someone who has since fixed it.
    const old = Array.from({ length: 10 }, () => review({ rating: 1, submittedAt: daysAgo(720) }));
    const recent = Array.from({ length: 10 }, () => review({ rating: 5, submittedAt: daysAgo(5) }));

    expect(summarise([...old, ...recent], NOW).average).toBeGreaterThan(4.5);
  });

  it('excludes reported and rejected reviews', () => {
    const reviews = [
      review({ rating: 5 }),
      review({ rating: 1, status: 'PENDING' }),
      review({ rating: 1, status: 'REJECTED' }),
    ];

    const summary = summarise(reviews, NOW);

    expect(summary.average).toBe(5);
    expect(summary.count).toBe(1);
  });

  it('never lets a future timestamp outweigh a present one', () => {
    // Clock skew between a client and the server is normal; a review dated
    // tomorrow must not be worth more than one written this morning.
    const skewed = review({ rating: 1, submittedAt: new Date(NOW.getTime() + 86_400_000) });
    const now = review({ rating: 5, submittedAt: NOW });

    expect(summarise([skewed, now], NOW).average).toBe(3);
  });

  it('averages each detailed criterion separately', () => {
    const reviews = [
      review({
        rating: 5,
        detailed: { valueForMoney: 4, guide: 5, organisation: 5, accuracy: 3 },
      }),
      review({
        rating: 5,
        detailed: { valueForMoney: 2, guide: 5, organisation: 3, accuracy: 3 },
      }),
    ];

    expect(summarise(reviews, NOW).detailed).toEqual({
      valueForMoney: 3,
      guide: 5,
      organisation: 4,
      accuracy: 3,
    });
  });

  it('summarises reviews that carry no detail', () => {
    expect(summarise([review({ rating: 4 })], NOW).detailed).toEqual({});
  });

  it('never publishes NaN', () => {
    // Weights underflow to zero for reviews thousands of days old. Dividing by
    // that total would put NaN on a page and in structured data.
    const ancient = [review({ rating: 5, submittedAt: daysAgo(500_000) })];
    const summary = summarise(ancient, NOW);

    expect(summary.average).toBeNull();
    expect(summary.count).toBe(1);
  });
});

// -----------------------------------------------------------------------------

describe('reputation sanctions (RG-250)', () => {
  const summary = (average: number | null, count: number) => ({ average, count, detailed: {} });

  it('leaves an operator alone below the review minimum', () => {
    // Three bad reviews are a bad week. Ending a business on them is not a
    // judgement anyone can appeal.
    expect(reputationStandard(summary(2.0, SANCTION_MINIMUM_REVIEWS - 1))).toBe('GOOD');
  });

  it('applies from exactly the review minimum', () => {
    expect(reputationStandard(summary(2.0, SANCTION_MINIMUM_REVIEWS))).toBe('DELISTED');
  });

  it('keeps the promotion at exactly the floor', () => {
    // Strictly below. On a boundary that decides someone's income, the benefit
    // of the doubt goes to them.
    expect(reputationStandard(summary(PROMOTION_FLOOR, 40))).toBe('GOOD');
  });

  it('removes the promotion just under the floor', () => {
    expect(reputationStandard(summary(3.79, 40))).toBe('NOT_PROMOTED');
  });

  it('keeps the listing at exactly the listing floor', () => {
    expect(reputationStandard(summary(LISTING_FLOOR, 40))).toBe('NOT_PROMOTED');
  });

  it('delists just under the listing floor', () => {
    expect(reputationStandard(summary(3.49, 40))).toBe('DELISTED');
  });

  it('treats an operator with no rating as good standing', () => {
    // No reviews is not evidence of poor service.
    expect(reputationStandard(summary(null, 0))).toBe('GOOD');
  });
});

// -----------------------------------------------------------------------------

describe('internal alert (EF-254)', () => {
  it('stays quiet on a single poor review', () => {
    expect(needsAttention([review({ rating: 2 })], NOW)).toBe(false);
  });

  it('fires on two poor reviews inside the window', () => {
    const reviews = [
      review({ rating: 2, submittedAt: daysAgo(1) }),
      review({ rating: 1, submittedAt: daysAgo(20) }),
    ];

    expect(needsAttention(reviews, NOW)).toBe(true);
  });

  it('counts three out of five as poor', () => {
    // A three is not a happy traveller. Treating it as acceptable is how the
    // alert never fires until the situation is already bad.
    const reviews = [review({ rating: 3 }), review({ rating: 3 })];

    expect(needsAttention(reviews, NOW)).toBe(true);
  });

  it('does not count a four', () => {
    const reviews = [review({ rating: 4 }), review({ rating: 4 })];

    expect(needsAttention(reviews, NOW)).toBe(false);
  });

  it('ignores poor reviews older than the window', () => {
    const reviews = [
      review({ rating: 1, submittedAt: daysAgo(1) }),
      review({ rating: 1, submittedAt: daysAgo(ALERT_WINDOW_DAYS + 1) }),
    ];

    expect(needsAttention(reviews, NOW)).toBe(false);
  });

  it('includes one exactly at the window edge', () => {
    const reviews = [
      review({ rating: 1, submittedAt: daysAgo(1) }),
      review({ rating: 1, submittedAt: daysAgo(ALERT_WINDOW_DAYS) }),
    ];

    expect(needsAttention(reviews, NOW)).toBe(true);
  });

  it('ignores reviews that are not published', () => {
    // A reported review is in doubt, and an alert raised on one a moderator is
    // about to reject sends someone to call an operator for nothing.
    const reviews = [review({ rating: 1 }), review({ rating: 1, status: 'PENDING' })];

    expect(needsAttention(reviews, NOW)).toBe(false);
  });
});

// -----------------------------------------------------------------------------

describe('moderation (EF-253, EF-301, RG-251)', () => {
  it('puts a reported review in the queue', () => {
    expect(moderate('PUBLISHED', 'REPORT', 'insultes')).toEqual({
      status: 'PENDING',
      reason: 'insultes',
    });
  });

  it('refuses to re-queue a review already rejected', () => {
    // A moderator has cleared it. Reporting again must not push it back into a
    // queue as though the decision had not been taken.
    expect(moderate('REJECTED', 'REPORT', 'encore')).toEqual({
      status: 'REJECTED',
      reason: null,
    });
  });

  it('restores a review that was examined and stands', () => {
    expect(moderate('PENDING', 'UPHOLD', null)).toEqual({ status: 'PUBLISHED', reason: null });
  });

  it('lets a moderator undo their own rejection', () => {
    // Without this, a wrongly refused review is permanent — and RG-251 exists
    // precisely because permanence in this system has to cut both ways.
    expect(moderate('REJECTED', 'UPHOLD', null)).toEqual({ status: 'PUBLISHED', reason: null });
  });

  it('refuses a rejection with no reason', () => {
    // Refusing someone's account of their own day out is a real act. One that
    // cannot be explained afterwards should not be taken.
    expect(() => moderate('PENDING', 'REJECT', null)).toThrow(/reason/i);
    expect(() => moderate('PENDING', 'REJECT', '   ')).toThrow(/reason/i);
  });

  it('rejects with a recorded reason', () => {
    expect(moderate('PENDING', 'REJECT', '  propos diffamatoires  ')).toEqual({
      status: 'REJECTED',
      reason: 'propos diffamatoires',
    });
  });

  it('offers no way to delete a review (RG-251)', () => {
    // The strongest available action hides it and stops it counting; the row
    // survives, so the decision can be reviewed later — by a regulator, or by
    // the traveller who wrote it.
    const outcomes = (['REPORT', 'UPHOLD', 'REJECT'] as const).map((action) =>
      moderate('PUBLISHED', action, 'motif'),
    );

    expect(outcomes.map((outcome) => outcome.status)).toEqual(['PENDING', 'PUBLISHED', 'REJECTED']);
  });
});
