/**
 * Reviews and reputation.
 *
 * A review system decides which operators eat. Getting it wrong is not a
 * display bug: an average that punishes an operator for a bad month two years
 * ago, or one that lets a declining operator coast on old praise, moves real
 * money away from people who earned it. So every rule here is explicit, and the
 * ones that sanction an operator are checked at their exact boundary.
 *
 * Two constraints shape everything below.
 *
 * **Only a delivered service can be reviewed** (EF-250). The proof is the scan,
 * not the booking: a booking says money changed hands, a scan says the traveller
 * stood at the meeting point. Without that, a competitor buys a seat, never
 * turns up, and leaves one star.
 *
 * **No review is ever deleted at an operator's request** (RG-251). Moderation
 * can refuse a review that breaks the rules, with a recorded reason; nothing can
 * make an inconvenient one disappear. A catalogue where operators curate their
 * own reviews is worth nothing to a traveller, and travellers are why operators
 * are here.
 */

export type ReviewStatus =
  /** Visible, and counted. */
  | 'PUBLISHED'
  /** Reported, awaiting a moderator. Not counted while in doubt. */
  | 'PENDING'
  /** Refused by moderation, with a reason. Kept, never counted. */
  | 'REJECTED';

/** The four things a traveller is asked about, beyond the overall mark. */
export interface DetailedRatings {
  valueForMoney: number;
  guide: number;
  organisation: number;
  /** Did the experience match what the listing promised. */
  accuracy: number;
}

export interface Review {
  id: string;
  /** 1 to 5, integer. */
  rating: number;
  detailed?: DetailedRatings;
  status: ReviewStatus;
  /** When the traveller submitted it — not when the service ran. */
  submittedAt: Date;
}

// -----------------------------------------------------------------------------
// Eligibility (EF-250)
// -----------------------------------------------------------------------------

export type ReviewRefusal =
  'NOT_EXECUTED' | 'NOT_SCANNED' | 'ALREADY_REVIEWED' | 'WINDOW_CLOSED' | 'TOO_EARLY';

export interface ReviewEligibilityInput {
  bookingStatus: string;
  /** The scan. This, and nothing else, proves the traveller was there. */
  scannedAt: Date | null;
  /** When the departure was scheduled. */
  startsAt: Date;
  alreadyReviewed: boolean;
}

/**
 * How long a traveller has to write.
 *
 * Ninety days. Long enough for someone who got home and forgot, short enough
 * that the review still describes the experience as it was — an operator who
 * changed guides six months ago should not receive a first review about the old
 * one.
 */
export const REVIEW_WINDOW_DAYS = 90;

/**
 * Whether this booking may be reviewed now.
 *
 * Returns the reason rather than a boolean: a traveller told only "you cannot
 * review this" writes to support, and the answer is nearly always "your guide
 * has not scanned you in yet".
 */
export function canReview(
  input: ReviewEligibilityInput,
  now: Date,
): { allowed: true } | { allowed: false; reason: ReviewRefusal } {
  if (input.alreadyReviewed) return { allowed: false, reason: 'ALREADY_REVIEWED' };

  // The scan is checked before the status. A booking can be marked EXECUTED by
  // an operator; only a scan is evidence, and this is the check that stops an
  // operator manufacturing eligibility for reviews they then solicit.
  if (!input.scannedAt) return { allowed: false, reason: 'NOT_SCANNED' };

  if (input.bookingStatus !== 'EXECUTED') return { allowed: false, reason: 'NOT_EXECUTED' };

  // Nothing to say about an experience that has not happened. A scan can land
  // up to four hours early, so the departure time is the gate, not the scan.
  if (now < input.startsAt) return { allowed: false, reason: 'TOO_EARLY' };

  const closesAt = input.startsAt.getTime() + REVIEW_WINDOW_DAYS * 86_400_000;
  if (now.getTime() > closesAt) return { allowed: false, reason: 'WINDOW_CLOSED' };

  return { allowed: true };
}

