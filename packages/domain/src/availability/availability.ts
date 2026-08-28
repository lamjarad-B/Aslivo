/**
 * Availability: slot generation and bookability.
 *
 * The counters live in one place and are never merged. Held, booked and
 * external seats each mean something different, and collapsing any two would
 * force a data migration over live slots the day shared resources or channel
 * synchronisation arrive.
 */

export interface SlotCounters {
  capacityTotal: number;
  /** Reserved during checkout; released by the reaper on expiry. */
  capacityHeld: number;
  capacityBooked: number;
  /** Declared by the operator as sold on another channel. */
  capacityExternal: number;
}

/**
 * Seats a customer can still take.
 *
 * External declarations count exactly like bookings: the whole point of
 * EF-126 is that a seat sold on another channel is genuinely gone. Treating it
 * as anything softer reintroduces the double-selling the feature removes.
 */
export function seatsAvailable(counters: SlotCounters): number {
  return Math.max(
    0,
    counters.capacityTotal -
      counters.capacityHeld -
      counters.capacityBooked -
      counters.capacityExternal,
  );
}

export function canAccommodate(counters: SlotCounters, pax: number): boolean {
  return pax > 0 && seatsAvailable(counters) >= pax;
}

// -----------------------------------------------------------------------------
// Bookability
// -----------------------------------------------------------------------------

export type SlotStatus = 'OPEN' | 'CLOSED' | 'CANCELLED';

export interface BookabilitySubject {
  status: SlotStatus;
  startsAt: Date;
  counters: SlotCounters;
  /** Minimum lead time before departure, in minutes. */
  cutoffMinutes: number;
  minPax: number;
  maxPax: number;
}

export type BookabilityRefusal =
  | 'SLOT_NOT_OPEN'
  | 'DEPARTED'
  | 'CUTOFF_PASSED'
  | 'BELOW_MIN_PAX'
  | 'ABOVE_MAX_PAX'
  | 'NOT_ENOUGH_SEATS';

export type BookabilityVerdict =
  { bookable: true } | { bookable: false; reason: BookabilityRefusal };

/**
 * Whether a party may book this slot right now.
 *
 * Checks are ordered from most to least fundamental so the refusal a customer
 * sees is the one that actually matters: "this departure has left" is more
 * useful than "not enough seats" for a slot in the past.
 */
export function evaluateBookability(
  subject: BookabilitySubject,
  pax: number,
  now: Date,
): BookabilityVerdict {
  if (subject.status !== 'OPEN') {
    return { bookable: false, reason: 'SLOT_NOT_OPEN' };
  }

  if (subject.startsAt.getTime() <= now.getTime()) {
    return { bookable: false, reason: 'DEPARTED' };
  }

  // The operator needs lead time to organise a vehicle and a guide; a booking
  // taken an hour before a desert departure is a booking that cannot be served.
  const cutoffAt = subject.startsAt.getTime() - subject.cutoffMinutes * 60_000;
  if (now.getTime() >= cutoffAt) {
    return { bookable: false, reason: 'CUTOFF_PASSED' };
  }

  if (pax < subject.minPax) return { bookable: false, reason: 'BELOW_MIN_PAX' };
  if (pax > subject.maxPax) return { bookable: false, reason: 'ABOVE_MAX_PAX' };

  if (!canAccommodate(subject.counters, pax)) {
    return { bookable: false, reason: 'NOT_ENOUGH_SEATS' };
  }

  return { bookable: true };
}

// -----------------------------------------------------------------------------
// Slot generation
// -----------------------------------------------------------------------------

export interface RecurrenceRule {
  /** ISO weekdays, 1 = Monday through 7 = Sunday. */
  daysOfWeek: number[];
  /** "HH:MM" in the venue's local time. */
  startTime: string;
  capacity: number;
  validFrom: Date;
  validTo: Date;
}

export type ExceptionAction = 'CLOSED' | 'CAPACITY_OVERRIDE';

export interface SlotException {
  /** Calendar day the exception applies to. */
  date: Date;
  action: ExceptionAction;
  capacity?: number;
}

export interface GeneratedSlot {
  startsAt: Date;
  capacityTotal: number;
}

const MS_PER_DAY = 86_400_000;

function toUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** ISO weekday, 1 = Monday, so it matches the stored `days_of_week`. */
export function isoWeekday(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Expands a recurrence rule into concrete slots.
 *
 * V1 covers simple recurrence only — specific weekdays over a date range.
 * A general calendar engine is deliberately out of scope: it is a large
 * component whose need has not been demonstrated, and simple recurrence covers
 * how operators actually describe their departures today.
 *
 * Exceptions are applied here rather than at read time so a closed day never
 * produces a slot that some other query might still find.
 */
export function generateSlots(
  rule: RecurrenceRule,
  exceptions: SlotException[],
  horizon: { from: Date; to: Date },
): GeneratedSlot[] {
  const [hours, minutes] = parseStartTime(rule.startTime);

  const from = Math.max(toUtcDay(rule.validFrom), toUtcDay(horizon.from));
  const to = Math.min(toUtcDay(rule.validTo), toUtcDay(horizon.to));

  if (from > to) return [];

  const exceptionsByDay = new Map<number, SlotException>();
  for (const exception of exceptions) {
    exceptionsByDay.set(toUtcDay(exception.date), exception);
  }

  const slots: GeneratedSlot[] = [];

  for (let day = from; day <= to; day += MS_PER_DAY) {
    const date = new Date(day);

    if (!rule.daysOfWeek.includes(isoWeekday(date))) continue;

    const exception = exceptionsByDay.get(day);
    if (exception?.action === 'CLOSED') continue;

    const capacity =
      exception?.action === 'CAPACITY_OVERRIDE' && exception.capacity !== undefined
        ? exception.capacity
        : rule.capacity;

    // A capacity override of zero is a closure expressed differently; emitting
    // a zero-seat slot would show a bookable departure that can never be booked.
    if (capacity <= 0) continue;

    slots.push({
      startsAt: new Date(day + hours * 3_600_000 + minutes * 60_000),
      capacityTotal: capacity,
    });
  }

  return slots;
}

function parseStartTime(startTime: string): [number, number] {
  const match = /^(\d{1,2}):(\d{2})$/.exec(startTime);
  if (!match) {
    throw new Error(`Invalid start time "${startTime}": expected HH:MM`);
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (hours > 23 || minutes > 59) {
    throw new Error(`Invalid start time "${startTime}": outside a valid day`);
  }

  return [hours, minutes];
}

// -----------------------------------------------------------------------------
// Guaranteed departure
// -----------------------------------------------------------------------------

/**
 * Whether a departure below its minimum headcount must be cancelled.
 *
 * `minPaxToConfirm` of zero means the departure is guaranteed and runs however
 * few people booked. Otherwise the decision is taken at J-1, late enough to
 * give stragglers a chance and early enough for a refund to be useful.
 */
export function shouldCancelForMinPax(
  minPaxToConfirm: number,
  bookedPax: number,
  startsAt: Date,
  now: Date,
): boolean {
  if (minPaxToConfirm <= 0) return false;
  if (bookedPax >= minPaxToConfirm) return false;

  const oneDayBefore = startsAt.getTime() - MS_PER_DAY;
  return now.getTime() >= oneDayBefore;
}
