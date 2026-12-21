import { describe, expect, it } from 'vitest';
import {
  CHANNEL_COST_CEILING_CENTS,
  PAYOUT_HOLD_DAYS,
  cashOffsetCents,
  channelExceedsCeiling,
  costPerBookingCents,
  reconcileDay,
  selectPayable,
  type DayTotals,
  type PayoutCandidate,
} from './reconciliation';

/**
 * The ledger is append-only, so an error written today cannot be corrected
 * tomorrow. Reconciliation is what makes that survivable, which is why these
 * tests assert exact equality everywhere rather than tolerances.
 */

/** A day that balances: one 1000 MAD booking at 20 % commission, paid online. */
function balancedDay(overrides: Partial<DayTotals> = {}): DayTotals {
  return {
    bookingsGrossCents: 100_000,
    bookingsCommissionCents: 20_000,
    bookingsHotelCommissionCents: 0,
    bookingsOperatorCents: 80_000,
    bookingsDiscountCents: 0,

    ledgerSaleCents: 100_000,
    ledgerCommissionCents: 20_000,
    ledgerRebateCents: 0,
    ledgerRefundCents: 0,
    ledgerCashOffsetCents: 0,

    collectedOnlineCents: 100_000,
    collectedCashCents: 0,
    collectedFolioCents: 0,
    ...overrides,
  };
}

