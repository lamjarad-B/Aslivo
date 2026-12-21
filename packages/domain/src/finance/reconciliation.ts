/**
 * Daily financial reconciliation.
 *
 * Acceptance criterion 9 requires a typical day to reconcile automatically to
 * zero discrepancy. That is not a reporting nicety: the ledger is append-only,
 * so an error written today cannot be corrected tomorrow — only offset by a
 * further entry that someone must first notice is needed.
 *
 * Reconciliation is therefore the mechanism that makes an append-only ledger
 * survivable. It compares three views of the same day that are produced
 * independently — what was sold, what was collected, what the ledger says — and
 * a disagreement between any two is a defect to investigate, not a number to
 * adjust.
 */

export type DiscrepancyKind =
  /** Bookings sold do not sum to what the ledger recorded as sales. */
  | 'SALES_VS_LEDGER'
  /** Money collected does not match what was sold. */
  | 'COLLECTED_VS_SALES'
  /** Commission recorded differs from commission recomputed from the rates. */
  | 'COMMISSION_MISMATCH'
  /** Operator share plus commission does not equal the gross. */
  | 'SPLIT_DOES_NOT_BALANCE'
  /** Cash taken on site that no operator has been debited for. */
  | 'CASH_NOT_OFFSET'
  | 'REFUND_MISMATCH';

export interface Discrepancy {
  kind: DiscrepancyKind;
  /** Signed, in centimes: expected minus observed. */
  deltaCents: number;
  detail: string;
}

export interface DayTotals {
  scheduledRefundCents?: number;
  executedRefundCents?: number;
  /**
   * Gross of every booking confirmed that day.
   *
   * Every one of them, including any later cancelled. A booking that was
   * confirmed did produce its ledger entries, and the ledger is append-only —
   * so dropping it here while its SALE entry stays makes the day fail to
   * balance by exactly the amount that was, in fact, correctly recorded.
   * Cancellation is a separate movement, with entries of its own.
   */
  bookingsGrossCents: number;
  bookingsCommissionCents: number;
  bookingsHotelCommissionCents: number;
  bookingsOperatorCents: number;
  /**
   * The promotional discount attributed to those bookings.
   *
   * The gap between what the operator sold and what the traveller paid. The
   * platform absorbs it, so it never reduces the operator's side — but it does
   * reduce what came in, and without it every discounted day looks short by
   * exactly the campaign.
   */
  bookingsDiscountCents: number;

  /**
   * Ledger entries written that day, by type.
   *
   * Each is **one side** of the double entry, not the sum of both. A commission
   * writes two rows of the same amount — a debit against the operator and a
   * credit to the platform — so summing the type without picking a side doubles
   * every figure and guarantees a mismatch on every day that has any sales at
   * all. Which side is chosen matters less than choosing one; these are the
   * receiving side throughout.
   */
  ledgerSaleCents: number;
  ledgerCommissionCents: number;
  ledgerRebateCents: number;
  /**
   * Refunds paid out that day. Reported, and deliberately **not** part of any
   * equation below — see `COLLECTED_VS_SALES`.
   */
  ledgerRefundCents: number;
  /** Cash the operator collected on site, debited back so the payout nets it. */
  ledgerCashOffsetCents: number;

  /** Payments captured that day, by settlement route. */
  collectedOnlineCents: number;
  collectedCashCents: number;
  collectedFolioCents: number;
}

export interface ReconciliationResult {
  balanced: boolean;
  discrepancies: Discrepancy[];
}

/**
 * Compares the day three ways.
 *
 * Every check is expressed as an equation that must hold exactly. Tolerances
 * are deliberately absent: money is held in integer centimes precisely so that
 * "close enough" never arises, and a one-centime drift is the visible end of a
 * rounding bug that will grow.
 */
