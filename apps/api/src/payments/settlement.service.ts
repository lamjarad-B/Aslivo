import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AvailabilityRepository, LedgerRepository, type TransactionScope } from '@aslivo/database';
import {
  PLATFORM_ENTITY_ID,
  assertWellFormed,
  entriesForRefund,
  entriesForSale,
} from '@aslivo/domain';
import { DATABASE, type Db } from '../database/database.module';
import { JobDispatcher } from '../queue/job-dispatcher.service';
import { InvoicingService } from './invoicing.service';
import { RefundService } from './refund.service';

/**
 * Turning a captured payment into confirmed bookings.
 *
 * This is the only place in the traveller funnel where money becomes
 * commitments, and everything about it is shaped by two facts.
 *
 * **It will run more than once.** A provider redelivers webhooks, a worker
 * restarts mid-job, an operator replays an event by hand. So the order row is
 * locked and its status checked inside the transaction: a second run finds a
 * CONFIRMED order and does nothing, rather than issuing a second set of
 * vouchers and a second set of ledger entries against an append-only table
 * where they could never be removed.
 *
 * **A seat can be gone by the time the money arrives.** The reaper releases an
 * expired hold, and a payment authorised thirty seconds earlier lands
 * afterwards. Confirming blindly would oversell the departure; refusing the
 * whole order would cancel departures that are perfectly available. So each
 * line is confirmed on its own, and the lines that lost their seat are
 * cancelled and refunded while the rest stand.
 */

export interface SettlementOutcome {
  orderId: string;
  /**
   * `NOT_PAYABLE`: the order was already closed, or already paid by another
   * payment, when this capture arrived. Nothing is confirmed and the whole
   * capture is owed back.
   */
  status: 'CONFIRMED' | 'PARTIALLY_CANCELLED' | 'CANCELLED' | 'ALREADY_SETTLED' | 'NOT_PAYABLE';
  confirmed: string[];
  /** Lines whose seat was gone by the time the payment arrived. */
  lost: string[];
  refundDueCents: number;
  /** Refund rows written by this settlement, executed after the commit. */
  refundIds: string[];
}

export interface ConfirmOptions {
  /**
   * The captured payment confirming the order. Absent for a fully discounted
   * order, where nothing was charged and so nothing can be owed back.
   */
  paymentId?: string;
  paidInCash?: boolean;
}

/** Index signature: `execute` requires a row shape assignable to a record. */
interface PendingLine extends Record<string, unknown> {
  booking_id: string;
  slot_id: string;
  operator_id: string;
  hold_id: string | null;
  gross_amount_cents: number;
  commission_cents: number;
  discount_cents: number;
  operator_discount_cents: number;
}

