/**
 * Cash collected on site (EF-211b).
 *
 * The Moroccan norm, and absent from every international platform. Treating it
 * as an exception is what forces somebody to chase operators for receipts; this
 * treats it as a settlement route with a control of its own.
 *
 * The ledger already nets the money off the next payout — the `CASH_OFFSET`
 * entry credits the operator the sale and debits what they collected, leaving
 * them owing exactly the commission. But that entry is written when the booking
 * is confirmed, which is to say it records an **expectation**. Whether the money
 * changed hands is a different fact, established later and by something else:
 * the scan at the meeting point.
 *
 * What follows decides, for one collection, whether those two facts agree. The
 * point is that nobody looks at the ones that do.
 */

export type CashOutcome =
  /** Service delivered and the offset is on file. Nothing for anyone to do. */
  | { settled: true }
  /** Something does not add up, and the reason is what a person needs. */
  | { settled: false; reason: CashDiscrepancy; detail: string }
  /** Too early to say. The departure has not happened yet. */
  | { settled: false; reason: 'PENDING'; detail: string };

export type CashDiscrepancy =
  /** Cash declared for a departure that never ran. */
  | 'NOT_EXECUTED'
  /** The operator holds money nobody debited them for. */
  | 'OFFSET_MISSING'
  /** The offset does not match what was declared. */
  | 'AMOUNT_MISMATCH'
  | 'PENDING';

export interface CashCollectionState {
  bookingReference: string;
  declaredCents: number;
  /**
   * Who physically took the money, and it changes what has to be true.
   *
   * An **operator** collecting at the meeting point holds money the platform is
   * owed commission on, which is why the ledger debits them a `CASH_OFFSET` —
   * so the offset must be there.
   *
   * An **establishment** charging a guest's room is a different arrangement:
   * the operator never touched the money and is paid normally, so no offset
   * exists and demanding one flags every folio booking as a discrepancy. What
   * the hotel owes is settled in its own statement, against its rebate.
   */
  collectedBy: 'OPERATOR' | 'HOTEL';
  /** The CASH_OFFSET total the ledger holds for this booking. */
  offsetCents: number;
  bookingStatus:
    | 'PENDING'
    | 'CONFIRMED'
    | 'EXECUTED'
    | 'NO_SHOW'
    | 'CANCELLED_CUSTOMER'
    | 'CANCELLED_OPERATOR'
    | 'CANCELLED_MINPAX'
    | 'CANCELLED_TIMEOUT'
    | 'REFUNDED';
  /** Null until the voucher is scanned. */
  executedAt: Date | null;
  departsAt: Date;
}

/**
 * Days after a departure before an unscanned booking counts as a problem.
 *
 * A guide with no signal scans when they get back to the riad, and a departure
 * that ran on Friday evening is legitimately unrecorded until Saturday. Raising
 * it the same night produces a queue of false alarms, and a queue of false
 * alarms is a queue nobody reads — which costs more than the delay.
 */
export const SCAN_GRACE_DAYS = 2;

const MS_PER_DAY = 86_400_000;

/**
 * Whether one cash collection settles itself.
 *
 * Deliberately not "is the amount right". Three separate facts have to agree —
 * the service ran, the ledger debited it, and the two amounts match — and
 * collapsing them into one boolean would mean a person opening the queue could
 * not tell an operator who never ran a departure from one whose offset was
 * never written. Those need different phone calls.
 */
export function evaluateCashCollection(state: CashCollectionState, now: Date): CashOutcome {
  const cancelled = state.bookingStatus.startsWith('CANCELLED');

  if (cancelled || state.bookingStatus === 'REFUNDED') {
    // Cash declared for a departure that was called off. The offset has to come
    // back out, and only a person can decide whether the operator kept a
    // deposit or the traveller was made whole.
    return {
      settled: false,
      reason: 'NOT_EXECUTED',
      detail: `booking ${state.bookingReference} was cancelled with ${state.declaredCents} declared in cash`,
    };
  }

  if (state.bookingStatus === 'NO_SHOW') {
    return {
      settled: false,
      reason: 'NOT_EXECUTED',
      detail: `traveller did not show for ${state.bookingReference}; no cash was collected`,
    };
  }

  if (!state.executedAt) {
    const overdueSince = state.departsAt.getTime() + SCAN_GRACE_DAYS * MS_PER_DAY;

    // Inside the grace window this is not a discrepancy, it is a departure that
    // has not happened yet or a guide who has not reached signal.
    if (now.getTime() < overdueSince) {
      return {
        settled: false,
        reason: 'PENDING',
        detail: `awaiting the scan for ${state.bookingReference}`,
      };
    }

    return {
      settled: false,
      reason: 'NOT_EXECUTED',
      detail: `${state.bookingReference} was never scanned, ${SCAN_GRACE_DAYS} days past departure`,
    };
  }

  // A folio charge settles on the scan alone. The operator never held the
  // money, so there is no offset to look for, and looking for one would flag
  // every folio booking in the system.
  if (state.collectedBy === 'HOTEL') return { settled: true };

  if (state.offsetCents === 0) {
    // The gravest of the three: the operator ran the departure, took the money,
    // and nothing in the ledger says they owe it. Left alone, the next payout
    // pays them the full sale on top of the cash they already hold.
    return {
      settled: false,
      reason: 'OFFSET_MISSING',
      detail: `${state.bookingReference}: ${state.declaredCents} collected with no CASH_OFFSET entry`,
    };
  }

  if (state.offsetCents !== state.declaredCents) {
    return {
      settled: false,
      reason: 'AMOUNT_MISMATCH',
      detail: `${state.bookingReference}: declared ${state.declaredCents}, offset ${state.offsetCents}`,
    };
  }

  return { settled: true };
}

export interface CashSweepSummary {
  reconciled: number;
  pending: number;
  /** Grouped by reason, because each one is a different conversation. */
  disputed: Record<Exclude<CashDiscrepancy, 'PENDING'>, number>;
}

/** Rolls a set of decisions into the shape a back office and a log both want. */
export function summariseCashSweep(outcomes: CashOutcome[]): CashSweepSummary {
  const summary: CashSweepSummary = {
    reconciled: 0,
    pending: 0,
    disputed: { NOT_EXECUTED: 0, OFFSET_MISSING: 0, AMOUNT_MISMATCH: 0 },
  };

  for (const outcome of outcomes) {
    if (outcome.settled) {
      summary.reconciled += 1;
    } else if (outcome.reason === 'PENDING') {
      summary.pending += 1;
    } else {
      summary.disputed[outcome.reason] += 1;
    }
  }

  return summary;
}
