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
 * The numbers come from a database sequence rather than a count. Moroccan tax
 * rules require an unbroken series, and `count(*) + 1` skips a number the first
 * time a transaction rolls back — after which nothing can insert the missing
 * one, and the only remedy is explaining the gap to an auditor.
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
    // Allocated inside the transaction but outside its rollback: a sequence is
    // deliberately non-transactional, which is what makes two concurrent
    // confirmations impossible to give the same number.
    const [row] = await tx.execute<{ number: string }>(sql`
      SELECT nextval(${issuer === 'PLATFORM' ? 'invoice_seq_platform' : 'invoice_seq_operator'})
        AS number
    `);

    const number = formatInvoiceNumber(issuer, new Date().getUTCFullYear(), Number(row!.number));

    await tx.execute(sql`
      INSERT INTO invoices (booking_id, order_id, issuer_type, number,
                            net_cents, vat_cents, amount_cents, vat_rate_bps, currency)
      VALUES (${input.bookingId}, ${input.orderId}, ${issuer}::invoice_issuer_type, ${number},
              ${invoice.netCents}, ${invoice.vatCents}, ${invoice.totalCents},
              ${invoice.vatRateBps}, 'MAD')
      ON CONFLICT (booking_id, issuer_type) WHERE booking_id IS NOT NULL DO NOTHING
    `);

    this.logger.log(
      { bookingId: input.bookingId, issuer, number, totalCents: invoice.totalCents },
      'Invoice issued',
    );
  }
}
