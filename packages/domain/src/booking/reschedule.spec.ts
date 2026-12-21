import { describe, expect, it } from 'vitest';
import {
  MAX_SELF_SERVICE_MOVES,
  RESCHEDULE_CUTOFF_HOURS,
  evaluateReschedule,
  selfServiceRescheduleOffer,
  type RescheduleRequest,
} from './reschedule';
import { DEFAULT_POLICY } from './cancellation';

const NOW = new Date('2026-08-29T12:00:00Z');
const inHours = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

function request(overrides: Partial<RescheduleRequest> = {}): RescheduleRequest {
  return {
    status: 'CONFIRMED',
    movesUsed: 0,
    currentSlotId: 'slot-a',
    currentStartsAt: inHours(72),
    currentExperienceId: 'exp-1',
    targetSlotId: 'slot-b',
    targetStartsAt: inHours(96),
    targetExperienceId: 'exp-1',
    paidCents: 50_000,
    targetPriceCents: 50_000,
    policy: DEFAULT_POLICY,
    ...overrides,
  };
}

describe('self-service date change (EF-167)', () => {
  it('allows a straightforward move', () => {
    expect(evaluateReschedule(request(), NOW)).toEqual({
      allowed: true,
      refundCents: 0,
      free: true,
    });
  });

  it('refuses a booking that already ran', () => {
    expect(evaluateReschedule(request({ status: 'EXECUTED' }), NOW)).toEqual({
      allowed: false,
      reason: 'ALREADY_EXECUTED',
    });
    expect(evaluateReschedule(request({ status: 'NO_SHOW' }), NOW)).toEqual({
      allowed: false,
      reason: 'ALREADY_EXECUTED',
    });
  });

  it('refuses a booking that is not live', () => {
    expect(evaluateReschedule(request({ status: 'CANCELLED' }), NOW)).toEqual({
      allowed: false,
      reason: 'NOT_CONFIRMED',
    });
    expect(evaluateReschedule(request({ status: 'PENDING' }), NOW)).toEqual({
      allowed: false,
      reason: 'NOT_CONFIRMED',
    });
  });

  it('refuses a move onto the same departure', () => {
    expect(evaluateReschedule(request({ targetSlotId: 'slot-a' }), NOW)).toEqual({
      allowed: false,
      reason: 'SAME_SLOT',
    });
  });

  it('refuses a move to a different experience', () => {
    // A different experience means possibly a different operator, and with them
    // a different commission channel, cancellation policy and payout. Allowing
    // it here would quietly rewrite all three.
    expect(evaluateReschedule(request({ targetExperienceId: 'exp-2' }), NOW)).toEqual({
      allowed: false,
      reason: 'DIFFERENT_EXPERIENCE',
    });
  });

  it('refuses once the original departure has left', () => {
    expect(evaluateReschedule(request({ currentStartsAt: inHours(-1) }), NOW)).toEqual({
      allowed: false,
      reason: 'DEPARTED',
    });
  });

  it('refuses a target in the past', () => {
    expect(evaluateReschedule(request({ targetStartsAt: inHours(-1) }), NOW)).toEqual({
      allowed: false,
      reason: 'TARGET_IN_PAST',
    });
  });

  it('allows a move exactly at the cutoff', () => {
    const atCutoff = request({ currentStartsAt: inHours(RESCHEDULE_CUTOFF_HOURS) });

    expect(evaluateReschedule(atCutoff, NOW)).toMatchObject({ allowed: true });
  });

  it('refuses a move inside the cutoff', () => {
    const tooLate = request({ currentStartsAt: inHours(RESCHEDULE_CUTOFF_HOURS - 0.5) });

    expect(evaluateReschedule(tooLate, NOW)).toEqual({ allowed: false, reason: 'TOO_LATE' });
  });

  it('is more generous than cancellation, on purpose', () => {
    // Twelve hours before departure a refund is refused — the operator has
    // committed a vehicle. A move costs them nothing and keeps the sale, so
    // refusing it would protect nobody.
    const late = request({ currentStartsAt: inHours(12) });
    const outcome = evaluateReschedule(late, NOW);

    expect(outcome).toMatchObject({ allowed: true });
    // Outside the free cancellation window, and still permitted.
    expect(outcome.allowed && outcome.free).toBe(false);
  });

  it('allows exactly one move', () => {
    expect(evaluateReschedule(request({ movesUsed: 0 }), NOW)).toMatchObject({ allowed: true });
    expect(evaluateReschedule(request({ movesUsed: MAX_SELF_SERVICE_MOVES }), NOW)).toEqual({
      allowed: false,
      reason: 'LIMIT_REACHED',
    });
  });

  it('refuses a move to a dearer date', () => {
    // No payment top-up flow exists. Absorbing the difference would let a
    // traveller book the cheapest date of the year and move to New Year's Eve
    // for nothing, with the operator carrying it.
    const dearer = request({ targetPriceCents: 65_000 });

    expect(evaluateReschedule(dearer, NOW)).toEqual({
      allowed: false,
      reason: 'PRICE_INCREASED',
    });
  });

  it('refunds the difference on a cheaper date', () => {
    // Keeping it would mean the platform profits from the traveller's
    // inconvenience, which is not a trade anyone agreed to.
    const cheaper = request({ targetPriceCents: 40_000 });

    expect(evaluateReschedule(cheaper, NOW)).toEqual({
      allowed: true,
      refundCents: 10_000,
      free: true,
    });
  });

  it('keeps the discount on a move to a departure at the same price', () => {
    // 1,000 MAD less a 100 MAD promotion: 900 paid, and the new date still
    // costs 1,000 at list price.
    const discounted = request({
      paidCents: 90_000,
      targetPriceCents: 100_000,
      discountCents: 10_000,
    });

    expect(evaluateReschedule(discounted, NOW)).toEqual({
      allowed: true,
      refundCents: 0,
      free: true,
    });
  });

  it('still refuses a dearer date on a discounted booking', () => {
    const dearer = request({
      paidCents: 90_000,
      targetPriceCents: 100_100,
      discountCents: 10_000,
    });

    expect(evaluateReschedule(dearer, NOW)).toEqual({
      allowed: false,
      reason: 'PRICE_INCREASED',
    });
  });

  it('refunds no more than was paid on a fully discounted booking', () => {
    const free = request({ paidCents: 0, targetPriceCents: 40_000, discountCents: 50_000 });

    expect(evaluateReschedule(free, NOW)).toEqual({ allowed: true, refundCents: 0, free: true });
  });

  it('reports the state of the booking before anything else', () => {
    // An executed booking that also names a dearer target must be told it has
    // already run: that is the fact the traveller can act on.
    const executed = request({ status: 'EXECUTED', targetPriceCents: 90_000 });

    expect(evaluateReschedule(executed, NOW)).toEqual({
      allowed: false,
      reason: 'ALREADY_EXECUTED',
    });
  });
});