describe('daily reconciliation (acceptance criterion 9)', () => {
  it('reports zero discrepancy on a typical day', () => {
    const result = reconcileDay(balancedDay());

    expect(result).toEqual({ balanced: true, discrepancies: [] });
  });

  it('catches a single centime of drift', () => {
    // No tolerance anywhere: a one-centime gap is the visible end of a rounding
    // bug that compounds, and money is held in integers so it never has to.
    const result = reconcileDay(balancedDay({ ledgerSaleCents: 99_999 }));

    expect(result.balanced).toBe(false);
    expect(result.discrepancies.map((d) => d.kind)).toContain('SALES_VS_LEDGER');
  });

  it('catches a split that does not add up', () => {
    const result = reconcileDay(balancedDay({ bookingsOperatorCents: 79_000 }));

    expect(result.discrepancies.map((d) => d.kind)).toContain('SPLIT_DOES_NOT_BALANCE');
  });

  it('does not count the hotel rebate twice', () => {
    // The rebate comes *out of* the commission. Adding it to the split would
    // make every concierge booking look short by the rebate, on every day.
    const conciergeDay = balancedDay({
      bookingsCommissionCents: 22_000,
      bookingsHotelCommissionCents: 8_000,
      bookingsOperatorCents: 78_000,
      ledgerCommissionCents: 22_000,
    });

    expect(reconcileDay(conciergeDay).balanced).toBe(true);
  });

  it('balances a day settled on a hotel folio', () => {
    // The guest paid the establishment, which settles with the platform later.
    // The money was collected; only the counterparty differs.
    const folioDay = balancedDay({ collectedOnlineCents: 0, collectedFolioCents: 100_000 });

    expect(reconcileDay(folioDay).balanced).toBe(true);
  });

  it('balances a day carrying a refund for an earlier booking', () => {
    // The refund is money leaving today for something sold on another day.
    // Subtracting it from today's sales — which is what this check used to do —
    // unbalanced every day that carried one, by exactly its own amount. The
    // cancelled booking's own entries record it; this equation compares what
    // was sold today with what came in today.
    const refundDay = balancedDay({ ledgerRefundCents: 30_000 });

    expect(reconcileDay(refundDay).balanced).toBe(true);
  });

  it('balances a discounted day', () => {
    // The traveller paid 900, the operator sold 1000, and the platform absorbed
    // the difference. Without a discount term the day looks short by exactly
    // the campaign — on every day the campaign runs.
    const promoDay = balancedDay({
      bookingsDiscountCents: 10_000,
      collectedOnlineCents: 90_000,
    });

    expect(reconcileDay(promoDay).balanced).toBe(true);
  });

  it('still catches money that never arrived', () => {
    // The check has to keep failing for the reason it exists: sold more than
    // was collected, with no discount explaining the gap.
    const short = balancedDay({ collectedOnlineCents: 90_000 });

    expect(reconcileDay(short).discrepancies.map((d) => d.kind)).toContain('COLLECTED_VS_SALES');
  });

  it('counts a booking cancelled the same day it was confirmed', () => {
    // The SALE entry was written and the ledger is append-only, so the booking
    // has to stay on the sold side. Dropping it while its entry stands is the
    // shape of failure this check is least able to explain: a day short by an
    // amount that was, in fact, recorded perfectly.
    const sameDay = balancedDay({ ledgerRefundCents: 100_000 });

    expect(reconcileDay(sameDay).balanced).toBe(true);
  });

  it('flags cash taken on site with nothing offsetting it', () => {
    // An operator holding money the platform is owed, with no entry saying so.
    const cashDay = balancedDay({ collectedOnlineCents: 0, collectedCashCents: 100_000 });

    expect(cashDay.ledgerCashOffsetCents).toBe(0);
    expect(reconcileDay(cashDay).discrepancies.map((d) => d.kind)).toContain('CASH_NOT_OFFSET');
  });

  it('accepts cash once it has been offset (acceptance criterion 11)', () => {
    // The offset is the gross, not the commission: the operator collected the
    // whole amount, so debiting anything less leaves them holding the rest.
    const cashDay = balancedDay({
      collectedOnlineCents: 0,
      collectedCashCents: 100_000,
      ledgerCashOffsetCents: 100_000,
    });

    expect(reconcileDay(cashDay).balanced).toBe(true);
  });

  it('is not satisfied by a rebate standing in for the cash offset', () => {
    // A day with concierge bookings has rebate entries whatever happened to the
    // cash. Accepting those as proof of an offset means the check passes on
    // exactly the day it was written to catch.
    const cashDay = balancedDay({
      collectedOnlineCents: 0,
      collectedCashCents: 100_000,
      ledgerRebateCents: 8_000,
      ledgerCashOffsetCents: 0,
    });

    expect(reconcileDay(cashDay).discrepancies.map((d) => d.kind)).toContain('CASH_NOT_OFFSET');
  });

  it('flags a partial cash offset', () => {
    const cashDay = balancedDay({
      collectedOnlineCents: 0,
      collectedCashCents: 100_000,
      ledgerCashOffsetCents: 80_000,
    });

    const cash = reconcileDay(cashDay).discrepancies.find((d) => d.kind === 'CASH_NOT_OFFSET');

    expect(cash?.deltaCents).toBe(20_000);
  });

  it('reports every discrepancy, not just the first', () => {
    // An operator investigating needs the whole picture; fixing one and
    // rediscovering the next tomorrow wastes a day per defect.
    const broken = reconcileDay(
      balancedDay({ ledgerSaleCents: 90_000, ledgerCommissionCents: 15_000 }),
    );

    expect(broken.discrepancies.length).toBeGreaterThan(1);
  });

  it('signs the delta as expected minus observed', () => {
    const result = reconcileDay(balancedDay({ ledgerSaleCents: 90_000 }));
    const sales = result.discrepancies.find((d) => d.kind === 'SALES_VS_LEDGER');

    // Positive means the ledger is short of what was sold. The sign is what
    // tells an investigator which side to look at.
    expect(sales?.deltaCents).toBe(10_000);
  });
});

describe('cash offset', () => {
  it('owes the whole commission back', () => {
    // The operator collected the gross from the traveller, so nothing has been
    // withheld — the platform's share is a debt, not a deduction.
    expect(cashOffsetCents({ grossAmountCents: 100_000, commissionCents: 20_000 })).toBe(20_000);
  });
});

