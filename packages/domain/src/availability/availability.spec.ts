import { describe, expect, it } from 'vitest';
import {
  canAccommodate,
  evaluateBookability,
  generateSlots,
  isoWeekday,
  seatsAvailable,
  shouldCancelForMinPax,
  type BookabilitySubject,
  type SlotCounters,
} from './availability';

function counters(overrides: Partial<SlotCounters> = {}): SlotCounters {
  return {
    capacityTotal: 12,
    capacityHeld: 0,
    capacityBooked: 0,
    capacityExternal: 0,
    ...overrides,
  };
}

describe('seatsAvailable', () => {
  it('subtracts held, booked and external seats alike', () => {
    expect(
      seatsAvailable(counters({ capacityHeld: 2, capacityBooked: 3, capacityExternal: 1 })),
    ).toBe(6);
  });

  it('treats an externally sold seat exactly like a booked one', () => {
    // The whole point of the manual declaration is that the seat is genuinely
    // gone; anything softer reintroduces double-selling.
    const external = seatsAvailable(counters({ capacityExternal: 4 }));
    const booked = seatsAvailable(counters({ capacityBooked: 4 }));

    expect(external).toBe(booked);
  });

  it('never reports a negative number of seats', () => {
    expect(seatsAvailable(counters({ capacityBooked: 20 }))).toBe(0);
  });

  it('reports a full slot as zero', () => {
    expect(seatsAvailable(counters({ capacityBooked: 12 }))).toBe(0);
  });
});

describe('canAccommodate', () => {
  it('accepts a party that fits exactly', () => {
    expect(canAccommodate(counters({ capacityBooked: 10 }), 2)).toBe(true);
  });

  it('refuses one seat too many', () => {
    expect(canAccommodate(counters({ capacityBooked: 10 }), 3)).toBe(false);
  });

  it('refuses a party of zero', () => {
    expect(canAccommodate(counters(), 0)).toBe(false);
  });
});

describe('evaluateBookability', () => {
  const NOW = new Date('2026-06-15T08:00:00Z');

  function subject(overrides: Partial<BookabilitySubject> = {}): BookabilitySubject {
    return {
      status: 'OPEN',
      startsAt: new Date('2026-06-20T09:00:00Z'),
      counters: counters(),
      cutoffMinutes: 240,
      minPax: 1,
      maxPax: 12,
      ...overrides,
    };
  }

  it('accepts a valid booking', () => {
    expect(evaluateBookability(subject(), 2, NOW)).toEqual({ bookable: true });
  });

  it.each([['CLOSED'], ['CANCELLED']] as const)('refuses a %s slot', (status) => {
    expect(evaluateBookability(subject({ status }), 2, NOW)).toEqual({
      bookable: false,
      reason: 'SLOT_NOT_OPEN',
    });
  });

  it('refuses a departure that has already left', () => {
    const past = subject({ startsAt: new Date('2026-06-14T09:00:00Z') });

    expect(evaluateBookability(past, 2, NOW)).toEqual({ bookable: false, reason: 'DEPARTED' });
  });

  it('refuses once the lead time has passed', () => {
    // The operator needs time to arrange a vehicle and a guide.
    const soon = subject({ startsAt: new Date('2026-06-15T10:00:00Z'), cutoffMinutes: 240 });

    expect(evaluateBookability(soon, 2, NOW)).toEqual({
      bookable: false,
      reason: 'CUTOFF_PASSED',
    });
  });

  it('accepts a booking just inside the lead time', () => {
    const justInside = subject({
      startsAt: new Date('2026-06-15T12:01:00Z'),
      cutoffMinutes: 240,
    });

    expect(evaluateBookability(justInside, 2, NOW)).toEqual({ bookable: true });
  });

  it('reports departure before capacity for a past slot', () => {
    // "This departure has left" is more useful than "not enough seats".
    const past = subject({
      startsAt: new Date('2026-06-14T09:00:00Z'),
      counters: counters({ capacityBooked: 12 }),
    });

    expect(evaluateBookability(past, 2, NOW)).toEqual({ bookable: false, reason: 'DEPARTED' });
  });

  it('refuses a party below the minimum', () => {
    expect(evaluateBookability(subject({ minPax: 2 }), 1, NOW)).toEqual({
      bookable: false,
      reason: 'BELOW_MIN_PAX',
    });
  });

  it('refuses a party above the maximum', () => {
    expect(evaluateBookability(subject({ maxPax: 4 }), 5, NOW)).toEqual({
      bookable: false,
      reason: 'ABOVE_MAX_PAX',
    });
  });

  it('refuses when seats have run out', () => {
    const full = subject({ counters: counters({ capacityBooked: 11 }) });

    expect(evaluateBookability(full, 2, NOW)).toEqual({
      bookable: false,
      reason: 'NOT_ENOUGH_SEATS',
    });
  });

  it('counts externally declared seats against availability', () => {
    const partlyExternal = subject({
      counters: counters({ capacityTotal: 12, capacityExternal: 11 }),
    });

    expect(evaluateBookability(partlyExternal, 2, NOW)).toEqual({
      bookable: false,
      reason: 'NOT_ENOUGH_SEATS',
    });
  });
});