describe('offering the change at all (EF-167)', () => {
  const booking = (overrides: Partial<Parameters<typeof selfServiceRescheduleOffer>[0]> = {}) => ({
    status: 'CONFIRMED' as const,
    movesUsed: 0,
    currentStartsAt: inHours(72),
    ...overrides,
  });

  it('offers the change on a live booking with time left', () => {
    expect(selfServiceRescheduleOffer(booking(), NOW)).toEqual({ offered: true });
  });

  it('withholds it once the free move is spent', () => {
    expect(selfServiceRescheduleOffer(booking({ movesUsed: MAX_SELF_SERVICE_MOVES }), NOW)).toEqual(
      {
        offered: false,
        reason: 'LIMIT_REACHED',
      },
    );
  });

  it('withholds it inside the cutoff, and offers it just outside', () => {
    expect(
      selfServiceRescheduleOffer(
        booking({ currentStartsAt: inHours(RESCHEDULE_CUTOFF_HOURS - 0.5) }),
        NOW,
      ),
    ).toEqual({ offered: false, reason: 'TOO_LATE' });

    expect(
      selfServiceRescheduleOffer(
        booking({ currentStartsAt: inHours(RESCHEDULE_CUTOFF_HOURS) }),
        NOW,
      ),
    ).toEqual({ offered: true });
  });

  it('withholds it on a booking that is not live, or already ran', () => {
    expect(selfServiceRescheduleOffer(booking({ status: 'CANCELLED' }), NOW)).toEqual({
      offered: false,
      reason: 'NOT_CONFIRMED',
    });
    expect(selfServiceRescheduleOffer(booking({ status: 'EXECUTED' }), NOW)).toEqual({
      offered: false,
      reason: 'ALREADY_EXECUTED',
    });
  });

  /**
   * The guarantee that matters: this must never offer a change the authority
   * would then refuse for a reason that had nothing to do with the target. A
   * traveller shown the control and refused after choosing is worse off than
   * one never shown it.
   */
  it('never offers what evaluateReschedule refuses on the booking alone', () => {
    const cases: Partial<RescheduleRequest>[] = [
      { status: 'CANCELLED' },
      { status: 'EXECUTED' },
      { status: 'NO_SHOW' },
      { status: 'PENDING' },
      { movesUsed: MAX_SELF_SERVICE_MOVES },
      { currentStartsAt: inHours(1) },
      { currentStartsAt: inHours(-1) },
    ];

    for (const overrides of cases) {
      const full = request(overrides);
      const offer = selfServiceRescheduleOffer(
        {
          status: full.status,
          movesUsed: full.movesUsed,
          currentStartsAt: full.currentStartsAt,
        },
        NOW,
      );

      expect(offer.offered, JSON.stringify(overrides)).toBe(false);
      expect(evaluateReschedule(full, NOW).allowed).toBe(false);
    }
  });
});
