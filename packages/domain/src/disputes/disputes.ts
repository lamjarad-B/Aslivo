/**
 * Disputes and incidents.
 *
 * Two different things, deliberately kept apart.
 *
 * An **incident** is reported while the service is running or just after: the
 * vehicle broke down, someone was hurt, the guide never arrived. It is
 * information, and its value is entirely in arriving quickly — a report that
 * waits for a workflow is a report that arrives after the day is lost.
 *
 * A **dispute** is a claim about money. Someone wants a refund, or refuses to
 * pay, and the platform has to decide. It freezes the operator's payout for the
 * booking until it is resolved, which is why it has a deadline and a defined set
 * of outcomes rather than a free-form thread.
 *
 * An incident can become a dispute. A dispute never becomes an incident.
 */

// -----------------------------------------------------------------------------
// Incidents (EF-187)
// -----------------------------------------------------------------------------

export type IncidentSeverity =
  /** Noted, no action expected. */
  | 'MINOR'
  /** Someone should look today. */
  | 'MAJOR'
  /** Injury, or anyone's safety. Escalates immediately. */
  | 'CRITICAL';

export type IncidentReporter = 'OPERATOR' | 'CUSTOMER' | 'HOTEL' | 'ADMIN';

/**
 * Whether an incident goes straight to a human.
 *
 * Critical always, whoever reported it: an injury is not something to triage in
 * the morning. Major escalates when a traveller reports it, and not when the
 * operator does — an operator reporting their own problem is usually telling us
 * they have handled it, while a traveller reporting one is telling us nobody
 * has.
 *
 * That asymmetry is intentional and worth stating: it means an operator is
 * never penalised for candour, which is what keeps them reporting at all.
 */
export function escalatesImmediately(
  severity: IncidentSeverity,
  reporter: IncidentReporter,
): boolean {
  if (severity === 'CRITICAL') return true;

  return severity === 'MAJOR' && reporter !== 'OPERATOR';
}

// -----------------------------------------------------------------------------
// Disputes (EF-272)
// -----------------------------------------------------------------------------

export type DisputeReason =
  | 'SERVICE_NOT_DELIVERED'
  | 'NOT_AS_DESCRIBED'
  | 'SAFETY'
  | 'OPERATOR_NO_SHOW'
  | 'CUSTOMER_NO_SHOW'
  | 'BILLING'
  | 'OTHER';

export type DisputeStatus =
  /** Opened, nobody has picked it up. */
  | 'OPEN'
  /** Someone is on it. */
  | 'IN_REVIEW'
  /** Waiting on the operator or the traveller for something. */
  | 'AWAITING_EVIDENCE'
  | 'RESOLVED'
  /** Closed without a decision — withdrawn, or duplicated. */
  | 'CLOSED';

export type DisputeOutcome =
  | 'REFUND_FULL'
  | 'REFUND_PARTIAL'
  | 'NO_REFUND'
  /** Paid by the platform rather than charged to the operator. */
  | 'GOODWILL'
  | 'WITHDRAWN';

/** A dispute is settled once it carries one of these. */
export const TERMINAL_STATUSES: readonly DisputeStatus[] = ['RESOLVED', 'CLOSED'];

export function isOpen(status: DisputeStatus): boolean {
  return !TERMINAL_STATUSES.includes(status);
}

/**
 * How long the platform has to resolve one, in days.
 *
 * Five. The traveller is usually still in the country, and a decision that
 * arrives after they fly home is a decision they will contest with their bank
 * instead — which costs the chargeback fee, the operator's confidence, and the
 * chance to fix anything.
 */
export const RESOLUTION_TARGET_DAYS = 5;

/** Safety claims are looked at the same day, whatever else is queued. */
export const SAFETY_RESOLUTION_TARGET_DAYS = 1;

export function resolutionDueAt(openedAt: Date, reason: DisputeReason): Date {
  const days = reason === 'SAFETY' ? SAFETY_RESOLUTION_TARGET_DAYS : RESOLUTION_TARGET_DAYS;

  return new Date(openedAt.getTime() + days * 86_400_000);
}

export function isOverdue(
  dispute: { status: DisputeStatus; openedAt: Date; reason: DisputeReason },
  now: Date,
): boolean {
  if (!isOpen(dispute.status)) return false;

  return now > resolutionDueAt(dispute.openedAt, dispute.reason);
}

/**
 * Which state changes are permitted.
 *
 * Written as a table rather than as conditions scattered through a service. The
 * one that matters: nothing leaves RESOLVED. A dispute reopened after a refund
 * was paid is a second refund waiting to happen, and the ledger is append-only —
 * the money cannot be un-sent. A new claim is a new dispute, linked to the old
 * one.
 */