describe('isoWeekday', () => {
  it.each([
    ['2026-06-15T00:00:00Z', 1],
    ['2026-06-20T00:00:00Z', 6],
    ['2026-06-21T00:00:00Z', 7],
  ])('maps %s to ISO weekday %i', (iso, expected) => {
    // Sunday is 7, not 0, so it matches the stored days_of_week.
    expect(isoWeekday(new Date(iso))).toBe(expected);
  });
});

describe('generateSlots', () => {
  const horizon = {
    from: new Date('2026-06-01T00:00:00Z'),
    to: new Date('2026-06-30T00:00:00Z'),
  };

  const weekly = {
    daysOfWeek: [1, 3],
    startTime: '09:00',
    capacity: 12,
    validFrom: new Date('2026-06-01T00:00:00Z'),
    validTo: new Date('2026-06-30T00:00:00Z'),
  };

  it('emits one slot per matching weekday', () => {
    const slots = generateSlots(weekly, [], horizon);

    // June 2026: five Mondays, four Wednesdays.
    expect(slots).toHaveLength(9);
    expect(slots.every((slot) => [1, 3].includes(isoWeekday(slot.startsAt)))).toBe(true);
  });

  it('applies the start time', () => {
    const [first] = generateSlots(weekly, [], horizon);

    expect(first?.startsAt.getUTCHours()).toBe(9);
    expect(first?.startsAt.getUTCMinutes()).toBe(0);
  });

  it('honours the rule validity window', () => {
    const shortRule = {
      ...weekly,
      validFrom: new Date('2026-06-01T00:00:00Z'),
      validTo: new Date('2026-06-07T00:00:00Z'),
    };

    expect(generateSlots(shortRule, [], horizon)).toHaveLength(2);
  });

  it('clips to the requested horizon', () => {
    const narrow = {
      from: new Date('2026-06-01T00:00:00Z'),
      to: new Date('2026-06-03T00:00:00Z'),
    };

    expect(generateSlots(weekly, [], narrow)).toHaveLength(2);
  });

  it('skips a closed day', () => {
    const exceptions = [{ date: new Date('2026-06-01T00:00:00Z'), action: 'CLOSED' as const }];

    expect(generateSlots(weekly, exceptions, horizon)).toHaveLength(8);
  });

  it('applies a capacity override', () => {
    const exceptions = [
      { date: new Date('2026-06-01T00:00:00Z'), action: 'CAPACITY_OVERRIDE' as const, capacity: 4 },
    ];

    const slots = generateSlots(weekly, exceptions, horizon);

    expect(slots[0]?.capacityTotal).toBe(4);
    expect(slots[1]?.capacityTotal).toBe(12);
  });

  it('treats a zero-capacity override as a closure', () => {
    // A bookable departure with no seats would be shown and never bookable.
    const exceptions = [
      { date: new Date('2026-06-01T00:00:00Z'), action: 'CAPACITY_OVERRIDE' as const, capacity: 0 },
    ];

    expect(generateSlots(weekly, exceptions, horizon)).toHaveLength(8);
  });

  it('returns nothing when the rule does not overlap the horizon', () => {
    const future = {
      from: new Date('2027-01-01T00:00:00Z'),
      to: new Date('2027-01-31T00:00:00Z'),
    };

    expect(generateSlots(weekly, [], future)).toEqual([]);
  });

  it('rejects a malformed start time', () => {
    expect(() => generateSlots({ ...weekly, startTime: '9h' }, [], horizon)).toThrow(
      /expected HH:MM/,
    );
  });

  it('rejects a start time outside a valid day', () => {
    expect(() => generateSlots({ ...weekly, startTime: '25:00' }, [], horizon)).toThrow(
      /outside a valid day/,
    );
  });
});

describe('shouldCancelForMinPax', () => {
  const startsAt = new Date('2026-06-20T09:00:00Z');

  it('never cancels a guaranteed departure', () => {
    // minPaxToConfirm of zero means the departure runs whatever happens.
    const dayBefore = new Date('2026-06-19T10:00:00Z');

    expect(shouldCancelForMinPax(0, 1, startsAt, dayBefore)).toBe(false);
  });

  it('cancels at J-1 when the threshold is not met', () => {
    const dayBefore = new Date('2026-06-19T10:00:00Z');

    expect(shouldCancelForMinPax(4, 2, startsAt, dayBefore)).toBe(true);
  });

  it('does not cancel before J-1', () => {
    // Late bookings are common; deciding early would cancel viable departures.
    const threeDaysBefore = new Date('2026-06-17T10:00:00Z');

    expect(shouldCancelForMinPax(4, 2, startsAt, threeDaysBefore)).toBe(false);
  });

  it('does not cancel once the threshold is met', () => {
    const dayBefore = new Date('2026-06-19T10:00:00Z');

    expect(shouldCancelForMinPax(4, 4, startsAt, dayBefore)).toBe(false);
  });
});
