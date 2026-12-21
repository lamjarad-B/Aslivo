import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  availabilitySlots,
  bookings,
  customers,
  experienceI18n,
  operators,
  vouchers,
} from '@aslivo/database';
import {
  decodeVoucher,
  encodeVoucher,
  evaluateScan,
  generateShortCode,
  type ScanMethod,
  type ScanOutcome,
} from '@aslivo/domain';
import { loadApiEnv } from '@aslivo/config';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Vouchers: issuing them, and accepting them at a departure.
 *
 * The scan is the proof of execution and the only thing that makes a payout
 * eligible, so both directions are deliberately strict. A voucher issued
 * wrongly lets a stranger onto a departure; a scan accepted wrongly releases
 * money for a service that may not have happened.
 */

export interface IssuedVoucher {
  voucherId: string;
  shortCode: string;
  qrPayload: string;
}

export type ScanResult =
  | { accepted: true; bookingId: string; reference: string; pax: number; customerName: string }
  | { accepted: false; reason: string };

@Injectable()
export class VoucherService {
  private readonly logger = new Logger(VoucherService.name);
  private readonly signingSecret: string;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    this.signingSecret = loadApiEnv().VOUCHER_SIGNING_SECRET;
  }

  /**
   * Issues the voucher for a confirmed booking.
   *
   * Idempotent: a booking has exactly one voucher, enforced by a unique
   * constraint. Confirmation can be retried — a webhook redelivery, a worker
   * restart — and must not produce a second short code that makes the first
   * one, already in the customer's inbox, stop working.
   */
  async issue(bookingId: string): Promise<IssuedVoucher> {
    const existing = await this.db
      .select({ id: vouchers.id, shortCode: vouchers.shortCode, qrCode: vouchers.qrCode })
      .from(vouchers)
      .where(eq(vouchers.bookingId, bookingId))
      .limit(1);

    if (existing[0]) {
      return {
        voucherId: existing[0].id,
        shortCode: existing[0].shortCode,
        qrPayload: existing[0].qrCode,
      };
    }

    const [booking] = await this.db
      .select({
        reference: bookings.reference,
        paxAdult: bookings.paxAdult,
        paxChild: bookings.paxChild,
        startsAt: availabilitySlots.startsAt,
      })
      .from(bookings)
      .innerJoin(availabilitySlots, eq(availabilitySlots.id, bookings.slotId))
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (!booking) throw new Error(`Cannot issue a voucher for unknown booking ${bookingId}`);

    const qrPayload = encodeVoucher(
      {
        bookingReference: booking.reference,
        slotStartsAt: booking.startsAt.toISOString(),
        pax: booking.paxAdult + booking.paxChild,
      },
      this.signingSecret,
    );

    // A collision on the six-digit code is unlikely but not impossible, and the
    // unique constraint would reject the insert. Retrying with a fresh code is
    // cheaper than widening the code, which a guide has to read aloud.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const shortCode = generateShortCode();

      const inserted = await this.db
        .insert(vouchers)
        .values({ bookingId, qrCode: qrPayload, shortCode })
        .onConflictDoNothing()
        .returning({ id: vouchers.id });

      if (inserted[0]) {
        this.logger.log({ bookingId, reference: booking.reference }, 'Voucher issued');
        return { voucherId: inserted[0].id, shortCode, qrPayload };
      }

      // Either the code collided or another worker issued concurrently. Re-read
      // before generating again: if it was the latter, that voucher is the one.
      const raced = await this.db
        .select({ id: vouchers.id, shortCode: vouchers.shortCode, qrCode: vouchers.qrCode })
        .from(vouchers)
        .where(eq(vouchers.bookingId, bookingId))
        .limit(1);

      if (raced[0]) {
        return {
          voucherId: raced[0].id,
          shortCode: raced[0].shortCode,
          qrPayload: raced[0].qrCode,
        };
      }
    }

    throw new Error(`Could not allocate a unique short code for booking ${bookingId}`);
  }

  /**
   * Accepts a voucher at a departure.
   *
   * The scan is recorded inside a transaction that also marks the booking
   * executed, and only if it was not already scanned. Without that, two guides
   * scanning the same group at the same moment would each record an execution,
   * and the operator would be paid twice.
   */
  async scan(input: {
    code: string;
    method: ScanMethod;
    reference?: string;
    scannedBy: string;
    operatorId: string;
    now?: Date;
  }): Promise<ScanResult> {
    const now = input.now ?? new Date();

    // A QR payload carries its own signature, so it can be trusted before any
    // lookup. A short code cannot — it is matched against the database, scoped
    // to the operator doing the scanning so one operator cannot check in
    // another's customers.
    let reference: string | null = null;

    if (input.method === 'QR') {
      const decoded = decodeVoucher(input.code, this.signingSecret);
      if (!decoded.valid) return { accepted: false, reason: decoded.reason };
      reference = decoded.payload.bookingReference;
    }

    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          voucherId: vouchers.id,
          scannedAt: vouchers.scannedAt,
          bookingId: bookings.id,
          reference: bookings.reference,
          status: bookings.status,
          paxAdult: bookings.paxAdult,
          paxChild: bookings.paxChild,
          startsAt: availabilitySlots.startsAt,
          customerName: customers.fullName,
        })
        .from(vouchers)
        .innerJoin(bookings, eq(bookings.id, vouchers.bookingId))
        .innerJoin(availabilitySlots, eq(availabilitySlots.id, bookings.slotId))
        .innerJoin(customers, eq(customers.id, bookings.customerId))
        .where(
          and(
            reference
              ? eq(bookings.reference, reference)
              : and(
                  eq(bookings.reference, input.reference ?? ''),
                  eq(vouchers.shortCode, input.code.trim()),
                ),
            // Scoped to the operator: a code alone must not let one operator
            // check in another's customers.
            eq(bookings.operatorId, input.operatorId),
          ),
        )
        // Serialises two guides scanning the same group at the same moment.
        .for('update')
        .limit(1);

      if (!row) return { accepted: false, reason: 'NOT_FOUND' };

      const outcome: ScanOutcome = evaluateScan(
        {
          // The database names four kinds of cancellation and a refund; the
          // scan rule knows one. Passed through raw, a cancelled voucher was
          // refused as "not confirmed", which tells the guide nothing useful.
          bookingStatus:
            row.status.startsWith('CANCELLED') || row.status === 'REFUNDED'
              ? 'CANCELLED'
              : (row.status as 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'NO_SHOW'),
          slotStartsAt: row.startsAt,
          alreadyScannedAt: row.scannedAt,
        },
        now,
      );

      if (!outcome.accepted) return { accepted: false, reason: outcome.reason };

      await tx
        .update(vouchers)
        .set({ scannedAt: now, scannedBy: input.scannedBy, scanMethod: input.method })
        .where(eq(vouchers.id, row.voucherId));

      await tx
        .update(bookings)
        .set({ status: 'EXECUTED', executedAt: now })
        .where(eq(bookings.id, row.bookingId));

      this.logger.log(
        { bookingId: row.bookingId, method: input.method },
        'Voucher scanned — execution recorded',
      );

      return {
        accepted: true,
        bookingId: row.bookingId,
        reference: row.reference,
        pax: row.paxAdult + row.paxChild,
        customerName: row.customerName,
      };
    });
  }

  /** Everything the PDF needs, in the traveller's language. */
  async documentData(bookingId: string, locale: 'fr' | 'en') {
    const [row] = await this.db
      .select({
        reference: bookings.reference,
        shortCode: vouchers.shortCode,
        qrPayload: vouchers.qrCode,
        paxAdult: bookings.paxAdult,
        paxChild: bookings.paxChild,
        startsAt: availabilitySlots.startsAt,
        customerName: customers.fullName,
        operatorName: operators.legalName,
        operatorPhone: operators.phone,
        title: experienceI18n.title,
        meetingInstructions: experienceI18n.meetingInstructions,
      })
      .from(vouchers)
      .innerJoin(bookings, eq(bookings.id, vouchers.bookingId))
      .innerJoin(availabilitySlots, eq(availabilitySlots.id, bookings.slotId))
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .innerJoin(operators, eq(operators.id, bookings.operatorId))
      .leftJoin(
        experienceI18n,
        and(
          eq(experienceI18n.experienceId, bookings.experienceId),
          eq(experienceI18n.lang, sql`${locale}::language`),
        ),
      )
      .where(eq(vouchers.bookingId, bookingId))
      .limit(1);

    return row ?? null;
  }
}
