import { describe, expect, it } from 'vitest';
import {
  SCAN_WINDOW_AFTER_MS,
  SHORT_CODE_LENGTH,
  decodeVoucher,
  dueReminders,
  encodeVoucher,
  evaluateScan,
  generateShortCode,
  needsExecutionReview,
  reminderSchedule,
  type ScanSubject,
} from './voucher';

const SECRET = 'voucher-signing-secret';

const payload = {
  bookingReference: 'ASL-2026-0001234',
  slotStartsAt: '2026-06-20T09:00:00.000Z',
  pax: 2,
};

describe('short code', () => {
  it('is six digits', () => {
    expect(generateShortCode()).toMatch(/^\d{6}$/);
    expect(SHORT_CODE_LENGTH).toBe(6);
  });

  it('varies between calls', () => {
    // A predictable code is one a stranger can present at a departure.
    const codes = new Set(Array.from({ length: 50 }, () => generateShortCode()));

    expect(codes.size).toBeGreaterThan(40);
  });
});

describe('voucher encoding', () => {
  it('round-trips a valid voucher', () => {
    const decoded = decodeVoucher(encodeVoucher(payload, SECRET), SECRET);

    expect(decoded).toEqual({ valid: true, payload });
  });

  it('rejects a tampered participant count', () => {
    // The obvious attack: turn a booking for two into a booking for six at the
    // meeting point, where nobody can check against the server.
    const encoded = encodeVoucher(payload, SECRET);
    const tampered = encoded.replace('|2|', '|6|');

    expect(decodeVoucher(tampered, SECRET)).toEqual({ valid: false, reason: 'BAD_SIGNATURE' });
  });

  it('rejects a tampered reference', () => {
    const encoded = encodeVoucher(payload, SECRET);
    const tampered = encoded.replace('0001234', '0009999');

    expect(decodeVoucher(tampered, SECRET)).toEqual({ valid: false, reason: 'BAD_SIGNATURE' });
  });

  it('rejects a voucher signed with another secret', () => {
    const foreign = encodeVoucher(payload, 'a-different-secret');

    expect(decodeVoucher(foreign, SECRET)).toEqual({ valid: false, reason: 'BAD_SIGNATURE' });
  });

  it.each([
    ['an empty string', ''],
    ['too few parts', 'ASL-2026-0001234|2026-06-20'],
    ['a non-numeric participant count', 'ASL|2026-06-20|deux|sig'],
    ['a zero participant count', 'ASL|2026-06-20|0|sig'],
  ])('rejects %s without throwing', (_label, encoded) => {
    // A guide scanning a damaged or foreign QR must get a refusal, not a crash.
    expect(() => decodeVoucher(encoded, SECRET)).not.toThrow();
    expect(decodeVoucher(encoded, SECRET).valid).toBe(false);
  });

  it('can be verified offline', () => {
    // The whole point: an operator in the desert with no signal must be able to
    // tell a genuine voucher from a screenshot of someone else's.
    const encoded = encodeVoucher(payload, SECRET);

    expect(decodeVoucher(encoded, SECRET).valid).toBe(true);
  });
});

describe('scanning', () => {
  const DEPARTURE = new Date('2026-06-20T09:00:00Z');

  function subject(overrides: Partial<ScanSubject> = {}): ScanSubject {
    return {
      bookingStatus: 'CONFIRMED',
      slotStartsAt: DEPARTURE,
      alreadyScannedAt: null,
      ...overrides,
    };
  }

  it('accepts a scan at departure', () => {
    expect(evaluateScan(subject(), DEPARTURE)).toEqual({ accepted: true });
  });

  it('accepts a scan shortly before departure', () => {
    // Guests arrive early; the guide checks them in as they turn up.
    const twoHoursBefore = new Date(DEPARTURE.getTime() - 2 * 3_600_000);

    expect(evaluateScan(subject(), twoHoursBefore)).toEqual({ accepted: true });
  });

  it('refuses a scan the day before', () => {
    const dayBefore = new Date(DEPARTURE.getTime() - 86_400_000);

    expect(evaluateScan(subject(), dayBefore)).toEqual({ accepted: false, reason: 'TOO_EARLY' });
  });

  it('accepts a late scan by a guide who was out of signal', () => {
    const nextDay = new Date(DEPARTURE.getTime() + 20 * 3_600_000);

    expect(evaluateScan(subject(), nextDay)).toEqual({ accepted: true });
  });

  it('refuses a scan after the window closes', () => {
    // A booking marked executed a week later would unlock a payout for a
    // service nobody can still verify happened.
    const muchLater = new Date(DEPARTURE.getTime() + SCAN_WINDOW_AFTER_MS + 3_600_000);

    expect(evaluateScan(subject(), muchLater)).toEqual({ accepted: false, reason: 'TOO_LATE' });
  });

  it('refuses to scan the same voucher twice', () => {
    // Usually a guide checking twice rather than fraud — but it must not
    // produce a second execution event or a second payout line.
    const scanned = subject({ alreadyScannedAt: new Date(DEPARTURE.getTime() - 60_000) });

    expect(evaluateScan(scanned, DEPARTURE)).toEqual({
      accepted: false,
      reason: 'ALREADY_SCANNED',
    });
  });

  it('refuses a cancelled booking', () => {
    expect(evaluateScan(subject({ bookingStatus: 'CANCELLED' }), DEPARTURE)).toEqual({
      accepted: false,
      reason: 'CANCELLED',
    });
  });

  it('refuses a booking that was never paid', () => {
    expect(evaluateScan(subject({ bookingStatus: 'PENDING' }), DEPARTURE)).toEqual({
      accepted: false,
      reason: 'NOT_CONFIRMED',
    });
  });

  it('reports cancellation ahead of any other refusal', () => {
    // The guide needs to know the booking is void, not that it was scanned.
    const cancelledAndScanned = subject({
      bookingStatus: 'CANCELLED',
      alreadyScannedAt: new Date(),
    });

    expect(evaluateScan(cancelledAndScanned, DEPARTURE)).toEqual({
      accepted: false,
      reason: 'CANCELLED',
    });
  });
});

