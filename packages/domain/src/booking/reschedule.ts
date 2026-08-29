import type { CancellationPolicy } from './cancellation';

/**
 * Changing the date of a booking, without calling anyone (EF-167).
 *
 * The traveller's alternative today is to cancel and rebook. Inside the free
 * window that costs them nothing but risks the new departure filling while they
 * do it; outside it, cancelling forfeits the whole amount. Both outcomes are
 * worse for the platform than moving the booking: an operator would rather run
 * a full departure on Thursday than an empty one on Wednesday and a refund.
 *
 * So the rule is deliberately more generous than cancellation — the same free
 * window, but a move outside it is still allowed once, because a traveller who
 * cannot come on Wednesday will not come on Wednesday whatever the policy says,
 * and a moved booking is revenue the operator keeps.
 */

export type RescheduleRefusal =
  | 'NOT_CONFIRMED'
  | 'ALREADY_EXECUTED'
  | 'DEPARTED'
  | 'SAME_SLOT'
  | 'TARGET_IN_PAST'
  | 'TOO_LATE'
  | 'LIMIT_REACHED'
  | 'PRICE_INCREASED'
  | 'DIFFERENT_EXPERIENCE';

/**
 * How many times a booking may be moved by the traveller.
 *
 * Once. A booking that moves repeatedly holds a seat on every departure it
 * touches and lands on none of them; past the first move the conversation
 * belongs with the operator, who can see their own week.
 */
export const MAX_SELF_SERVICE_MOVES = 1;

/**
 * How late a move is still allowed, in hours before the *original* departure.
 *
 * Two hours, against the twenty-four of the free cancellation window. The
 * operator has already committed a vehicle by then, which is why a refund is
 * refused — but a move costs them nothing and keeps the sale, so refusing it
 * would protect nobody.
 */
export const RESCHEDULE_CUTOFF_HOURS = 2;

export interface RescheduleRequest {
  status: 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'CANCELLED' | 'NO_SHOW';
  /** Moves already made by the traveller on this booking. */
  movesUsed: number;

  currentSlotId: string;
  currentStartsAt: Date;
  currentExperienceId: string;

  targetSlotId: string;
  targetStartsAt: Date;
  targetExperienceId: string;

  paidCents: number;
  /** What the target departure costs today, for the same party. */
  targetPriceCents: number;

  policy: CancellationPolicy;
}

export type RescheduleOutcome =
  | {
      allowed: true;
      /** Positive when the new date is cheaper; refunded, never pocketed. */
      refundCents: number;
      /** True when the move happened inside the free cancellation window. */
      free: boolean;
    }
  | { allowed: false; reason: RescheduleRefusal };

const MS_PER_HOUR = 3_600_000;

export function evaluateReschedule(request: RescheduleRequest, now: Date): RescheduleOutcome {
  if (request.status === 'EXECUTED' || request.status === 'NO_SHOW') {
    return { allowed: false, reason: 'ALREADY_EXECUTED' };
  }

  // A cancelled or unpaid booking has nothing to move. Reported as
  // NOT_CONFIRMED rather than as two near-identical refusals: from the
  // traveller's side both mean "this booking is not live".
  if (request.status !== 'CONFIRMED') {
    return { allowed: false, reason: 'NOT_CONFIRMED' };
  }

  if (request.currentSlotId === request.targetSlotId) {
    return { allowed: false, reason: 'SAME_SLOT' };
  }

  // Moving between experiences is a different booking, not a new date: the
  // operator may differ, and with them the commission channel, the cancellation
  // policy and the payout. Allowing it here would quietly rewrite all three.
  if (request.currentExperienceId !== request.targetExperienceId) {
    return { allowed: false, reason: 'DIFFERENT_EXPERIENCE' };
  }

  if (request.currentStartsAt.getTime() <= now.getTime()) {
    return { allowed: false, reason: 'DEPARTED' };
  }

  if (request.targetStartsAt.getTime() <= now.getTime()) {
    return { allowed: false, reason: 'TARGET_IN_PAST' };
  }

  const hoursBefore = (request.currentStartsAt.getTime() - now.getTime()) / MS_PER_HOUR;
  if (hoursBefore < RESCHEDULE_CUTOFF_HOURS) {
    return { allowed: false, reason: 'TOO_LATE' };
  }

  if (request.movesUsed >= MAX_SELF_SERVICE_MOVES) {
    return { allowed: false, reason: 'LIMIT_REACHED' };
  }

  // No payment top-up flow exists, so a dearer date cannot be settled here.
  // Refused with its own reason rather than silently absorbed: absorbing it
  // would let a traveller book the cheapest date of the year and move to New
  // Year's Eve for nothing, and the operator would carry the difference.
  if (request.targetPriceCents > request.paidCents) {
    return { allowed: false, reason: 'PRICE_INCREASED' };
  }

  // A cheaper date refunds the difference. Keeping it would mean the platform
  // profits from the traveller's inconvenience, which is not a trade anyone
  // agreed to.
  const refundCents = request.paidCents - request.targetPriceCents;

  return {
    allowed: true,
    refundCents,
    free: hoursBefore >= request.policy.freeUntilHoursBefore,
  };
}