describe('payout eligibility', () => {
  const executedAt = new Date('2026-06-20T12:00:00Z');
  const afterHold = new Date('2026-06-24T12:00:00Z');

  function candidate(overrides: Partial<PayoutCandidate> = {}): PayoutCandidate {
    return {
      bookingId: 'b1',
      operatorAmountCents: 80_000,
      executedAt,
      status: 'EXECUTED',
      hasOpenDispute: false,
      ...overrides,
    };
  }

  it('pays an executed booking past the hold period', () => {
    const decision = selectPayable([candidate()], afterHold);

    expect(decision.totalCents).toBe(80_000);
    expect(decision.excluded).toEqual([]);
  });

  it('withholds a booking that was never scanned', () => {
    // The scan is the only evidence the service ran. Paying without it releases
    // money for something that may not have happened.
    const decision = selectPayable(
      [candidate({ executedAt: null, status: 'CONFIRMED' })],
      afterHold,
    );

    expect(decision.totalCents).toBe(0);
    expect(decision.excluded[0]?.reason).toBe('NOT_EXECUTED');
  });

  it('withholds a no-show', () => {
    const decision = selectPayable([candidate({ status: 'NO_SHOW', executedAt: null })], afterHold);

    expect(decision.excluded[0]?.reason).toBe('NOT_EXECUTED');
  });

  it('withholds inside the hold period', () => {
    // Clawing money back from an operator who has already spent it is worse
    // than a three-day wait.
    const nextDay = new Date(executedAt.getTime() + 86_400_000);
    const decision = selectPayable([candidate()], nextDay);

    expect(decision.excluded[0]?.reason).toBe('WITHIN_HOLD_PERIOD');
  });

  it('pays exactly on the hold boundary', () => {
    const boundary = new Date(executedAt.getTime() + PAYOUT_HOLD_DAYS * 86_400_000);

    expect(selectPayable([candidate()], boundary).totalCents).toBe(80_000);
  });

  it('freezes a disputed booking however old', () => {
    const decision = selectPayable(
      [candidate({ hasOpenDispute: true })],
      new Date('2027-01-01T00:00:00Z'),
    );

    expect(decision.excluded[0]?.reason).toBe('DISPUTED');
  });

  it('reports cancellation ahead of any other reason', () => {
    // The operator needs to know the booking is void, not that it is on hold.
    const decision = selectPayable(
      [candidate({ status: 'CANCELLED', hasOpenDispute: true })],
      afterHold,
    );

    expect(decision.excluded[0]?.reason).toBe('CANCELLED');
  });

  it('takes back a refund made after settlement, even on a refunded booking', () => {
    // The operator was paid, then a dispute refunded the traveller at their
    // expense: the debit must reach the next batch, whatever the status says.
    const decision = selectPayable(
      [candidate({ status: 'CANCELLED', operatorAmountCents: -78_000, isAdjustment: true })],
      new Date(executedAt.getTime() + 3_600_000),
    );

    expect(decision.totalCents).toBe(-78_000);
  });

  it('still freezes an adjustment while a dispute is open', () => {
    const decision = selectPayable(
      [candidate({ hasOpenDispute: true, operatorAmountCents: -500, isAdjustment: true })],
      afterHold,
    );

    expect(decision.excluded[0]?.reason).toBe('DISPUTED');
  });

  it('sums only what it pays', () => {
    const decision = selectPayable(
      [
        candidate({ bookingId: 'a' }),
        candidate({ bookingId: 'b', hasOpenDispute: true }),
        candidate({ bookingId: 'c', operatorAmountCents: 20_000 }),
      ],
      afterHold,
    );

    expect(decision.totalCents).toBe(100_000);
    expect(decision.eligible.map((c) => c.bookingId)).toEqual(['a', 'c']);
  });
});

describe('marketing channel cost', () => {
  it('computes cost per booking', () => {
    expect(costPerBookingCents(340_000, 100)).toBe(3_400);
  });

  it('returns null rather than infinity for a channel with no bookings', () => {
    // "We spent money and got nothing" is a real state a chart must show, and
    // Infinity is not a number anything downstream can format.
    expect(costPerBookingCents(100_000, 0)).toBeNull();
  });

  it('treats spend with no bookings as over the ceiling', () => {
    expect(channelExceedsCeiling(100_000, 0)).toBe(true);
  });

  it('treats no spend and no bookings as within the ceiling', () => {
    // A channel that has not been tried has not failed.
    expect(channelExceedsCeiling(0, 0)).toBe(false);
  });

  it('holds the 34 MAD ceiling from the marketing plan', () => {
    expect(CHANNEL_COST_CEILING_CENTS).toBe(3_400);
    expect(channelExceedsCeiling(3_400 * 10, 10)).toBe(false);
    expect(channelExceedsCeiling(3_401 * 10, 10)).toBe(true);
  });
});
