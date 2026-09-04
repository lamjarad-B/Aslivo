import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Vouchers and proof of execution.
 *
 * The voucher must work in the conditions the customer is actually in: in the
 * Atlas with no signal, on a phone with no local SIM, on hotel wifi that drops.
 * Three independent mechanisms, so no single failure leaves anyone stranded at
 * a meeting point — a PDF in the gallery, a page cached by the service worker,
 * and a six-digit code that can be read out loud.
 */

/**
 * Six digits, quotable over the phone.
 *
 * Short enough for a guide to read back over a bad line, and paired with the
 * booking reference at scan time so guessing one gains nothing on its own.
 */
export const SHORT_CODE_LENGTH = 6;

export function generateShortCode(): string {
  // randomInt, not Math.random: a predictable code is one a stranger can
  // present at a departure.
  //
  // And randomInt rather than `randomBytes(1)[0] % 10`, which is the same idea
  // with a lean in it: 256 is not a multiple of 10, so the digits 0-5 come up
  // 26 times in 256 against 25 for 6-9. Six digits of that is a fraction of a
  // bit, but this is the credential the whole voucher pair rests on and an
  // unbiased draw costs nothing.
  let code = '';
  while (code.length < SHORT_CODE_LENGTH) {
    code += randomInt(10).toString();
  }
  return code;
}

/**
 * The QR payload.
 *
 * Signed rather than opaque: an operator scanning in the desert with no signal
 * must be able to tell a genuine voucher from a screenshot of someone else's,
 * without asking the server. The signature is verified offline; the booking is
 * still reconciled when connectivity returns.
 */
export interface VoucherPayload {
  bookingReference: string;
  slotStartsAt: string;
  pax: number;
}

export function encodeVoucher(payload: VoucherPayload, secret: string): string {
  const body = `${payload.bookingReference}|${payload.slotStartsAt}|${payload.pax}`;
  const signature = createHmac('sha256', secret).update(body).digest('base64url').slice(0, 24);

  return `${body}|${signature}`;
}

export type VoucherDecodeResult =
  | { valid: true; payload: VoucherPayload }
  | { valid: false; reason: 'MALFORMED' | 'BAD_SIGNATURE' };

export function decodeVoucher(encoded: string, secret: string): VoucherDecodeResult {
  const parts = encoded.split('|');
  if (parts.length !== 4) return { valid: false, reason: 'MALFORMED' };

  const [bookingReference, slotStartsAt, paxRaw, signature] = parts as [
    string,
    string,
    string,
    string,
  ];

  const pax = Number(paxRaw);
  if (!Number.isInteger(pax) || pax <= 0) return { valid: false, reason: 'MALFORMED' };

  const body = `${bookingReference}|${slotStartsAt}|${paxRaw}`;
  const expected = createHmac('sha256', secret).update(body).digest('base64url').slice(0, 24);

  const provided = Buffer.from(signature, 'utf8');
  const computed = Buffer.from(expected, 'utf8');

  // Length first: timingSafeEqual throws on a mismatch, and the throw would
  // itself leak timing.
  if (provided.length !== computed.length) return { valid: false, reason: 'BAD_SIGNATURE' };
  if (!timingSafeEqual(provided, computed)) return { valid: false, reason: 'BAD_SIGNATURE' };

  return { valid: true, payload: { bookingReference, slotStartsAt, pax } };
}

// -----------------------------------------------------------------------------
// Scanning
// -----------------------------------------------------------------------------

export type ScanMethod = 'QR' | 'SHORT_CODE' | 'MANUAL_ADMIN';

export interface ScanSubject {
  bookingStatus: 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'NO_SHOW' | 'CANCELLED';
  slotStartsAt: Date;
  alreadyScannedAt: Date | null;
}

export type ScanRefusal =
  'NOT_CONFIRMED' | 'ALREADY_SCANNED' | 'CANCELLED' | 'TOO_EARLY' | 'TOO_LATE';

export type ScanOutcome = { accepted: true } | { accepted: false; reason: ScanRefusal };

/** A voucher may be scanned from four hours before departure. */
export const SCAN_WINDOW_BEFORE_MS = 4 * 3_600_000;

/**
 * Closes 48 hours after departure.
 *
 * Long enough for a guide who was out of signal all day, short enough that a
 * booking cannot be marked executed a week later to unlock a payout.
 */
export const SCAN_WINDOW_AFTER_MS = 48 * 3_600_000;

/**
 * Whether a scan may be accepted.
 *
 * The scan is the proof of execution and the only thing that makes a payout
 * eligible, so the conditions are deliberately strict: a scan accepted wrongly
 * releases money for a service that may not have happened.
 */
export function evaluateScan(subject: ScanSubject, now: Date): ScanOutcome {
  if (subject.bookingStatus === 'CANCELLED') {
    return { accepted: false, reason: 'CANCELLED' };
  }

  if (subject.alreadyScannedAt) {
    // Double scanning is usually a guide checking twice, not fraud — but it
    // must not produce a second execution event or a second payout line.
    return { accepted: false, reason: 'ALREADY_SCANNED' };
  }

  if (subject.bookingStatus !== 'CONFIRMED') {
    return { accepted: false, reason: 'NOT_CONFIRMED' };
  }

  const departure = subject.slotStartsAt.getTime();
  const at = now.getTime();

  if (at < departure - SCAN_WINDOW_BEFORE_MS) {
    return { accepted: false, reason: 'TOO_EARLY' };
  }

  if (at > departure + SCAN_WINDOW_AFTER_MS) {
    return { accepted: false, reason: 'TOO_LATE' };
  }

  return { accepted: true };
}

// -----------------------------------------------------------------------------
// Notifications
// -----------------------------------------------------------------------------

export type ReminderKind = 'J_MINUS_2' | 'J_ZERO';

export interface ReminderSchedule {
  kind: ReminderKind;
  sendAt: Date;
}

/**
 * When to remind a customer.
 *
 * J-2 carries the weather and what to wear, which is when it is still useful.
 * J-0 carries the meeting point and an emergency number, three hours ahead —
 * late enough to be current, early enough to travel there.
 */
export function reminderSchedule(slotStartsAt: Date): ReminderSchedule[] {
  return [
    { kind: 'J_MINUS_2', sendAt: new Date(slotStartsAt.getTime() - 2 * 86_400_000) },
    { kind: 'J_ZERO', sendAt: new Date(slotStartsAt.getTime() - 3 * 3_600_000) },
  ];
}

/** Reminders whose moment has passed and which have not yet been sent. */
export function dueReminders(
  schedule: ReminderSchedule[],
  alreadySent: ReminderKind[],
  now: Date,
): ReminderSchedule[] {
  return schedule.filter(
    (reminder) =>
      reminder.sendAt.getTime() <= now.getTime() && !alreadySent.includes(reminder.kind),
  );
}

/**
 * A booking that was never scanned nor manually confirmed.
 *
 * Surfaced to the back-office after 48 hours: it means either the customer did
 * not turn up and no one recorded it, or the service ran and the operator is
 * waiting on a payout that will never come.
 */
export function needsExecutionReview(
  subject: { alreadyScannedAt: Date | null; bookingStatus: ScanSubject['bookingStatus'] },
  slotStartsAt: Date,
  now: Date,
): boolean {
  if (subject.alreadyScannedAt) return false;
  if (subject.bookingStatus !== 'CONFIRMED') return false;

  return now.getTime() > slotStartsAt.getTime() + SCAN_WINDOW_AFTER_MS;
}