const TRANSITIONS: Record<DisputeStatus, readonly DisputeStatus[]> = {
  OPEN: ['IN_REVIEW', 'AWAITING_EVIDENCE', 'RESOLVED', 'CLOSED'],
  IN_REVIEW: ['AWAITING_EVIDENCE', 'RESOLVED', 'CLOSED'],
  AWAITING_EVIDENCE: ['IN_REVIEW', 'RESOLVED', 'CLOSED'],
  RESOLVED: [],
  CLOSED: [],
};

export function canTransitionDispute(from: DisputeStatus, to: DisputeStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface ResolutionInput {
  status: DisputeStatus;
  outcome: DisputeOutcome;
  /** Required, and checked, whenever money moves. */
  refundCents: number;
  bookingGrossCents: number;
}

export type ResolutionRefusal =
  | 'ALREADY_SETTLED'
  | 'REFUND_REQUIRED'
  | 'REFUND_NOT_ALLOWED'
  | 'REFUND_EXCEEDS_BOOKING'
  | 'PARTIAL_MUST_BE_PARTIAL';

/**
 * Whether a resolution is coherent.
 *
 * Every check here is about money leaving. A refund larger than the booking, a
 * "full refund" that refunds nothing, a "partial" that refunds everything —
 * each is a plausible slip in a back-office form, and each produces a ledger
 * entry that cannot be corrected, only offset by another one somebody first has
 * to notice.
 */
export function validateResolution(
  input: ResolutionInput,
): { valid: true } | { valid: false; reason: ResolutionRefusal } {
  if (!isOpen(input.status)) return { valid: false, reason: 'ALREADY_SETTLED' };

  const { outcome, refundCents, bookingGrossCents } = input;

  if (refundCents < 0 || refundCents > bookingGrossCents) {
    return { valid: false, reason: 'REFUND_EXCEEDS_BOOKING' };
  }

  switch (outcome) {
    case 'REFUND_FULL':
      return refundCents === bookingGrossCents
        ? { valid: true }
        : { valid: false, reason: 'REFUND_REQUIRED' };

    case 'REFUND_PARTIAL':
      // Strictly between nothing and everything, or it is one of the other two
      // outcomes wearing the wrong label — and the label is what the operator
      // and the traveller are told.
      return refundCents > 0 && refundCents < bookingGrossCents
        ? { valid: true }
        : { valid: false, reason: 'PARTIAL_MUST_BE_PARTIAL' };

    case 'GOODWILL':
      return refundCents > 0 ? { valid: true } : { valid: false, reason: 'REFUND_REQUIRED' };

    case 'NO_REFUND':
    case 'WITHDRAWN':
      return refundCents === 0 ? { valid: true } : { valid: false, reason: 'REFUND_NOT_ALLOWED' };
  }
}

/**
 * Who bears a resolution.
 *
 * The operator, unless the platform chose to. A goodwill gesture is a platform
 * decision — a marketing cost — and charging it to an operator who did nothing
 * wrong is how operators stop trusting the platform. Operator trust is the
 * asset the whole model rests on, and it is spent in exactly these moments.
 */
export function refundBorneBy(outcome: DisputeOutcome): 'OPERATOR' | 'PLATFORM' | 'NOBODY' {
  switch (outcome) {
    case 'GOODWILL':
      return 'PLATFORM';
    case 'REFUND_FULL':
    case 'REFUND_PARTIAL':
      return 'OPERATOR';
    case 'NO_REFUND':
    case 'WITHDRAWN':
      return 'NOBODY';
  }
}

// -----------------------------------------------------------------------------
// Operator history
// -----------------------------------------------------------------------------

export interface DisputeStats {
  total: number;
  open: number;
  overdue: number;
  /** Disputes per hundred bookings, rounded to one decimal. */
  ratePerHundredBookings: number | null;
  refundedCents: number;
}

/**
 * An operator's dispute record.
 *
 * The rate is per hundred bookings, not a raw count: an operator running two
 * hundred departures a month will have more disputes than one running ten, and
 * ranking them by count would punish the busy one for being busy.
 */
export function summariseDisputes(
  disputes: { status: DisputeStatus; openedAt: Date; reason: DisputeReason; refundCents: number }[],
  bookingCount: number,
  now: Date,
): DisputeStats {
  const open = disputes.filter((dispute) => isOpen(dispute.status));

  return {
    total: disputes.length,
    open: open.length,
    overdue: open.filter((dispute) => isOverdue(dispute, now)).length,
    // Null rather than zero for an operator with no bookings: "no disputes per
    // hundred bookings" and "no bookings" are different facts, and only one of
    // them is reassuring.
    ratePerHundredBookings:
      bookingCount > 0 ? Math.round((disputes.length / bookingCount) * 1000) / 10 : null,
    refundedCents: disputes.reduce((sum, dispute) => sum + dispute.refundCents, 0),
  };
}
