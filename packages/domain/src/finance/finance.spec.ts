import { describe, expect, it } from 'vitest';
import {
  assertWellFormed,
  entriesForRefund,
  entriesForSale,
  netForEntity,
  type SaleInput,
} from './ledger';
import {
  DEFAULT_POLICY,
  PLATFORM_MINIMUM_HOURS,
  FX_RATE_MAX_AGE_DAYS,
  convertForDisplay,
  isRateFresh,
  evaluateCancellation,
  validatePolicy,
  type CancellationRequest,
} from '../booking/cancellation';

const OPERATOR = 'operator-1';
const PLATFORM = 'platform';
const HOTEL = 'hotel-1';

function sale(overrides: Partial<SaleInput> = {}): SaleInput {
  return {
    operatorId: OPERATOR,
    platformId: PLATFORM,
    grossAmountCents: 62_000,
    commissionCents: 12_400,
    hotelRebateCents: 0,
    discountCents: 0,
    paidInCash: false,
    ...overrides,
  };
}

describe('sale entries', () => {
  it('credits the operator the full price and debits commission separately', () => {
    const entries = entriesForSale(sale());

    // Keeping them separate means the payout calculation never has to reason
    // about what was already deducted upstream.
    expect(netForEntity(entries, 'OPERATOR', OPERATOR)).toBe(62_000 - 12_400);
    expect(netForEntity(entries, 'PLATFORM', PLATFORM)).toBe(12_400);
  });

  it('pays the establishment rebate out of the platform side', () => {
    const entries = entriesForSale(
      sale({ hotelId: HOTEL, commissionCents: 13_640, hotelRebateCents: 4_960 }),
    );

    expect(netForEntity(entries, 'HOTEL', HOTEL)).toBe(4_960);
    expect(netForEntity(entries, 'PLATFORM', PLATFORM)).toBe(13_640 - 4_960);
  });

  it('leaves the operator untouched by the establishment rebate', () => {
    const withoutHotel = entriesForSale(sale({ commissionCents: 13_640 }));
    const withHotel = entriesForSale(
      sale({ hotelId: HOTEL, commissionCents: 13_640, hotelRebateCents: 4_960 }),
    );

    // The rebate is the platform's cost, never the operator's (RG-231).
    expect(netForEntity(withHotel, 'OPERATOR', OPERATOR)).toBe(
      netForEntity(withoutHotel, 'OPERATOR', OPERATOR),
    );
  });

  it('charges a promotion to the platform, never to the operator', () => {
    const undiscounted = entriesForSale(sale());
    const discounted = entriesForSale(sale({ discountCents: 5_000 }));

    // An operator whose income depended on marketing decisions they had no
    // part in would stop trusting the platform.
    expect(netForEntity(discounted, 'OPERATOR', OPERATOR)).toBe(
      netForEntity(undiscounted, 'OPERATOR', OPERATOR),
    );
    expect(netForEntity(discounted, 'PLATFORM', PLATFORM)).toBe(12_400 - 5_000);
  });

  it('offsets cash the operator already collected', () => {
    const entries = entriesForSale(sale({ paidInCash: true }));

    // Without the offset the operator would be paid twice: once in cash on
    // site, once again at payout.
    expect(netForEntity(entries, 'OPERATOR', OPERATOR)).toBe(62_000 - 12_400 - 62_000);
  });

  it('produces a negative operator balance when cash exceeds what is owed', () => {
    const entries = entriesForSale(sale({ paidInCash: true }));

    // A negative balance is legitimate and carries over to the next payout.
    expect(netForEntity(entries, 'OPERATOR', OPERATOR)).toBeLessThan(0);
  });

  it('omits commission entries when the rate is zero', () => {
    // The operator's own share link carries no commission (RG-201).
    const entries = entriesForSale(sale({ commissionCents: 0 }));

    expect(entries.filter((entry) => entry.type === 'COMMISSION')).toHaveLength(0);
    expect(netForEntity(entries, 'OPERATOR', OPERATOR)).toBe(62_000);
  });

  it('writes only positive amounts', () => {
    // Direction carries the sign; allowing both forms makes every sum ambiguous.
    const entries = entriesForSale(
      sale({ hotelId: HOTEL, hotelRebateCents: 4_960, discountCents: 1_000, paidInCash: true }),
    );

    expect(() => assertWellFormed(entries)).not.toThrow();
    expect(entries.every((entry) => entry.amountCents > 0)).toBe(true);
  });

  it('rejects a non-integer amount', () => {
    expect(() =>
      assertWellFormed([
        {
          entityType: 'OPERATOR',
          entityId: OPERATOR,
          direction: 'CREDIT',
          type: 'SALE',
          amountCents: 12.5,
          description: 'fractional',
        },
      ]),
    ).toThrow(/integer centimes/);
  });
});