// -----------------------------------------------------------------------------
// The average (EF-251)
// -----------------------------------------------------------------------------

/**
 * How fast an old review loses its say, in days.
 *
 * A review's weight halves every 180 days. The number is a judgement, and the
 * two ways of getting it wrong are not symmetric: too short and a quiet month
 * lets three reviews decide an operator's livelihood; too long and an operator
 * who has genuinely declined keeps trading on last year.
 *
 * Six months puts the current season firmly in charge while the same season a
 * year ago still carries a quarter of its original weight — which matters,
 * because Moroccan tourism is strongly seasonal and comparing August to
 * February compares different businesses.
 */
export const RATING_HALF_LIFE_DAYS = 180;

export interface RatingSummary {
  /** Recency-weighted, rounded to two decimals. Null when nothing counts. */
  average: number | null;
  /**
   * How many reviews are behind it — the **real** count, never the weighted
   * sum. Showing a traveller "43.2 reviews" is nonsense, and `reviewCount` in
   * structured data must be an honest integer or the markup is a lie.
   */
  count: number;
  /** Per-criterion averages, weighted the same way. */
  detailed: Partial<Record<keyof DetailedRatings, number>>;
}

function weightOf(review: Review, now: Date): number {
  const ageDays = (now.getTime() - review.submittedAt.getTime()) / 86_400_000;

  // Clamped at zero: a clock skew that puts a review slightly in the future
  // must not hand it more weight than a review written this morning.
  return Math.pow(0.5, Math.max(ageDays, 0) / RATING_HALF_LIFE_DAYS);
}

/** Only published reviews count. A reported one is in doubt; a refused one is out. */
function counted(reviews: Review[]): Review[] {
  return reviews.filter((review) => review.status === 'PUBLISHED');
}

