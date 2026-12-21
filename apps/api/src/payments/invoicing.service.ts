import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { TransactionScope } from '@aslivo/database';
import {
  formatInvoiceNumber,
  operatorInvoice,
  platformInvoice,
  type Invoice,
  type InvoiceIssuer,
} from '@aslivo/domain';

/**
 * Issuing the two invoices a confirmed booking produces.
 *
 * Written in the same transaction as the confirmation, for the same reason the
 * ledger entries are: a booking that is confirmed and paid while its documents
 * were never raised is a gap somebody discovers at the end of a quarter, and by
 * then the number that should have been used has been taken by another sale.
 *
 * Each issuer has one counter. Allocating a number and inserting the invoice
 * in the same transaction makes a rolled-back number available again.
 */
@Injectable()
export class InvoicingService {
  private readonly logger = new Logger(InvoicingService.name);

  /**
   * Both documents for one booking.
   *
   * `ON CONFLICT DO NOTHING` on the per-booking-per-issuer index, because
   * confirmation is reached from a webhook and providers redeliver by design.
   * A redelivery must not consume a second number.
   */
  async issueForBooking(
    tx: TransactionScope,
    input: {
      bookingId: string;
      orderId: string;
      grossAmountCents: number;
      commissionCents: number;
      hotelRebateCents: number;
      discountCents: number;
    },
  ): Promise<void> {
    const figures = {
      grossAmountCents: input.grossAmountCents,
      commissionCents: input.commissionCents,
      hotelRebateCents: input.hotelRebateCents,
      discountCents: input.discountCents,
    };

    await this.write(tx, input, 'OPERATOR', operatorInvoice(figures));

    // Only when there is something to invoice. A booking through an operator's
    // own share link carries no commission, and a zero-value invoice consumes a
    // number in a series that is meant to be continuous and meaningful.
    if (input.commissionCents > 0) {
      await this.write(tx, input, 'PLATFORM', platformInvoice(figures));
    }
  }

  private async write(
    tx: TransactionScope,
    input: { bookingId: string; orderId: string },
    issuer: InvoiceIssuer,
    invoice: Invoice,
  ): Promise<void> {
    // Serialize redeliveries before incrementing the issuer's counter.
    await tx.execute(sql`SELECT id FROM bookings WHERE id=${input.bookingId} FOR UPDATE`);
    const [existing] = await tx.execute(
      sql`SELECT id FROM invoices WHERE booking_id=${input.bookingId} AND issuer_type=${issuer}`,
    );
    if (existing) return;
    const [row] = await tx.execute<{ number: string }>(
      sql`UPDATE invoice_counters SET number=number+1 WHERE issuer=${issuer} RETURNING number`,
    );

    const number = formatInvoiceNumber(issuer, new Date().getUTCFullYear(), Number(row!.number));

    await tx.execute(sql`
      INSERT INTO invoices (booking_id, order_id, issuer_type, number,
                            net_cents, vat_cents, amount_cents, vat_rate_bps, currency)
      VALUES (${input.bookingId}, ${input.orderId}, ${issuer}::invoice_issuer_type, ${number},
              ${invoice.netCents}, ${invoice.vatCents}, ${invoice.totalCents},
              ${invoice.vatRateBps}, 'MAD')
    `);

    this.logger.log(
      { bookingId: input.bookingId, issuer, number, totalCents: invoice.totalCents },
      'Invoice issued',
    );
  }
}
