/**
 * Cancellation policy.
 *
 * The default is free cancellation up to 24 hours before departure. An operator
 * may make that stricter, never looser without Aslivo's agreement (RG-161):
 * a looser policy is a promise the platform underwrites, and one operator
 * quietly offering "free until departure" would set an expectation every other
 * operator is then judged against.
 */

export interface CancellationPolicy {
  /** Hours before departure up to which cancellation is free. */
  freeUntilHoursBefore: number;
}

export const DEFAULT_POLICY: CancellationPolicy = { freeUntilHoursBefore: 24 };

/** The platform's floor. An operator may require more notice, never less. */
export const PLATFORM_MINIMUM_HOURS = 24;

export type PolicyRejection = 'LOOSER_THAN_PLATFORM_MINIMUM' | 'NEGATIVE_NOTICE';

export type PolicyValidation = { valid: true } | { valid: false; reason: PolicyRejection };

export function validatePolicy(policy: CancellationPolicy): PolicyValidation {
  if (policy.freeUntilHoursBefore < 0) {
    return { valid: false, reason: 'NEGATIVE_NOTICE' };
  }

  if (policy.freeUntilHoursBefore < PLATFORM_MINIMUM_HOURS) {
    return { valid: false, reason: 'LOOSER_THAN_PLATFORM_MINIMUM' };
  }

  return { valid: true };
}

export type CancellationOutcome =
  | { allowed: true; refundCents: number; free: true }
  | { allowed: true; refundCents: number; free: false }
  | { allowed: false; reason: 'ALREADY_EXECUTED' | 'ALREADY_CANCELLED' | 'DEPARTED' };

export interface CancellationRequest {
  status: 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'CANCELLED' | 'NO_SHOW';
  grossAmountCents: number;
  startsAt: Date;
  policy: CancellationPolicy;
}

const MS_PER_HOUR = 3_600_000;

/**
 * Decides what a customer gets back when they cancel.
 *
 * Inside the free window the refund is the full amount — not the amount minus
 * a processing fee. RG-160 says the displayed price is the final price, and a
 * fee that only appears at cancellation is exactly the sort of surprise the
 * rule exists to prevent.
 *
 * Outside the window the refund is zero: the operator has already committed a
 * vehicle and a guide by then. Discretionary gestures are a back-office
 * decision, deliberately not encoded here — a rule would make them expected.
 */
export function evaluateCancellation(request: CancellationRequest, now: Date): CancellationOutcome {
  if (request.status === 'EXECUTED' || request.status === 'NO_SHOW') {
    return { allowed: false, reason: 'ALREADY_EXECUTED' };
  }

  if (request.status === 'CANCELLED') {
    return { allowed: false, reason: 'ALREADY_CANCELLED' };
  }

  if (request.startsAt.getTime() <= now.getTime()) {
    return { allowed: false, reason: 'DEPARTED' };
  }

  const hoursBeforeDeparture = (request.startsAt.getTime() - now.getTime()) / MS_PER_HOUR;

  if (hoursBeforeDeparture >= request.policy.freeUntilHoursBefore) {
    return { allowed: true, refundCents: request.grossAmountCents, free: true };
  }

  return { allowed: true, refundCents: 0, free: false };
}

// -----------------------------------------------------------------------------
// Currency display
// -----------------------------------------------------------------------------

export interface DisplayPrice {
  /** What the customer is charged, always in dirhams. */
  settlementCents: number;
  settlementCurrency: 'MAD';
  /** What the customer sees, in their own currency. */
  displayedCents: number;
  displayedCurrency: string;
  /** The rate used, shown to the customer. */
  rate: number;
  /** The margin applied over the reference rate, in basis points. */
  marginBps: number;
}

/**
 * Converts a dirham price for display.
 *
 * The rate and its margin are both returned so the interface can show them
 * (RG-164). A hidden exchange margin is a fee by another name, and the whole
 * proposition of the platform is that the price shown is the price paid.
 *
 * Rounded up: rounding down would leave the platform short of the settlement
 * amount by a centime on some conversions, and that gap accumulates.
 */
/**
 * How old a reference rate may be and still be shown.
 *
 * Fourteen days. Rates are entered by hand in the back office, so this is the
 * interval within which somebody is expected to look at them; past it the
 * currency stops being offered rather than being converted at a number nobody
 * has checked since. A stale converted price is worse than none at all,
 * because on the page it looks exactly as authoritative as a good one.
 */
export const FX_RATE_MAX_AGE_DAYS = 14;

/** Whether a rate entered at `updatedAt` may still be displayed. */
export function isRateFresh(updatedAt: Date, now: Date): boolean {
  const age = now.getTime() - updatedAt.getTime();

  // A rate stamped in the future is not fresh, it is wrong: a clock skew or a
  // bad import, and either way not something to quote prices from.
  return age >= 0 && age <= FX_RATE_MAX_AGE_DAYS * 86_400_000;
}

export function convertForDisplay(
  settlementCents: number,
  targetCurrency: string,
  referenceRate: number,
  marginBps: number,
): DisplayPrice {
  const effectiveRate = referenceRate * (1 + marginBps / 10_000);

  return {
    settlementCents,
    settlementCurrency: 'MAD',
    displayedCents: Math.ceil(settlementCents * effectiveRate),
    displayedCurrency: targetCurrency,
    rate: effectiveRate,
    marginBps,
  };
}
