import { describe, expect, it } from 'vitest';
import {
  MAX_CART_LINES,
  allocate,
  entriesForCart,
  priceCart,
  refundForCancelledLine,
  validateCart,
  type CartLine,
} from './cart';

const RATES = { standardRateBps: 2000, conciergeRateBps: 2200, hotelRebateBps: 800 };

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    ref: 'l1',
    operatorId: 'op-1',
    experienceId: 'exp-1',
    slotId: 'slot-1',
    pax: 2,
    grossAmountCents: 50_000,
    channel: 'WEB',
    viaOperatorOwnLink: false,
    ...overrides,
  };
}

describe('cart validity', () => {
  it('refuses an empty cart', () => {
    expect(validateCart([])).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it('refuses two lines on the same departure', () => {
    // Two lines on one departure are one line with more people. Allowing both
    // would take two holds on the same slot and make the seat arithmetic depend
    // on the order they were written in.
    const lines = [line({ ref: 'a' }), line({ ref: 'b' })];

    expect(validateCart(lines)).toEqual({ ok: false, reason: 'DUPLICATE_SLOT' });
  });

  it('accepts several operators on different departures', () => {
    const lines = [line({ ref: 'a' }), line({ ref: 'b', slotId: 'slot-2', operatorId: 'op-2' })];

    expect(validateCart(lines)).toEqual({ ok: true });
  });

  it('caps the number of lines', () => {
    // Each line takes a seat under a lock and a row in the ledger. A limit
    // stops a script opening a transaction that holds a hundred departures
    // across a hundred operators.
    const lines = Array.from({ length: MAX_CART_LINES + 1 }, (_, i) =>
      line({ ref: `l${i}`, slotId: `slot-${i}` }),
    );

    expect(validateCart(lines)).toEqual({ ok: false, reason: 'TOO_MANY_LINES' });
  });

  it('refuses a line with nobody on it', () => {
    expect(validateCart([line({ pax: 0 })])).toEqual({ ok: false, reason: 'INVALID_LINE' });
  });
});

describe('proportional allocation', () => {
  it('splits exactly, with no centime lost', () => {
    // Rounding each share independently loses or gains centimes, and a total
    // that does not match the sum of its lines is a reconciliation discrepancy
    // on every discounted cart.
    const shares = allocate(10_000, [33_333, 33_333, 33_334]);

    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(10_000);
  });

  it('gives the remainder to the largest lines', () => {
    const shares = allocate(10, [100, 100, 100]);

    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(10);
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
  });

  it('allocates nothing when there is nothing to allocate', () => {
    expect(allocate(0, [100, 200])).toEqual([0, 0]);
  });

  it('does not divide by zero on a free cart', () => {
    expect(allocate(500, [0, 0])).toEqual([0, 0]);
  });
});

describe('pricing a cart', () => {
  const lines = [
    line({ ref: 'a', grossAmountCents: 60_000 }),
    line({ ref: 'b', slotId: 'slot-2', operatorId: 'op-2', grossAmountCents: 40_000 }),
  ];

  it('charges the traveller the sum, less the discount', () => {
    const cart = priceCart(lines, RATES, 10_000);

    expect(cart.grossCents).toBe(100_000);
    expect(cart.totalCents).toBe(90_000);
  });

  it('prices each line at its own channel rate', () => {
    // RG-203: a cart entered through one operator's share link and containing
    // another operator's experience needs both rates. A single order-level
    // channel cannot express it.
    const mixed = [
      line({ ref: 'a', viaOperatorOwnLink: true }),
      line({ ref: 'b', slotId: 'slot-2', operatorId: 'op-2', channel: 'CONCIERGE' }),
    ];

    const cart = priceCart(mixed, RATES);

    expect(cart.lines[0]?.rateBps).toBe(0);
    expect(cart.lines[1]?.rateBps).toBe(2200);
  });

  it('leaves every operator amount untouched by the discount', () => {
    // The invariant the whole model rests on, and the one a cart makes easiest
    // to break: the platform absorbs the promotion, not the operators.
    const withDiscount = priceCart(lines, RATES, 25_000);
    const without = priceCart(lines, RATES, 0);

    expect(withDiscount.lines.map((l) => l.operatorAmountCents)).toEqual(
      without.lines.map((l) => l.operatorAmountCents),
    );
  });

  it('splits the discount in proportion to each line', () => {
    const cart = priceCart(lines, RATES, 10_000);

    expect(cart.lines.map((l) => l.discountCents)).toEqual([6_000, 4_000]);
  });

  it('never discounts more than the cart is worth', () => {
    const cart = priceCart(lines, RATES, 500_000);

    expect(cart.discountCents).toBe(100_000);
    expect(cart.totalCents).toBe(0);
  });

  it('attributes a restricted code only to the lines it covers', () => {
    // Attributing part of it to line b would refund that part when b is
    // cancelled — money handed back against a promotion b never earned.
    const cart = priceCart(lines, RATES, 6_000, new Set(['a']));

    expect(cart.lines.map((l) => l.discountCents)).toEqual([6_000, 0]);
    expect(cart.totalCents).toBe(94_000);
  });

  it('caps a restricted code at what the covered lines are worth', () => {
    // Line b is 40 000, so a 90 000 code covering only b cannot reach into
    // line a's 60 000.
    const cart = priceCart(lines, RATES, 90_000, new Set(['b']));

    expect(cart.discountCents).toBe(40_000);
    expect(cart.lines.map((l) => l.discountCents)).toEqual([0, 40_000]);
  });
});

describe('a cart in the ledger', () => {
  const lines = [
    line({ ref: 'a', grossAmountCents: 60_000 }),
    line({ ref: 'b', slotId: 'slot-2', operatorId: 'op-2', grossAmountCents: 40_000 }),
  ];

  it('writes one set of entries per line, never one per order', () => {
    // An operator's balance has to be derivable from their own bookings alone.
    // An aggregated sale would mean cancelling one line requires unpicking an
    // entry that belongs partly to two other operators — and the ledger is
    // append-only.
    const written = entriesForCart(priceCart(lines, RATES), {
      platformId: 'platform',
      paidInCash: false,
    });

    expect(written).toHaveLength(2);
    expect(written[0]?.entries.every((e) => e.entityId !== 'op-2')).toBe(true);
    expect(written[1]?.entries.every((e) => e.entityId !== 'op-1')).toBe(true);
  });

  it('credits each operator their own gross', () => {
    const written = entriesForCart(priceCart(lines, RATES), {
      platformId: 'platform',
      paidInCash: false,
    });

    const sales = written.map((w) => w.entries.find((e) => e.type === 'SALE'));

    expect(sales[0]?.amountCents).toBe(60_000);
    expect(sales[1]?.amountCents).toBe(40_000);
  });

  it('debits the platform for the discount, split across the lines', () => {
    const written = entriesForCart(priceCart(lines, RATES, 10_000), {
      platformId: 'platform',
      paidInCash: false,
    });

    const discounts = written.flatMap((w) => w.entries).filter((e) => e.type === 'DISCOUNT');

    expect(discounts.every((e) => e.entityId === 'platform')).toBe(true);
    expect(discounts.reduce((sum, e) => sum + e.amountCents, 0)).toBe(10_000);
  });
});

describe('cancelling one line', () => {
  const cart = priceCart(
    [
      line({ ref: 'a', grossAmountCents: 60_000 }),
      line({ ref: 'b', slotId: 'slot-2', operatorId: 'op-2', grossAmountCents: 40_000 }),
    ],
    RATES,
    10_000,
  );

  it('refunds what was actually paid for that line', () => {
    // Refunding the gross would hand back money the platform never received,
    // once per cancelled line — a heavily discounted cart could then be
    // cancelled line by line for more than it cost.
    const outcome = refundForCancelledLine(cart.lines[0]!, true);

    expect(outcome.refundCents).toBe(54_000);
    expect(outcome.forfeitedDiscountCents).toBe(6_000);
  });

  it('refunds nothing outside the policy window', () => {
    const outcome = refundForCancelledLine(cart.lines[0]!, false);

    expect(outcome.refundCents).toBe(0);
  });

  it('says nothing about the other lines', () => {
    // The point of a cart being N bookings: cancelling Tuesday does not disturb
    // Thursday, and Thursday's operator never learns of it.
    const outcome = refundForCancelledLine(cart.lines[1]!, true);

    expect(outcome.ref).toBe('b');
    expect(outcome.refundCents).toBe(36_000);
  });

  it('never refunds more, in total, than the traveller paid', () => {
    const refunds = cart.lines
      .map((l) => refundForCancelledLine(l, true).refundCents)
      .reduce((sum, value) => sum + value, 0);

    expect(refunds).toBe(cart.totalCents);
  });
});
