import { describe, expect, it } from 'vitest';
import {
  SCAN_GRACE_DAYS,
  evaluateCashCollection,
  summariseCashSweep,
  type CashCollectionState,
} from './cash';
import { CASH_GUARANTEE_THRESHOLD_CENTS, guaranteeRequirement } from './guarantee';

/**
 * Cash on site is the settlement route international platforms do not have, and
 * the one where money can quietly go missing: the operator physically holds it,
 * and the only thing making them owe the commission is a ledger entry written
 * before anyone knew whether the departure ran.
 *
 * These tests are about the three ways that can come apart.
 */

const NOW = new Date('2026-08-29T12:00:00Z');
const DAY = 86_400_000;

function collection(overrides: Partial<CashCollectionState> = {}): CashCollectionState {
  return {
    bookingReference: 'ASL-2026-0000001-1',
    declaredCents: 25_000,
    collectedBy: 'OPERATOR',
    offsetCents: 25_000,
    bookingStatus: 'EXECUTED',
    executedAt: new Date(NOW.getTime() - DAY),
    departsAt: new Date(NOW.getTime() - DAY),
    ...overrides,
  };
}

describe('one cash collection', () => {
  it('settles when the service ran and the ledger agrees', () => {
    // The case that must never reach a person. Everything below exists so that
    // this one is silent.
    expect(evaluateCashCollection(collection(), NOW)).toEqual({ settled: true });
  });

  it('waits for the scan inside the grace window', () => {
    // A guide with no signal scans when they get back. Raising it the same
    // evening produces a queue of false alarms, and a queue of false alarms is
    // one nobody reads.
    const justRan = collection({ executedAt: null, departsAt: new Date(NOW.getTime() - DAY) });

    expect(evaluateCashCollection(justRan, NOW)).toMatchObject({ reason: 'PENDING' });
  });

  it('raises a departure never scanned once the grace window closes', () => {
    const stale = collection({
      executedAt: null,
      departsAt: new Date(NOW.getTime() - (SCAN_GRACE_DAYS + 1) * DAY),
    });

    expect(evaluateCashCollection(stale, NOW)).toMatchObject({ reason: 'NOT_EXECUTED' });
  });

  it('raises cash declared for a cancelled departure', () => {
    // The offset has to come back out, and only a person can decide whether the
    // operator kept a deposit or the traveller was made whole.
    const cancelled = collection({ bookingStatus: 'CANCELLED_OPERATOR', executedAt: null });

    expect(evaluateCashCollection(cancelled, NOW)).toMatchObject({ reason: 'NOT_EXECUTED' });
  });

  it('raises a no-show separately from a cancellation', () => {
    const noShow = collection({ bookingStatus: 'NO_SHOW', executedAt: null });

    expect(evaluateCashCollection(noShow, NOW)).toMatchObject({ reason: 'NOT_EXECUTED' });
  });

  it('raises money collected with nothing debiting it', () => {
    // The gravest case: the operator ran the departure, took the cash, and
    // nothing says they owe it. Left alone the next payout pays them the sale
    // on top of the money they already hold.
    const unoffset = collection({ offsetCents: 0 });

    expect(evaluateCashCollection(unoffset, NOW)).toMatchObject({ reason: 'OFFSET_MISSING' });
  });

  it('raises an offset that does not match what was declared', () => {
    const short = collection({ offsetCents: 20_000 });

    expect(evaluateCashCollection(short, NOW)).toMatchObject({ reason: 'AMOUNT_MISMATCH' });
  });

  it('settles a folio charge on the scan alone', () => {
    // The establishment charged the room; the operator never held the money and
    // is paid normally, so no CASH_OFFSET exists. Demanding one would flag
    // every folio booking in the system as a discrepancy — which is exactly
    // what the first sweep against real data did.
    const folio = collection({ collectedBy: 'HOTEL', offsetCents: 0 });

    expect(evaluateCashCollection(folio, NOW)).toEqual({ settled: true });
  });

  it('still holds a folio charge to the departure having run', () => {
    const folio = collection({
      collectedBy: 'HOTEL',
      offsetCents: 0,
      bookingStatus: 'CANCELLED_CUSTOMER',
      executedAt: null,
    });

    expect(evaluateCashCollection(folio, NOW)).toMatchObject({ reason: 'NOT_EXECUTED' });
  });

  it('names the booking in every discrepancy it reports', () => {
    // A queue of reasons with no references is a queue nobody can work.
    const cases = [
      collection({ offsetCents: 0 }),
      collection({ offsetCents: 1 }),
      collection({ bookingStatus: 'CANCELLED_CUSTOMER', executedAt: null }),
    ];

    for (const state of cases) {
      const outcome = evaluateCashCollection(state, NOW);

      expect(outcome.settled).toBe(false);
      expect(outcome.settled === false && outcome.detail).toContain(state.bookingReference);
    }
  });
});

describe('the nightly sweep', () => {
  it('separates the three discrepancies rather than counting failures', () => {
    // Each one is a different phone call: a departure that did not run, an
    // entry that was never written, an amount that disagrees. A single failure
    // count would hide which.
    const summary = summariseCashSweep([
      evaluateCashCollection(collection(), NOW),
      evaluateCashCollection(collection(), NOW),
      evaluateCashCollection(collection({ offsetCents: 0 }), NOW),
      evaluateCashCollection(collection({ offsetCents: 999 }), NOW),
      evaluateCashCollection(collection({ bookingStatus: 'NO_SHOW', executedAt: null }), NOW),
      evaluateCashCollection(collection({ executedAt: null }), NOW),
    ]);

    expect(summary).toEqual({
      reconciled: 2,
      pending: 1,
      disputed: { NOT_EXECUTED: 1, OFFSET_MISSING: 1, AMOUNT_MISMATCH: 1 },
    });
  });

  it('reports nothing on a day with no cash at all', () => {
    expect(summariseCashSweep([])).toEqual({
      reconciled: 0,
      pending: 0,
      disputed: { NOT_EXECUTED: 0, OFFSET_MISSING: 0, AMOUNT_MISMATCH: 0 },
    });
  });
});

describe('a guarantee behind cash on site (RG-163)', () => {
  it('asks for one only above the threshold, and only for cash', () => {
    const above = CASH_GUARANTEE_THRESHOLD_CENTS + 1;

    expect(
      guaranteeRequirement({ paymentMethod: 'CASH_ONSITE', grossAmountCents: above }).required,
    ).toBe(true);

    // At the threshold exactly, not above it. "Plus de 1 500 MAD" is a
    // strictly-greater rule, and a booking for exactly 1 500 is the common case
    // a desk should not be stopped on.
    expect(
      guaranteeRequirement({
        paymentMethod: 'CASH_ONSITE',
        grossAmountCents: CASH_GUARANTEE_THRESHOLD_CENTS,
      }).required,
    ).toBe(false);
  });

  /**
   * A card payment is already captured, and a room folio *is* the guarantee —
   * the establishment carries the receivable, which is exactly what makes it
   * recourse. Asking for a second one would be asking a desk to record
   * something that did not happen.
   */
  it('asks for nothing when the money is already secured', () => {
    const large = 500_000;

    expect(
      guaranteeRequirement({ paymentMethod: 'CARD_MA', grossAmountCents: large }).required,
    ).toBe(false);
    expect(
      guaranteeRequirement({ paymentMethod: 'HOTEL_FOLIO', grossAmountCents: large }).required,
    ).toBe(false);
  });
});