@Injectable()
export class SettlementService {
  private readonly logger = new Logger(SettlementService.name);
  private readonly availability: AvailabilityRepository;
  private readonly ledger: LedgerRepository;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly jobs: JobDispatcher,
    private readonly invoicing: InvoicingService,
    private readonly refunds: RefundService,
  ) {
    this.availability = new AvailabilityRepository(db);
    this.ledger = new LedgerRepository(db);
  }

  async confirmOrder(orderId: string, options: ConfirmOptions = {}): Promise<SettlementOutcome> {
    const { paymentId, paidInCash = false } = options;

    const outcome = await this.db.transaction(async (tx): Promise<SettlementOutcome> => {
      // Locked first. Two webhook deliveries arriving together would otherwise
      // both read PENDING and both confirm — and the second set of ledger
      // entries could never be taken back out.
      const orders = await tx.execute<{
        id: string;
        status: string;
        promotion_id: string | null;
        discount_amount_cents: string;
        settled_by_payment_id: string | null;
      }>(sql`
        SELECT id, status, promotion_id, discount_amount_cents, settled_by_payment_id
        FROM orders WHERE id = ${orderId} FOR UPDATE
      `);

      const order = orders[0];
      if (!order) throw new Error(`Settlement for unknown order ${orderId}`);

      if (order.status !== 'PENDING') {
        // A redelivery of the capture that confirmed this order: nothing to do.
        if (!paymentId || order.settled_by_payment_id === paymentId) {
          return {
            orderId,
            status: 'ALREADY_SETTLED',
            confirmed: [],
            lost: [],
            refundDueCents: 0,
            refundIds: [],
          };
        }

        // Any other capture bought nothing. The order was abandoned or reaped
        // before the money landed, or another attempt already paid for it —
        // either way the traveller has been charged for seats they do not
        // hold, and this used to leave that money with the platform in silence.
        const owed = await tx.execute<{ amount_cents: string }>(sql`
          SELECT amount_cents FROM payments WHERE id = ${paymentId}
        `);
        const amountCents = Number(owed[0]?.amount_cents ?? 0);

        const refundId = await this.refunds.scheduleWithin(tx, {
          paymentId,
          bookingId: null,
          amountCents,
          reason: `capture on an order no longer payable (${order.status})`,
          idempotencyKey: `orphan-capture:${paymentId}`,
        });

        return {
          orderId,
          status: 'NOT_PAYABLE',
          confirmed: [],
          lost: [],
          refundDueCents: amountCents,
          refundIds: refundId ? [refundId] : [],
        };
      }

      const lines = await tx.execute<PendingLine>(sql`
        SELECT b.id AS booking_id, b.slot_id, b.operator_id,
               b.gross_amount_cents, b.commission_cents,
               coalesce((b.price_breakdown ->> 'discountCents')::int, 0) AS discount_cents,
               coalesce((b.price_breakdown ->> 'operatorDiscountCents')::int, 0)
                 AS operator_discount_cents,
               -- Matched on the departure, which is unique within an order
               -- because two lines on one departure are refused at validation.
               -- That refusal is what makes this join single-valued.
               (SELECT h.id FROM capacity_holds h
                WHERE h.order_id = b.order_id AND h.slot_id = b.slot_id
                  AND h.released_at IS NULL
                LIMIT 1) AS hold_id
        FROM bookings b
        WHERE b.order_id = ${orderId} AND b.status = 'PENDING'
        ORDER BY b.slot_id
      `);

      const confirmed: string[] = [];
      const lost: string[] = [];
      const refundIds: string[] = [];
      let refundDueCents = 0;

      for (const line of lines) {
        const held = line.hold_id
          ? await this.availability.confirmHoldWithin(tx, line.hold_id, line.booking_id)
          : ({ confirmed: false, reason: 'HOLD_NOT_FOUND' } as const);

        if (!held.confirmed) {
          // The seat went back to the pool before the money arrived. The
          // booking is cancelled with a reason that names the cause, and its
          // amount is owed back — the traveller paid for it.
          await tx.execute(sql`
            UPDATE bookings
            SET status = 'CANCELLED_TIMEOUT', cancelled_at = now(), updated_at = now()
            WHERE id = ${line.booking_id}
          `);

          await this.recordEvent(tx, line.booking_id, 'PENDING', 'CANCELLED_TIMEOUT', held.reason);

          const owedCents = Number(line.gross_amount_cents) - Number(line.discount_cents);

          lost.push(line.booking_id);
          refundDueCents += owedCents;

          // Owed back, and now actually paid back. This amount used to be
          // computed, logged, and kept: the traveller charged for a departure
          // they never held a seat on.
          if (paymentId) {
            const refundId = await this.refunds.scheduleWithin(tx, {
              paymentId,
              bookingId: line.booking_id,
              amountCents: owedCents,
              reason: `seat lost before payment (${held.reason})`,
              idempotencyKey: `lost-seat:${line.booking_id}`,
            });
            if (refundId) refundIds.push(refundId);
          }
          continue;
        }

        await tx.execute(sql`
          UPDATE bookings
          SET status = 'CONFIRMED', confirmed_at = now(), updated_at = now()
          WHERE id = ${line.booking_id}
        `);

        await this.recordEvent(tx, line.booking_id, 'PENDING', 'CONFIRMED', 'payment captured');

        // The accounting, in the same transaction as the confirmation.
        //
        // Not a later job and not a second transaction: the ledger is
        // append-only, so an entry missed in the window between the two could
        // never be inserted where it belongs. Either the booking is confirmed
        // and accounted for, or neither happened.
        const entries = entriesForSale({
          operatorId: line.operator_id,
          platformId: PLATFORM_ENTITY_ID,
          grossAmountCents: Number(line.gross_amount_cents),
          commissionCents: Number(line.commission_cents),
          // No establishment on the web channel, so nothing is rebated.
          hotelRebateCents: 0,
          discountCents: Number(line.discount_cents),
          operatorDiscountCents: Number(line.operator_discount_cents),
          paidInCash,
        });

        assertWellFormed(entries);
        await this.ledger.appendWithin(tx, entries, {
          orderId,
          bookingId: line.booking_id,
        });

        // Both documents, in the same transaction as the confirmation. A
        // booking that is confirmed and paid while its invoices were never
        // raised is a gap discovered at the end of a quarter, by which time the
        // number that should have been used belongs to another sale.
        await this.invoicing.issueForBooking(tx, {
          bookingId: line.booking_id,
          orderId,
          grossAmountCents: Number(line.gross_amount_cents),
          commissionCents: Number(line.commission_cents),
          hotelRebateCents: 0,
          discountCents: Number(line.discount_cents),
        });

        confirmed.push(line.booking_id);
      }

      const status =
        confirmed.length === 0
          ? ('CANCELLED' as const)
          : lost.length === 0
            ? ('CONFIRMED' as const)
            : ('PARTIALLY_CANCELLED' as const);

      await tx.execute(sql`
        UPDATE orders
        SET status = ${status}::order_status,
            confirmed_at = CASE WHEN ${confirmed.length} > 0 THEN now() ELSE confirmed_at END,
            cancelled_at = CASE WHEN ${confirmed.length} = 0 THEN now() ELSE cancelled_at END,
            settled_by_payment_id = ${paymentId ?? null},
            updated_at = now()
        WHERE id = ${orderId}
      `);

      // The campaign's budget is consumed here, not when the code was typed.
      //
      // A code entered on an order that is never paid must not count against
      // the cap: a campaign capped at a hundred would otherwise be exhausted by
      // a hundred abandoned baskets, and the budget is the whole reason for
      // capping it.
      if (order.promotion_id && confirmed.length > 0) {
        await this.recordRedemption(tx, orderId, order.promotion_id);
      }

      return { orderId, status, confirmed, lost, refundDueCents, refundIds };
    });

    // After the commit, never inside it: the decision is durable before any
    // money moves, and a provider that refuses leaves the row for the sweep.
    if (outcome.refundIds.length > 0) {
      await this.refunds.executeNow(outcome.refundIds);
    }

    if (outcome.status === 'ALREADY_SETTLED') {
      this.logger.log({ orderId }, 'Settlement skipped: order is no longer pending');
      return outcome;
    }

    if (outcome.status === 'NOT_PAYABLE') {
      this.logger.warn(
        { orderId, paymentId, refundDueCents: outcome.refundDueCents },
        'Capture on an order no longer payable; refunded in full',
      );
      return outcome;
    }

    // Outside the transaction on purpose. The booking is confirmed and paid;
    // the voucher is a consequence of that, and an unreachable queue must not
    // roll back a captured payment.
    for (const bookingId of outcome.confirmed) {
      await this.jobs.deliverVoucher(bookingId);
    }

    this.logger.log(
      {
        orderId,
        status: outcome.status,
        confirmed: outcome.confirmed.length,
        lost: outcome.lost.length,
        refundDueCents: outcome.refundDueCents,
      },
      'Order settled',
    );

    return outcome;
  }

  /**
   * Refund entries for a cancelled line.
   *
   * Written in the caller's transaction, beside the status change, for the same
   * reason a sale is: a refund recorded separately from the cancellation it
   * belongs to is a pair that can come apart, and only one half of it can ever
   * be repaired.
   */
  async refundWithin(
    tx: TransactionScope,
    input: {
      orderId: string;
      bookingId: string;
      operatorId: string;
      grossAmountCents: number;
      commissionCents: number;
      refundCents: number;
    },
  ): Promise<void> {
    const [sale] = await tx.execute<{
      discount: number;
      funded: number;
      hotel_id: string | null;
      hotel_commission_cents: number;
      cash: boolean;
      remaining: string;
    }>(sql`
       SELECT coalesce((b.price_breakdown->>'discountCents')::int,0) discount,coalesce((b.price_breakdown->>'operatorDiscountCents')::int,0) funded,
       o.hotel_id,b.hotel_commission_cents,o.payment_method='CASH_ONSITE' cash,bp.remaining FROM bookings b JOIN orders o ON o.id=b.order_id JOIN booking_payments bp ON bp.booking_id=b.id WHERE b.id=${input.bookingId}`);
    const entries = entriesForRefund({
      discountCents: sale!.discount,
      operatorDiscountCents: sale!.funded,
      hotelId: sale!.hotel_id,
      hotelRebateCents: sale!.hotel_commission_cents,
      paidInCash: sale!.cash,
      previousRefundCents: Math.max(
        0,
        input.grossAmountCents - sale!.discount - Number(sale!.remaining) - input.refundCents,
      ),
      operatorId: input.operatorId,
      platformId: PLATFORM_ENTITY_ID,
      grossAmountCents: input.grossAmountCents,
      commissionCents: input.commissionCents,
      refundCents: input.refundCents,
    });

    if (entries.length === 0) return;

    assertWellFormed(entries);
    await this.ledger.appendWithin(tx, entries, {
      orderId: input.orderId,
      bookingId: input.bookingId,
    });
  }

  private async recordEvent(
    tx: TransactionScope,
    bookingId: string,
    from: string,
    to: string,
    reason: string,
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, reason)
      VALUES (${bookingId}, ${from}::booking_status, ${to}::booking_status, 'SYSTEM', ${reason})
    `);
  }

  /**
   * One redemption row, and the counter beside it.
   *
   * `ON CONFLICT DO NOTHING` on the one-per-order unique index makes a replayed
   * settlement harmless, and the counter is only incremented when a row was
   * actually inserted — otherwise a redelivered webhook would spend the
   * campaign twice for a single booking.
   */
  private async recordRedemption(
    tx: TransactionScope,
    orderId: string,
    promotionId: string,
  ): Promise<void> {
    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO promotion_redemptions (promotion_id, order_id, discount_cents,
                                         platform_cents, operator_cents)
      SELECT ${promotionId}, o.id, o.discount_amount_cents,
             o.discount_amount_cents - coalesce(sum(
               coalesce((b.price_breakdown ->> 'operatorDiscountCents')::int, 0)), 0),
             coalesce(sum(coalesce((b.price_breakdown ->> 'operatorDiscountCents')::int, 0)), 0)
      FROM orders o
      JOIN bookings b ON b.order_id = o.id
      WHERE o.id = ${orderId} AND o.discount_amount_cents > 0
      GROUP BY o.id, o.discount_amount_cents
      ON CONFLICT (order_id) DO NOTHING
      RETURNING id
    `);

    if (inserted.length > 0) {
      await tx.execute(sql`
        UPDATE promotions SET redemptions = redemptions + 1, updated_at = now()
        WHERE id = ${promotionId}
      `);
    }
  }
}