export function reconcileDay(totals: DayTotals): ReconciliationResult {
  const discrepancies: Discrepancy[] = [];

  const add = (kind: DiscrepancyKind, deltaCents: number, detail: string): void => {
    if (deltaCents !== 0) discrepancies.push({ kind, deltaCents, detail });
  };

  // 1. What was sold must equal what the ledger recorded as sales.
  //
  // The ledger credits the operator the full agreed amount and debits the
  // commission separately, so the SALE total is the gross, not the net.
  add(
    'SALES_VS_LEDGER',
    totals.bookingsGrossCents - totals.ledgerSaleCents,
    `bookings ${totals.bookingsGrossCents} vs ledger SALE ${totals.ledgerSaleCents}`,
  );

  // 2. Commission recorded on the bookings must equal commission in the ledger.
  add(
    'COMMISSION_MISMATCH',
    totals.bookingsCommissionCents - totals.ledgerCommissionCents,
    `bookings ${totals.bookingsCommissionCents} vs ledger COMMISSION ${totals.ledgerCommissionCents}`,
  );

  // 3. The split must be exact.
  //
  // Operator share plus platform commission is the gross. The hotel rebate
  // comes *out of* the commission, so it must not be added again here — doing
  // so is the mistake that would make every concierge booking look short.
  add(
    'SPLIT_DOES_NOT_BALANCE',
    totals.bookingsGrossCents - (totals.bookingsOperatorCents + totals.bookingsCommissionCents),
    `gross ${totals.bookingsGrossCents} vs operator ${totals.bookingsOperatorCents} + commission ${totals.bookingsCommissionCents}`,
  );

  // 4. What was collected must equal what was sold, less what was discounted.
  //
  // A folio charge is collected from the guest by the establishment, so it
  // counts as collected here even though the platform has not yet been paid —
  // the receivable is settled in the hotel's own statement, not in this check.
  //
  // Refunds are deliberately absent from this equation, and that is a
  // correction rather than an omission. Subtracting them was only ever right
  // for a booking refunded on the same day it was confirmed; a refund paid on
  // any later day appears here with no sale and no collection beside it, and
  // unbalanced the day by its own amount. Both totals are now measured over the
  // same population — the bookings confirmed that day — so a cancellation
  // simply belongs to the day it happens on, where its own entries record it.
  const collected =
    totals.collectedOnlineCents + totals.collectedCashCents + totals.collectedFolioCents;

  const owed = totals.bookingsGrossCents - totals.bookingsDiscountCents;

  add(
    'COLLECTED_VS_SALES',
    owed - collected,
    `sold ${totals.bookingsGrossCents} less discount ${totals.bookingsDiscountCents} vs collected ${collected}`,
  );

  // 5. Cash taken on site is money the operator already holds.
  //
  // Acceptance criterion 11: it must be offset automatically, by debiting the
  // operator for what they collected rather than invoicing them later. The
  // operator was credited the gross as a sale and physically holds the gross,
  // so the offset is the gross too — which leaves them owing exactly the
  // commission, and the next payout nets it off.
  //
  // Compared against the CASH_OFFSET total specifically. Checking any other
  // entry type here would pass on a day that happens to have a hotel rebate
  // and no offset at all, which is precisely the day an operator quietly keeps
  // money the platform is owed.
  add(
    'CASH_NOT_OFFSET',
    totals.collectedCashCents - totals.ledgerCashOffsetCents,
    `cash ${totals.collectedCashCents} collected on site vs offset ${totals.ledgerCashOffsetCents}`,
  );

  add(
    'REFUND_MISMATCH',
    (totals.scheduledRefundCents ?? 0) - (totals.executedRefundCents ?? 0),
    'Remboursements décidés ce jour et pas encore exécutés',
  );
  return { balanced: discrepancies.length === 0, discrepancies };
}

/**
 * What the platform is owed for a booking settled in cash on site.
 *
 * The operator took the full amount from the traveller, so the platform's
 * commission is a debt rather than a deduction. Offsetting it against the next
 * payout is what makes acceptance criterion 11 hold without anyone raising an
 * invoice.
 */
export function cashOffsetCents(booking: {
  grossAmountCents: number;
  commissionCents: number;
}): number {
  // The whole commission, not a share of it: the operator collected the gross,
  // so nothing has been withheld yet.
  return booking.commissionCents;
}

/**
 * Whether a payout batch may be released.
 *
 * Deliberately conservative. Releasing a payout for a service that did not run
 * takes money the platform cannot get back, and the operator relationship is
 * worth more than a day's delay.
 */
export interface PayoutCandidate {
  bookingId: string;
  operatorAmountCents: number;
  /** Set by the scan: the proof the service actually happened. */
  executedAt: Date | null;
  status: 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'NO_SHOW' | 'CANCELLED';
  /** An open dispute freezes the amount until it is resolved. */
  hasOpenDispute: boolean;
  /**
   * The booking was already settled and this is what moved since: a dispute
   * refund borne by the operator, a late manual refund. The service ran and
   * was paid, so status and hold period no longer apply; only an open dispute
   * still freezes it.
   */
  isAdjustment?: boolean;
}

