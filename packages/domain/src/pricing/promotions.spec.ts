import { describe, expect, it } from 'vitest';
import {
  applyPromotion,
  splitFunding,
  surchargeFor,
  type DateSurcharge,
  type Promotion,
} from './promotions';
import { entriesForSale } from '../finance/ledger';

const NOW = new Date('2026-08-29T12:00:00Z');
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

// -----------------------------------------------------------------------------

describe('date surcharges (EF-110)', () => {
  const newYear: DateSurcharge = {
    id: 's1',
    from: day('2026-12-30'),
    to: day('2027-01-02'),
    rateBps: 1500,
    amountCents: null,
    label: 'Nouvel An',
  };

  it('adds nothing outside the window', () => {
    expect(surchargeFor([newYear], day('2026-12-29'), 25_000)).toBeNull();
  });

  it('applies on the first day of the window', () => {
    // Inclusive on both ends: a premium that silently skips its own first day
    // is a premium nobody can reason about.
    expect(surchargeFor([newYear], day('2026-12-30'), 25_000)?.perPersonCents).toBe(3_750);
  });

  it('applies on the last day of the window', () => {
    expect(surchargeFor([newYear], day('2027-01-02'), 25_000)?.perPersonCents).toBe(3_750);
  });

  it('resolves a rate against the price it applies to', () => {
    // 15 % of 250 MAD is 37,50 MAD, rounded once.
    expect(surchargeFor([newYear], day('2026-12-31'), 25_000)?.perPersonCents).toBe(3_750);
  });

  it('takes a flat amount as given', () => {
    const flat: DateSurcharge = { ...newYear, rateBps: null, amountCents: 5_000 };

    expect(surchargeFor([flat], day('2026-12-31'), 25_000)?.perPersonCents).toBe(5_000);
  });

  it('reports nothing rather than a zero surcharge', () => {
    // A zero line on an invoice invites the question "why is this here?".
    const zero: DateSurcharge = { ...newYear, rateBps: 0 };

    expect(surchargeFor([zero], day('2026-12-31'), 25_000)).toBeNull();
  });

  it('names the surcharge so the traveller can see why', () => {
    expect(surchargeFor([newYear], day('2026-12-31'), 25_000)?.label).toBe('Nouvel An');
  });
});

// -----------------------------------------------------------------------------

function promotion(overrides: Partial<Promotion> = {}): Promotion {
  return {
    id: 'p1',
    code: 'BIENVENUE',
    rateBps: 1000,
    amountCents: null,
    validFrom: null,
    validTo: null,
    maxRedemptions: null,
    redemptions: 0,
    minOrderCents: null,
    experienceId: null,
    funding: 'PLATFORM',
    operatorFundedBps: 0,
    active: true,
    ...overrides,
  };
}

const order = {
  grossAmountCents: 100_000,
  departureDate: day('2026-12-01'),
  experienceId: 'exp-1',
  now: NOW,
};

describe('promotional codes (EF-168)', () => {
  it('applies a percentage', () => {
    const result = applyPromotion(promotion(), order);

    expect(result).toMatchObject({ applied: true, code: 'BIENVENUE' });
    expect(result.applied && result.split.discountCents).toBe(10_000);
  });

  it('names why a code was refused', () => {
    // "Invalid code" leaves a traveller guessing, and the reason is usually
    // something they can act on.
    expect(applyPromotion(null, order)).toEqual({ applied: false, reason: 'UNKNOWN_CODE' });
    expect(applyPromotion(promotion({ active: false }), order)).toEqual({
      applied: false,
      reason: 'INACTIVE',
    });
  });

  it('judges validity by the booking date, not the departure', () => {
    // A code running through March is a March campaign. Whether the trip is in
    // August is not what the campaign was measuring.
    const march = promotion({ validFrom: day('2026-03-01'), validTo: day('2026-03-31') });

    expect(applyPromotion(march, order)).toEqual({ applied: false, reason: 'EXPIRED' });
    expect(
      applyPromotion(march, { ...order, now: new Date('2026-03-15T10:00:00Z') }),
    ).toMatchObject({ applied: true });
  });

  it('refuses a code that has not started', () => {
    const future = promotion({ validFrom: day('2027-01-01') });

    expect(applyPromotion(future, order)).toEqual({ applied: false, reason: 'NOT_STARTED' });
  });

  it('refuses once the redemptions are used up', () => {
    const exhausted = promotion({ maxRedemptions: 100, redemptions: 100 });

    expect(applyPromotion(exhausted, order)).toEqual({ applied: false, reason: 'EXHAUSTED' });
  });

  it('allows the last redemption', () => {
    const last = promotion({ maxRedemptions: 100, redemptions: 99 });

    expect(applyPromotion(last, order)).toMatchObject({ applied: true });
  });

  it('refuses below the minimum basket', () => {
    const floored = promotion({ minOrderCents: 150_000 });

    expect(applyPromotion(floored, order)).toEqual({ applied: false, reason: 'BELOW_MINIMUM' });
  });

  it('refuses a code restricted to another experience', () => {
    const restricted = promotion({ experienceId: 'exp-2' });

    expect(applyPromotion(restricted, order)).toEqual({
      applied: false,
      reason: 'WRONG_EXPERIENCE',
    });
  });

  it('never discounts more than the booking is worth', () => {
    // A fixed-amount code on a cheap experience would otherwise produce a
    // negative total, and a negative total becomes a ledger entry that has to
    // be offset by another one somebody first notices.
    const generous = promotion({ rateBps: null, amountCents: 500_000 });

    const result = applyPromotion(generous, order);

    expect(result.applied && result.split.discountCents).toBe(100_000);
  });
});