describe('refund entries', () => {
  it('returns commission in proportion to the amount refunded', () => {
    const entries = entriesForRefund({
      operatorId: OPERATOR,
      platformId: PLATFORM,
      grossAmountCents: 62_000,
      commissionCents: 12_400,
      refundCents: 31_000,
    });

    // Keeping full commission on a half-refunded booking would earn the
    // platform more per dirham actually delivered on a booking that went wrong.
    expect(netForEntity(entries, 'PLATFORM', PLATFORM)).toBe(-6_200);
  });

  it('returns the whole commission on a full refund', () => {
    const entries = entriesForRefund({
      operatorId: OPERATOR,
      platformId: PLATFORM,
      grossAmountCents: 62_000,
      commissionCents: 12_400,
      refundCents: 62_000,
    });

    expect(netForEntity(entries, 'PLATFORM', PLATFORM)).toBe(-12_400);
    expect(netForEntity(entries, 'OPERATOR', OPERATOR)).toBe(-62_000 + 12_400);
  });

  it('produces nothing for a zero refund', () => {
    expect(
      entriesForRefund({
        operatorId: OPERATOR,
        platformId: PLATFORM,
        grossAmountCents: 62_000,
        commissionCents: 12_400,
        refundCents: 0,
      }),
    ).toEqual([]);
  });
});

describe('cancellation policy', () => {
  it('defaults to free cancellation up to 24 hours before', () => {
    expect(DEFAULT_POLICY.freeUntilHoursBefore).toBe(24);
  });

  it('lets an operator require more notice', () => {
    expect(validatePolicy({ freeUntilHoursBefore: 48 })).toEqual({ valid: true });
  });

  it('refuses a policy looser than the platform floor (RG-161)', () => {
    // A looser policy is a promise the platform underwrites, and it sets an
    // expectation every other operator is then judged against.
    expect(validatePolicy({ freeUntilHoursBefore: 12 })).toEqual({
      valid: false,
      reason: 'LOOSER_THAN_PLATFORM_MINIMUM',
    });
  });

  it('refuses a negative notice period', () => {
    expect(validatePolicy({ freeUntilHoursBefore: -1 })).toEqual({
      valid: false,
      reason: 'NEGATIVE_NOTICE',
    });
  });

  it('sets the floor at 24 hours', () => {
    expect(PLATFORM_MINIMUM_HOURS).toBe(24);
  });
});

