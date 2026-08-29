import { describe, expect, it } from 'vitest';
import {
  RESOLUTION_TARGET_DAYS,
  SAFETY_RESOLUTION_TARGET_DAYS,
  canTransitionDispute,
  escalatesImmediately,
  isOpen,
  isOverdue,
  refundBorneBy,
  resolutionDueAt,
  summariseDisputes,
  validateResolution,
  type DisputeStatus,
} from './disputes';

const NOW = new Date('2026-08-29T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe('incident escalation (EF-187)', () => {
  it('escalates anything critical, whoever reported it', () => {
    // An injury is not something to triage in the morning.
    expect(escalatesImmediately('CRITICAL', 'OPERATOR')).toBe(true);
    expect(escalatesImmediately('CRITICAL', 'CUSTOMER')).toBe(true);
  });

  it('escalates a major incident reported by a traveller', () => {
    expect(escalatesImmediately('MAJOR', 'CUSTOMER')).toBe(true);
  });

  it('does not escalate a major incident the operator reported themselves', () => {
    // An operator reporting their own problem is usually telling us they have
    // handled it. Escalating that penalises candour, and candour is what keeps
    // them reporting at all.
    expect(escalatesImmediately('MAJOR', 'OPERATOR')).toBe(false);
  });

  it('never escalates a minor incident', () => {
    expect(escalatesImmediately('MINOR', 'CUSTOMER')).toBe(false);
  });
});

describe('resolution deadline', () => {
  it('gives five days by default', () => {
    const due = resolutionDueAt(NOW, 'BILLING');

    expect(due.getTime() - NOW.getTime()).toBe(RESOLUTION_TARGET_DAYS * 86_400_000);
  });

  it('gives a safety claim one day', () => {
    const due = resolutionDueAt(NOW, 'SAFETY');

    expect(due.getTime() - NOW.getTime()).toBe(SAFETY_RESOLUTION_TARGET_DAYS * 86_400_000);
  });

  it('marks an open dispute overdue past its deadline', () => {
    const dispute = {
      status: 'OPEN' as DisputeStatus,
      openedAt: daysAgo(RESOLUTION_TARGET_DAYS + 1),
      reason: 'BILLING' as const,
    };

    expect(isOverdue(dispute, NOW)).toBe(true);
  });

  it('is not overdue exactly on the deadline', () => {
    const dispute = {
      status: 'OPEN' as DisputeStatus,
      openedAt: daysAgo(RESOLUTION_TARGET_DAYS),
      reason: 'BILLING' as const,
    };

    expect(isOverdue(dispute, NOW)).toBe(false);
  });

  it('never marks a settled dispute overdue', () => {
    // It was resolved. Counting it as late for ever would make the overdue
    // figure a running total rather than a queue anyone can clear.
    const dispute = {
      status: 'RESOLVED' as DisputeStatus,
      openedAt: daysAgo(90),
      reason: 'BILLING' as const,
    };

    expect(isOverdue(dispute, NOW)).toBe(false);
  });
});

describe('dispute state machine', () => {
  it('lets an open dispute be picked up', () => {
    expect(canTransitionDispute('OPEN', 'IN_REVIEW')).toBe(true);
  });

  it('lets a review go back and forth with evidence', () => {
    expect(canTransitionDispute('IN_REVIEW', 'AWAITING_EVIDENCE')).toBe(true);
    expect(canTransitionDispute('AWAITING_EVIDENCE', 'IN_REVIEW')).toBe(true);
  });

  it('never reopens a resolved dispute', () => {
    // A refund already paid cannot be un-sent: the ledger is append-only.
    // Reopening is a second refund waiting to happen; a new claim is a new
    // dispute.
    for (const target of ['OPEN', 'IN_REVIEW', 'AWAITING_EVIDENCE', 'CLOSED'] as const) {
      expect(canTransitionDispute('RESOLVED', target), target).toBe(false);
    }
  });

  it('never reopens a closed dispute', () => {
    expect(canTransitionDispute('CLOSED', 'OPEN')).toBe(false);
  });

  it('treats only resolved and closed as settled', () => {
    expect(isOpen('OPEN')).toBe(true);
    expect(isOpen('IN_REVIEW')).toBe(true);
    expect(isOpen('AWAITING_EVIDENCE')).toBe(true);
    expect(isOpen('RESOLVED')).toBe(false);
    expect(isOpen('CLOSED')).toBe(false);
  });
});