export type PayoutExclusion = 'NOT_EXECUTED' | 'CANCELLED' | 'DISPUTED' | 'WITHIN_HOLD_PERIOD';

export interface PayoutDecision {
  eligible: PayoutCandidate[];
  excluded: { bookingId: string; reason: PayoutExclusion }[];
  totalCents: number;
}

/**
 * Days between execution and payout eligibility.
 *
 * Covers the window in which a traveller realistically complains — a service
 * that did not match its description is reported within a day or two, not a
 * month. Paying out immediately would mean clawing money back from an operator
 * who has already spent it.
 */
export const PAYOUT_HOLD_DAYS = 3;

export function selectPayable(candidates: PayoutCandidate[], now: Date): PayoutDecision {
  const eligible: PayoutCandidate[] = [];
  const excluded: { bookingId: string; reason: PayoutExclusion }[] = [];

  for (const candidate of candidates) {
    if (candidate.status === 'CANCELLED' && !candidate.isAdjustment) {
      excluded.push({ bookingId: candidate.bookingId, reason: 'CANCELLED' });
      continue;
    }

    if (candidate.hasOpenDispute) {
      excluded.push({ bookingId: candidate.bookingId, reason: 'DISPUTED' });
      continue;
    }

    if (candidate.isAdjustment) {
      eligible.push(candidate);
      continue;
    }

    // No scan, no payout. The scan is the only evidence the service ran, and a
    // no-show is not an execution however the operator records it.
    if (!candidate.executedAt || candidate.status !== 'EXECUTED') {
      excluded.push({ bookingId: candidate.bookingId, reason: 'NOT_EXECUTED' });
      continue;
    }

    const heldUntil = candidate.executedAt.getTime() + PAYOUT_HOLD_DAYS * 86_400_000;
    if (now.getTime() < heldUntil) {
      excluded.push({ bookingId: candidate.bookingId, reason: 'WITHIN_HOLD_PERIOD' });
      continue;
    }

    eligible.push(candidate);
  }

  return {
    eligible,
    excluded,
    totalCents: eligible.reduce((sum, candidate) => sum + candidate.operatorAmountCents, 0),
  };
}

/**
 * Maps a stored `booking_status` onto the four values `selectPayable` reasons
 * about.
 *
 * `booking_status` distinguishes *who* cancelled and why — four separate
 * cancelled values — because the refund policy needs that. The payout rule
 * does not: cancelled is cancelled. A plain cast would let a value such as
 * `CANCELLED_OPERATOR` reach `selectPayable` unrecognised; the booking would
 * still be withheld, but reported as merely "not executed" rather than
 * cancelled, which is a different — and false — reason to give an operator
 * asking why they were not paid.
 */
export function payoutCandidateStatus(
  stored: string,
): 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'NO_SHOW' | 'CANCELLED' {
  if (stored.startsWith('CANCELLED') || stored === 'REFUNDED') return 'CANCELLED';

  switch (stored) {
    case 'CONFIRMED':
    case 'EXECUTED':
    case 'NO_SHOW':
      return stored;
    default:
      return 'PENDING';
  }
}

/**
 * Cost per booking for a marketing channel, in centimes.
 *
 * Supports the budget discipline rule from the marketing plan: a channel above
 * 34 MAD per booking is stopped, measured weekly. Returns null rather than
 * Infinity for a channel with no bookings — "we spent money and got nothing" is
 * a real state that a chart must be able to show, and Infinity is not a number
 * anything downstream can format.
 */
export function costPerBookingCents(spendCents: number, bookings: number): number | null {
  if (bookings <= 0) return null;

  return Math.round(spendCents / bookings);
}

/** 34 MAD, the threshold at which the marketing plan stops a channel. */
export const CHANNEL_COST_CEILING_CENTS = 3_400;

export function channelExceedsCeiling(spendCents: number, bookings: number): boolean {
  const cost = costPerBookingCents(spendCents, bookings);

  // A channel that produced nothing at all has not proven itself cheap; any
  // spend with zero bookings is over the ceiling by definition.
  if (cost === null) return spendCents > 0;

  return cost > CHANNEL_COST_CEILING_CENTS;
}