export function summarise(reviews: Review[], now: Date): RatingSummary {
  const published = counted(reviews);

  if (published.length === 0) return { average: null, count: 0, detailed: {} };

  let weightTotal = 0;
  let ratingTotal = 0;
  const detailedTotals = new Map<keyof DetailedRatings, { weight: number; total: number }>();

  for (const review of published) {
    const weight = weightOf(review, now);
    weightTotal += weight;
    ratingTotal += weight * review.rating;

    if (!review.detailed) continue;

    for (const [key, value] of Object.entries(review.detailed) as [
      keyof DetailedRatings,
      number,
    ][]) {
      const bucket = detailedTotals.get(key) ?? { weight: 0, total: 0 };
      bucket.weight += weight;
      bucket.total += weight * value;
      detailedTotals.set(key, bucket);
    }
  }

  // Every weight underflowed to zero: possible only for reviews thousands of
  // days old. Falling through would divide by zero and publish NaN as a rating.
  if (weightTotal === 0) return { average: null, count: published.length, detailed: {} };

  const detailed: Partial<Record<keyof DetailedRatings, number>> = {};
  for (const [key, bucket] of detailedTotals) {
    if (bucket.weight > 0) detailed[key] = round2(bucket.total / bucket.weight);
  }

  return {
    average: round2(ratingTotal / weightTotal),
    count: published.length,
    detailed,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// -----------------------------------------------------------------------------
// Sanctions (RG-250)
// -----------------------------------------------------------------------------

export type ReputationStandard =
  /** Normal: eligible for promotion and listed. */
  | 'GOOD'
  /** Below 3.8: still listed, no longer promoted. */
  | 'NOT_PROMOTED'
  /** Below 3.5: taken out of the catalogue. */
  | 'DELISTED';

/** Below this, an operator stops being promoted. */
export const PROMOTION_FLOOR = 3.8;
/** Below this, an operator leaves the catalogue. */
export const LISTING_FLOOR = 3.5;

/**
 * How many reviews before a sanction applies.
 *
 * Twenty. Three bad reviews are a bad week; twenty is a pattern. Sanctioning on
 * a handful would let a competitor or one disappointed group end a business, and
 * an operator has no way to appeal an average.
 */
export const SANCTION_MINIMUM_REVIEWS = 20;

/**
 * Where an operator stands, from their summary.
 *
 * Uses the weighted average deliberately: the question is whether they are
 * *currently* good, and an operator who has fixed the problem should recover as
 * the old reviews decay rather than carrying them forever.
 *
 * Both thresholds are strict. An operator at exactly 3.8 keeps their promotion —
 * on a boundary that decides income, the benefit of the doubt goes to the
 * person whose livelihood it is.
 */
export function reputationStandard(summary: RatingSummary): ReputationStandard {
  if (summary.average === null || summary.count < SANCTION_MINIMUM_REVIEWS) return 'GOOD';

  if (summary.average < LISTING_FLOOR) return 'DELISTED';
  if (summary.average < PROMOTION_FLOOR) return 'NOT_PROMOTED';

  return 'GOOD';
}

// -----------------------------------------------------------------------------
// Internal alert (EF-254)
// -----------------------------------------------------------------------------

/** A review at or below this mark counts towards the alert. */
export const POOR_REVIEW_THRESHOLD = 3;
/** Two of them inside this window raise it. */
export const ALERT_WINDOW_DAYS = 30;
export const ALERT_REVIEW_COUNT = 2;

/**
 * Whether the operator needs looking at.
 *
 * Not a sanction — a prompt for someone to call them. Two poor reviews in a
 * month is usually a fixable, specific problem: a guide who stopped turning up,
 * a vehicle that broke. Catching it at two costs a phone call; catching it at
 * the twenty needed for RG-250 costs the operator their promotion and the
 * platform its reputation with the travellers in between.
 *
 * "Under 3/5" is read as three or below. A three-out-of-five is not a happy
 * traveller, and treating it as acceptable is how the alert never fires until
 * the situation is already bad.
 */
export function needsAttention(reviews: Review[], now: Date): boolean {
  const since = now.getTime() - ALERT_WINDOW_DAYS * 86_400_000;

  const poor = counted(reviews).filter(
    (review) =>
      review.rating <= POOR_REVIEW_THRESHOLD &&
      review.submittedAt.getTime() >= since &&
      review.submittedAt.getTime() <= now.getTime(),
  );

  return poor.length >= ALERT_REVIEW_COUNT;
}

// -----------------------------------------------------------------------------
// Moderation (EF-253, EF-301, RG-251)
// -----------------------------------------------------------------------------

export type ModerationAction = 'REPORT' | 'UPHOLD' | 'REJECT';

export interface ModerationOutcome {
  status: ReviewStatus;
  /** Recorded against the decision; a rejection without one is refused. */
  reason: string | null;
}

/**
 * Applies a moderation decision.
 *
 * There is no transition to "deleted", and that is the point of RG-251. The
 * strongest action available is REJECT, which hides the review and stops it
 * counting while keeping the row — so a decision can be reviewed later, by a
 * regulator or by the traveller who wrote it.
 *
 * A rejection requires a reason. Refusing someone's account of their own day out
 * is a real act, and one that cannot be explained afterwards should not be
 * taken.
 */
export function moderate(
  current: ReviewStatus,
  action: ModerationAction,
  reason: string | null,
): ModerationOutcome {
  switch (action) {
    case 'REPORT':
      // Only a published review can be reported. Re-reporting a rejected one
      // would move it backwards into a queue a moderator has already cleared.
      return current === 'PUBLISHED'
        ? { status: 'PENDING', reason }
        : { status: current, reason: null };

    case 'UPHOLD':
      // The report was examined and the review stands. Reachable from PENDING
      // and from REJECTED, because a moderator has to be able to undo their own
      // mistake — the alternative is a wrongly refused review being permanent.
      return { status: 'PUBLISHED', reason: null };

    case 'REJECT':
      if (!reason?.trim()) {
        throw new Error('A rejection must carry a reason (RG-251).');
      }
      return { status: 'REJECTED', reason: reason.trim() };
  }
}
