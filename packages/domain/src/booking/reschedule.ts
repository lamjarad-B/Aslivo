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

  /** What the traveller still has paid: after the discount and any refund. */
  paidCents: number;
  /** What the target departure costs today, for the same party, at list price. */
  targetPriceCents: number;
  /**
   * The promotion the traveller got on this booking. It stays theirs on the
   * new date: comparing a discounted payment with a list price would refuse
   * every move of a discounted booking, even to a departure at the same price.
   */
  discountCents?: number;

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
  const targetDueCents = Math.max(0, request.targetPriceCents - (request.discountCents ?? 0));
  if (targetDueCents > request.paidCents) {
    return { allowed: false, reason: 'PRICE_INCREASED' };
  }

  // A cheaper date refunds the difference. Keeping it would mean the platform
  // profits from the traveller's inconvenience, which is not a trade anyone
  // agreed to.
  const refundCents = request.paidCents - targetDueCents;

  return {
    allowed: true,
    refundCents,
    free: hoursBefore >= request.policy.freeUntilHoursBefore,
  };
}

/**
 * Whether a booking may still be moved at all, before any target is chosen.
 *
 * The half of `evaluateReschedule` that does not need a destination: status,
 * moves already used, and the cutoff against the current departure. It exists
 * so the voucher can say "change your date" only when that is true, instead of
 * offering a control that collects a choice and then refuses it — which is the
 * shape of every booking flow travellers complain about.
 *
 * The checks are the same, in the same order, and read the same two constants.
 * They are duplicated here rather than factored out of `evaluateReschedule`,
 * deliberately: that function must stay the authority a move is decided by,
 * and inverting the dependency would make the answer a screen renders and the
 * answer the database acts on the same call, one of which runs minutes before
 * the other.
 */
export function selfServiceRescheduleOffer(
  booking: {
    status: RescheduleRequest['status'];
    movesUsed: number;
    currentStartsAt: Date;
  },
  now: Date,
): { offered: true } | { offered: false; reason: RescheduleRefusal } {
  if (booking.status === 'EXECUTED' || booking.status === 'NO_SHOW') {
    return { offered: false, reason: 'ALREADY_EXECUTED' };
  }

  if (booking.status !== 'CONFIRMED') {
    return { offered: false, reason: 'NOT_CONFIRMED' };
  }

  if (booking.currentStartsAt.getTime() <= now.getTime()) {
    return { offered: false, reason: 'DEPARTED' };
  }

  if ((booking.currentStartsAt.getTime() - now.getTime()) / MS_PER_HOUR < RESCHEDULE_CUTOFF_HOURS) {
    return { offered: false, reason: 'TOO_LATE' };
  }

  if (booking.movesUsed >= MAX_SELF_SERVICE_MOVES) {
    return { offered: false, reason: 'LIMIT_REACHED' };
  }

  return { offered: true };
}