describe('cancellation', () => {
  const NOW = new Date('2026-06-15T10:00:00Z');

  function request(overrides: Partial<CancellationRequest> = {}): CancellationRequest {
    return {
      status: 'CONFIRMED',
      grossAmountCents: 62_000,
      startsAt: new Date('2026-06-20T09:00:00Z'),
      policy: DEFAULT_POLICY,
      ...overrides,
    };
  }

  it('refunds in full inside the free window', () => {
    const outcome = evaluateCancellation(request(), NOW);

    // The full amount, not the amount minus a fee: a charge that only appears
    // at cancellation is exactly the surprise RG-160 exists to prevent.
    expect(outcome).toEqual({ allowed: true, refundCents: 62_000, free: true });
  });

  it('treats the boundary as still free', () => {
    const exactly24h = request({ startsAt: new Date('2026-06-16T10:00:00Z') });

    expect(evaluateCancellation(exactly24h, NOW)).toMatchObject({ free: true });
  });

  it('refunds nothing once the window has passed', () => {
    // The operator has committed a vehicle and a guide by this point.
    const tooLate = request({ startsAt: new Date('2026-06-16T09:00:00Z') });

    expect(evaluateCancellation(tooLate, NOW)).toEqual({
      allowed: true,
      refundCents: 0,
      free: false,
    });
  });

  it('honours a stricter operator policy', () => {
    // Two days out: inside the default 24-hour window, but outside a 72-hour
    // one — so the operator's stricter policy is what decides.
    const twoDaysOut = new Date('2026-06-17T10:00:00Z');

    expect(evaluateCancellation(request({ startsAt: twoDaysOut }), NOW)).toMatchObject({
      free: true,
    });

    expect(
      evaluateCancellation(
        request({ startsAt: twoDaysOut, policy: { freeUntilHoursBefore: 72 } }),
        NOW,
      ),
    ).toMatchObject({ free: false, refundCents: 0 });
  });

  it.each([['EXECUTED'], ['NO_SHOW']] as const)(
    'refuses to cancel a booking already marked %s',
    (status) => {
      expect(evaluateCancellation(request({ status }), NOW)).toEqual({
        allowed: false,
        reason: 'ALREADY_EXECUTED',
      });
    },
  );

  it('refuses to cancel twice', () => {
    expect(evaluateCancellation(request({ status: 'CANCELLED' }), NOW)).toEqual({
      allowed: false,
      reason: 'ALREADY_CANCELLED',
    });
  });

  it('refuses to cancel a departure that has left', () => {
    const departed = request({ startsAt: new Date('2026-06-14T09:00:00Z') });

    expect(evaluateCancellation(departed, NOW)).toEqual({ allowed: false, reason: 'DEPARTED' });
  });
});

describe('currency display', () => {
  it('returns the rate and its margin so both can be shown (RG-164)', () => {
    const display = convertForDisplay(62_000, 'EUR', 0.092, 250);

    // A hidden exchange margin is a fee by another name, and the proposition of
    // the platform is that the price shown is the price paid.
    expect(display.marginBps).toBe(250);
    expect(display.rate).toBeCloseTo(0.0943, 5);
    expect(display.displayedCurrency).toBe('EUR');
  });

  it('always settles in dirhams', () => {
    expect(convertForDisplay(62_000, 'USD', 0.1, 250).settlementCurrency).toBe('MAD');
    expect(convertForDisplay(62_000, 'USD', 0.1, 250).settlementCents).toBe(62_000);
  });

  it('offers a rate confirmed inside the window, and stops at its edge', () => {
    const now = new Date('2026-08-31T12:00:00Z');
    const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

    expect(isRateFresh(daysAgo(0), now)).toBe(true);
    expect(isRateFresh(daysAgo(FX_RATE_MAX_AGE_DAYS), now)).toBe(true);
    expect(isRateFresh(daysAgo(FX_RATE_MAX_AGE_DAYS + 0.01), now)).toBe(false);
  });

  it('refuses a rate stamped in the future', () => {
    const now = new Date('2026-08-31T12:00:00Z');

    // Clock skew, or a bad import. Either way not a number to quote prices
    // from, and treating it as the freshest rate on file is the worst possible
    // reading of it.
    expect(isRateFresh(new Date(now.getTime() + 3_600_000), now)).toBe(false);
  });

  it('rounds the displayed amount up', () => {
    // Rounding down would leave the platform a centime short of settlement on
    // some conversions, and that gap accumulates.
    const display = convertForDisplay(1_001, 'EUR', 0.1, 0);

    expect(display.displayedCents).toBe(101);
  });

  it('applies no margin when none is configured', () => {
    expect(convertForDisplay(10_000, 'EUR', 0.1, 0).rate).toBe(0.1);
  });
});