// -----------------------------------------------------------------------------

describe('who funds a discount', () => {
  it('charges the platform by default', () => {
    // The invariant the whole model rests on: an operator who discovers a
    // marketing campaign reduced their payout stops trusting the platform.
    expect(splitFunding(10_000, promotion())).toEqual({
      discountCents: 10_000,
      platformCents: 10_000,
      operatorCents: 0,
    });
  });

  it('charges the operator only where they chose the campaign', () => {
    expect(splitFunding(10_000, promotion({ funding: 'OPERATOR' }))).toEqual({
      discountCents: 10_000,
      platformCents: 0,
      operatorCents: 10_000,
    });
  });

  it('splits a co-funded campaign by the agreed share', () => {
    const shared = promotion({ funding: 'SHARED', operatorFundedBps: 4000 });

    expect(splitFunding(10_000, shared)).toEqual({
      discountCents: 10_000,
      platformCents: 6_000,
      operatorCents: 4_000,
    });
  });

  it('gives a rounding centime to the platform', () => {
    // The remainder lands on the side that chose the campaign, never on the
    // side that merely agreed to a share.
    const shared = promotion({ funding: 'SHARED', operatorFundedBps: 3333 });
    const split = splitFunding(10_001, shared);

    expect(split.operatorCents + split.platformCents).toBe(10_001);
    expect(split.operatorCents).toBe(3_333);
  });
});

// -----------------------------------------------------------------------------

describe('a discounted sale in the ledger', () => {
  const sale = {
    operatorId: 'op-1',
    platformId: 'platform',
    grossAmountCents: 100_000,
    commissionCents: 20_000,
    hotelRebateCents: 0,
    paidInCash: false,
  };

  it('credits the operator the full price despite a platform discount', () => {
    // The operator is paid the agreed amount. The platform's margin is
    // commission minus discount; the operator's calculation never changes.
    const entries = entriesForSale({ ...sale, discountCents: 15_000 });
    const operatorSale = entries.find(
      (entry) => entry.entityId === 'op-1' && entry.type === 'SALE',
    );

    expect(operatorSale?.amountCents).toBe(100_000);
    expect(entries.some((entry) => entry.entityId === 'op-1' && entry.type === 'DISCOUNT')).toBe(
      false,
    );
  });

  it('debits the platform for the whole discount by default', () => {
    const entries = entriesForSale({ ...sale, discountCents: 15_000 });
    const platformDiscount = entries.find(
      (entry) => entry.entityId === 'platform' && entry.type === 'DISCOUNT',
    );

    expect(platformDiscount?.amountCents).toBe(15_000);
  });

  it('splits a co-funded discount across both sides', () => {
    const entries = entriesForSale({
      ...sale,
      discountCents: 15_000,
      operatorDiscountCents: 6_000,
    });

    const discounts = entries.filter((entry) => entry.type === 'DISCOUNT');

    expect(discounts).toHaveLength(2);
    expect(discounts.reduce((sum, entry) => sum + entry.amountCents, 0)).toBe(15_000);
    expect(discounts.find((e) => e.entityId === 'op-1')?.amountCents).toBe(6_000);
    // The sale credit is untouched: a payout query never has to work out
    // whether a sale amount was net or gross.
    expect(entries.find((e) => e.type === 'SALE')?.amountCents).toBe(100_000);
  });

  it('writes no platform entry when the operator funds all of it', () => {
    const entries = entriesForSale({
      ...sale,
      discountCents: 15_000,
      operatorDiscountCents: 15_000,
    });

    const discounts = entries.filter((entry) => entry.type === 'DISCOUNT');

    expect(discounts).toHaveLength(1);
    expect(discounts[0]?.entityId).toBe('op-1');
  });

  it('never lets an operator share exceed the discount', () => {
    // A miscomputed share must not turn into a credit the operator never gave.
    const entries = entriesForSale({
      ...sale,
      discountCents: 10_000,
      operatorDiscountCents: 99_000,
    });

    const discounts = entries.filter((entry) => entry.type === 'DISCOUNT');

    expect(discounts.reduce((sum, entry) => sum + entry.amountCents, 0)).toBe(10_000);
  });
});