describe('reminders', () => {
  const DEPARTURE = new Date('2026-06-20T09:00:00Z');

  it('schedules J-2 and J-0', () => {
    const schedule = reminderSchedule(DEPARTURE);

    expect(schedule.map((r) => r.kind)).toEqual(['J_MINUS_2', 'J_ZERO']);
  });

  it('sends the J-0 reminder three hours ahead', () => {
    // Late enough to be current, early enough to travel to the meeting point.
    const [, dayOf] = reminderSchedule(DEPARTURE);

    expect(dayOf?.sendAt.toISOString()).toBe('2026-06-20T06:00:00.000Z');
  });

  it('returns nothing before either moment', () => {
    const schedule = reminderSchedule(DEPARTURE);
    const wellBefore = new Date('2026-06-10T09:00:00Z');

    expect(dueReminders(schedule, [], wellBefore)).toEqual([]);
  });

  it('returns the J-2 reminder once its moment has passed', () => {
    const schedule = reminderSchedule(DEPARTURE);
    const twoDaysBefore = new Date('2026-06-18T10:00:00Z');

    expect(dueReminders(schedule, [], twoDaysBefore).map((r) => r.kind)).toEqual(['J_MINUS_2']);
  });

  it('never resends a reminder already sent', () => {
    // A job that retries must not message the customer twice.
    const schedule = reminderSchedule(DEPARTURE);
    const dayOf = new Date('2026-06-20T07:00:00Z');

    expect(dueReminders(schedule, ['J_MINUS_2'], dayOf).map((r) => r.kind)).toEqual(['J_ZERO']);
  });

  it('still sends a missed reminder when the job was late', () => {
    // If the worker was down, the J-2 reminder is late but still worth sending.
    const schedule = reminderSchedule(DEPARTURE);
    const dayOf = new Date('2026-06-20T07:00:00Z');

    expect(dueReminders(schedule, [], dayOf)).toHaveLength(2);
  });
});

describe('execution review (RG-180)', () => {
  const DEPARTURE = new Date('2026-06-20T09:00:00Z');

  it('flags a confirmed booking never scanned after 48 hours', () => {
    // Either the customer did not turn up and nobody recorded it, or the
    // service ran and the operator is waiting on a payout that will not come.
    const later = new Date(DEPARTURE.getTime() + SCAN_WINDOW_AFTER_MS + 3_600_000);

    expect(
      needsExecutionReview(
        { alreadyScannedAt: null, bookingStatus: 'CONFIRMED' },
        DEPARTURE,
        later,
      ),
    ).toBe(true);
  });

  it('does not flag a scanned booking', () => {
    const later = new Date(DEPARTURE.getTime() + SCAN_WINDOW_AFTER_MS + 3_600_000);

    expect(
      needsExecutionReview(
        { alreadyScannedAt: DEPARTURE, bookingStatus: 'EXECUTED' },
        DEPARTURE,
        later,
      ),
    ).toBe(false);
  });

  it('does not flag before the window closes', () => {
    const soonAfter = new Date(DEPARTURE.getTime() + 3_600_000);

    expect(
      needsExecutionReview(
        { alreadyScannedAt: null, bookingStatus: 'CONFIRMED' },
        DEPARTURE,
        soonAfter,
      ),
    ).toBe(false);
  });

  it('does not flag a cancelled booking', () => {
    const later = new Date(DEPARTURE.getTime() + SCAN_WINDOW_AFTER_MS + 3_600_000);

    expect(
      needsExecutionReview(
        { alreadyScannedAt: null, bookingStatus: 'CANCELLED' },
        DEPARTURE,
        later,
      ),
    ).toBe(false);
  });
});