describe('resolution validity', () => {
  const base = { status: 'IN_REVIEW' as DisputeStatus, bookingGrossCents: 100_000 };

  it('accepts a full refund of the whole booking', () => {
    expect(validateResolution({ ...base, outcome: 'REFUND_FULL', refundCents: 100_000 })).toEqual({
      valid: true,
    });
  });

  it('refuses a full refund that refunds less than the whole', () => {
    expect(validateResolution({ ...base, outcome: 'REFUND_FULL', refundCents: 60_000 })).toEqual({
      valid: false,
      reason: 'REFUND_REQUIRED',
    });
  });

  it('refuses a partial refund of everything', () => {
    // Otherwise it is a full refund wearing the wrong label, and the label is
    // what the operator and the traveller are told.
    expect(
      validateResolution({ ...base, outcome: 'REFUND_PARTIAL', refundCents: 100_000 }),
    ).toEqual({ valid: false, reason: 'PARTIAL_MUST_BE_PARTIAL' });
  });

  it('refuses a partial refund of nothing', () => {
    expect(validateResolution({ ...base, outcome: 'REFUND_PARTIAL', refundCents: 0 })).toEqual({
      valid: false,
      reason: 'PARTIAL_MUST_BE_PARTIAL',
    });
  });

  it('refuses more than the booking was worth', () => {
    // A slip of a digit in a back-office form writes a ledger entry that cannot
    // be corrected, only offset by another one somebody has to notice first.
    expect(validateResolution({ ...base, outcome: 'REFUND_FULL', refundCents: 1_000_000 })).toEqual(
      { valid: false, reason: 'REFUND_EXCEEDS_BOOKING' },
    );
  });

  it('refuses money attached to a no-refund outcome', () => {
    expect(validateResolution({ ...base, outcome: 'NO_REFUND', refundCents: 5_000 })).toEqual({
      valid: false,
      reason: 'REFUND_NOT_ALLOWED',
    });
  });

  it('refuses to resolve a dispute already settled', () => {
    expect(
      validateResolution({
        ...base,
        status: 'RESOLVED',
        outcome: 'NO_REFUND',
        refundCents: 0,
      }),
    ).toEqual({ valid: false, reason: 'ALREADY_SETTLED' });
  });

  it('requires a goodwill gesture to actually give something', () => {
    expect(validateResolution({ ...base, outcome: 'GOODWILL', refundCents: 0 })).toEqual({
      valid: false,
      reason: 'REFUND_REQUIRED',
    });
  });
});

describe('who bears the refund', () => {
  it('charges a refund to the operator', () => {
    expect(refundBorneBy('REFUND_FULL')).toBe('OPERATOR');
    expect(refundBorneBy('REFUND_PARTIAL')).toBe('OPERATOR');
  });

  it('charges a goodwill gesture to the platform', () => {
    // A goodwill gesture is a platform decision — a marketing cost. Charging it
    // to an operator who did nothing wrong is how operators stop trusting the
    // platform, and operator trust is the asset the model rests on.
    expect(refundBorneBy('GOODWILL')).toBe('PLATFORM');
  });

  it('charges nothing when nothing was refunded', () => {
    expect(refundBorneBy('NO_REFUND')).toBe('NOBODY');
    expect(refundBorneBy('WITHDRAWN')).toBe('NOBODY');
  });
});

describe('operator dispute record', () => {
  const dispute = (overrides: Partial<Parameters<typeof summariseDisputes>[0][number]> = {}) => ({
    status: 'RESOLVED' as DisputeStatus,
    openedAt: daysAgo(10),
    reason: 'BILLING' as const,
    refundCents: 0,
    ...overrides,
  });

  it('counts open and overdue separately', () => {
    const disputes = [
      dispute(),
      dispute({ status: 'OPEN', openedAt: daysAgo(1) }),
      dispute({ status: 'OPEN', openedAt: daysAgo(30) }),
    ];

    const stats = summariseDisputes(disputes, 100, NOW);

    expect(stats).toMatchObject({ total: 3, open: 2, overdue: 1 });
  });

  it('reports a rate per hundred bookings, not a raw count', () => {
    // An operator running two hundred departures a month will have more
    // disputes than one running ten. Ranking on the count punishes them for
    // being busy.
    expect(summariseDisputes([dispute(), dispute()], 200, NOW).ratePerHundredBookings).toBe(1);
  });

  it('reports no rate for an operator with no bookings', () => {
    // "No disputes per hundred bookings" and "no bookings" are different facts,
    // and only one of them is reassuring.
    expect(summariseDisputes([], 0, NOW).ratePerHundredBookings).toBeNull();
  });

  it('totals what was actually refunded', () => {
    const disputes = [dispute({ refundCents: 25_000 }), dispute({ refundCents: 10_000 })];

    expect(summariseDisputes(disputes, 50, NOW).refundedCents).toBe(35_000);
  });
});
