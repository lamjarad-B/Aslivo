import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AvailabilityRepository } from '@aslivo/database';
import { evaluateCancellation } from '@aslivo/domain';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { SettlementService } from '../payments/settlement.service';
import { RefundService } from '../payments/refund.service';

/**
 * Cancelling one line of an order.
 *
 * A line, never the whole order. A cart is N bookings with N operators, and
 * cancelling Tuesday must neither disturb Thursday nor tell Thursday's operator
 * anything about it — that separation is the entire reason an order holds
 * several bookings rather than one aggregated sale.
 *
 * What the traveller gets back is what they actually paid for that line: its
 * gross **less the discount attributed to it**. Refunding the gross would hand
 * back money the platform never received, once per cancelled line, and a
 * heavily discounted cart could then be cancelled line by line for more than it
 * cost.
 */

export interface CancellationResult {
  bookingId: string;
  status: 'CANCELLED';
  refundCents: number;
  /** True when the provider has not yet accepted the refund; it is retried. */
  refundPending: boolean;
  free: boolean;
  seatsReleased: number;
}

@Injectable()
export class CancellationService {
  private readonly logger = new Logger(CancellationService.name);
  private readonly availability: AvailabilityRepository;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly settlement: SettlementService,
    private readonly refunds: RefundService,
  ) {
    this.availability = new AvailabilityRepository(db);
  }

  async cancelLine(input: {
    orderId: string;
    bookingId: string;
    reason?: string;
    /** Who is cancelling. Defaults to the traveller themself. */
    actorType?: 'CUSTOMER' | 'ADMIN';
  }): Promise<CancellationResult> {
    const actorType = input.actorType ?? 'CUSTOMER';
    const rows = await this.db.execute<{
      id: string;
      status: string;
      operator_id: string;
      slot_id: string;
      pax: number;
      late_move: boolean;
      remaining: string;
      gross_amount_cents: number;
      commission_cents: number;
      discount_cents: number;
      starts_at: string;
      cancellation_hours: number;
      payment_id: string | null;
      provider_ref: string | null;
    }>(sql`
      SELECT b.id, b.status::text AS status, b.operator_id, b.slot_id,
             coalesce((b.price_breakdown->>'reservedSeats')::int,(SELECT max(pax) FROM capacity_holds WHERE booking_id=b.id),b.pax_adult+b.pax_child) AS pax,b.late_move,(SELECT remaining FROM booking_payments WHERE booking_id=b.id) AS remaining,
             b.gross_amount_cents, b.commission_cents,
             coalesce((b.price_breakdown ->> 'discountCents')::int, 0) AS discount_cents,
             s.starts_at, e.cancellation_hours,
             p.id AS payment_id, p.provider_ref
      FROM bookings b
      JOIN orders o ON o.id = b.order_id
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      -- The payment that bought the order. Matched on CAPTURED alone, the
      -- second line of a cart found nothing once the first line's refund had
      -- moved the payment to PARTIALLY_REFUNDED, and was cancelled for free.
      LEFT JOIN payments p ON p.id = coalesce(
        o.settled_by_payment_id,
        (SELECT id FROM payments
         WHERE order_id = b.order_id AND status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
         ORDER BY captured_at DESC NULLS LAST LIMIT 1)
      )
      WHERE b.id = ${input.bookingId} AND b.order_id = ${input.orderId}
    `);

    const booking = rows[0];
    // Scoped to the order in the query above: knowing a booking id is not
    // enough, the caller must hold the order's capability URL too.
    if (!booking) throw ApiException.notFound('Booking');

    // An unpaid line holds its seats in `capacity_held`, not `capacity_booked`.
    // Cancelling it through this path decremented the booked counter — seats
    // belonging to travellers who *had* paid — and left the hold in place, so
    // every call manufactured free seats on a departure from a public route.
    // An unpaid checkout is left through `abandon`, which releases the hold.
    if (booking.status === 'PENDING') {
      throw new ApiException(
        'CHANGE_NOT_ALLOWED',
        'Cette ligne n’est pas encore payée : abandonnez la commande pour libérer les places.',
      );
    }

    const outcome = evaluateCancellation(
      {
        status: normaliseStatus(booking.status),
        grossAmountCents: Number(booking.remaining),
        startsAt: new Date(booking.starts_at),
        policy: { freeUntilHoursBefore: Number(booking.cancellation_hours) },
      },
      new Date(),
    );

    if (!outcome.allowed) {
      throw new ApiException('CHANGE_NOT_ALLOWED', `Cancellation refused: ${outcome.reason}`);
    }

    // The refund is **decided** inside the transaction, under the row lock, and
    // paid after it commits. Asking the provider first meant two tabs — or a
    // traveller and a support agent — both reached the provider before either
    // took the lock, and the loser's refund was already paid when it was told
    // "conflict". It also went to whichever simulator happened to be injected
    // rather than to the company that took the money.
    const refunded = booking.late_move ? 0 : outcome.refundCents;
    let refundId: string | null = null;

    const seatsReleased = await this.db.transaction(async (tx) => {
      // Re-read under the row lock. Two tabs, or a traveller and a support
      // agent, must not both cancel.
      const current = await tx.execute<{ status: string }>(sql`
        SELECT status::text AS status FROM bookings WHERE id = ${booking.id} AND slot_id=${booking.slot_id} FOR UPDATE
      `);

      if (current[0]?.status !== booking.status) {
        throw ApiException.conflict('This booking has already changed state');
      }

      await tx.execute(sql`
        UPDATE bookings
        SET status = 'CANCELLED_CUSTOMER', cancelled_at = now(), updated_at = now()
        WHERE id = ${booking.id}
      `);

      await tx.execute(sql`
        INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, reason)
        VALUES (${booking.id}, ${booking.status}::booking_status, 'CANCELLED_CUSTOMER',
                ${actorType}, ${input.reason ?? 'cancelled by the traveller'})
      `);

      // The seat goes back to the pool. A confirmed booking took a *booked*
      // seat rather than a held one, so this is the counter that must come
      // down — decrementing the wrong one would leave the departure looking
      // full for ever.
      const released = await tx.execute<{ id: string }>(sql`
        UPDATE availability_slots
        SET capacity_booked = GREATEST(0, capacity_booked - ${booking.pax}), updated_at = now()
        WHERE id = ${booking.slot_id}
        RETURNING id
      `);

      // The last traveller off a departure frees its vehicle and guide.
      await this.availability.releaseIdleAllocationsWithin(tx, booking.slot_id);

      if (refunded > 0 && booking.payment_id) {
        // Owed, not yet paid: executed against the provider after the commit.
        refundId = await this.refunds.scheduleWithin(tx, {
          paymentId: booking.payment_id,
          bookingId: booking.id,
          amountCents: refunded,
          reason: input.reason ?? 'customer cancellation',
          idempotencyKey: `cancel:${booking.id}`,
        });

        // In the same transaction as the status change, for the same reason a
        // sale is: a refund recorded apart from the cancellation it belongs to
        // is a pair that can come apart, and the ledger half can never be
        // repaired.
      } else if (refunded > 0) {
        await this.refunds.manualWithin(tx, {
          bookingId: booking.id,
          amountCents: refunded,
          reason: 'Annulation au comptoir',
          idempotencyKey: `cancel:${booking.id}`,
        });
      }
      if (
        refunded > 0 ||
        (booking.discount_cents > 0 && booking.discount_cents === booking.gross_amount_cents)
      ) {
        await this.settlement.refundWithin(tx, {
          orderId: input.orderId,
          bookingId: booking.id,
          operatorId: booking.operator_id,
          grossAmountCents: Number(booking.gross_amount_cents),
          commissionCents: Number(booking.commission_cents),
          refundCents: refunded,
        });
      }

      // The order follows its lines: still confirmed while any line stands,
      // partially cancelled otherwise. Nothing here ever reasons about the
      // order's money — that stays on the lines, where each operator's share
      // is independent of the others'.
      await tx.execute(sql`
        UPDATE orders o
        SET status = CASE
              WHEN NOT EXISTS (
                SELECT 1 FROM bookings b
                WHERE b.order_id = o.id AND b.status IN ('PENDING', 'CONFIRMED', 'EXECUTED')
              ) THEN 'CANCELLED'::order_status
              ELSE 'PARTIALLY_CANCELLED'::order_status
            END,
            updated_at = now()
        WHERE o.id = ${input.orderId}
      `);

      return released.length * Number(booking.pax);
    });

    // A refusal here does not undo the cancellation: the refund stays owed and
    // the sweep retries it until the provider accepts or a person is alerted.
    const [execution] = refundId ? await this.refunds.executeNow([refundId]) : [];

    this.logger.log(
      {
        bookingId: booking.id,
        refundCents: refunded,
        free: outcome.free && !booking.late_move,
        actorType,
      },
      actorType === 'ADMIN'
        ? 'Booking cancelled by an administrator'
        : 'Booking cancelled by the traveller',
    );

    return {
      bookingId: booking.id,
      status: 'CANCELLED',
      refundCents: refunded,
      refundPending: execution ? !execution.executed : refunded > 0,
      free: outcome.free && !booking.late_move,
      seatsReleased,
    };
  }
}

/**
 * The booking's status, in the four values the domain policy reasons about.
 *
 * The database distinguishes who cancelled and why — four separate cancelled
 * states — because a payout query has to tell an operator's cancellation from a
 * traveller's. The policy does not: cancelled is cancelled, and collapsing them
 * here keeps that distinction out of a function that has no use for it.
 */
function normaliseStatus(
  raw: string,
): 'PENDING' | 'CONFIRMED' | 'EXECUTED' | 'CANCELLED' | 'NO_SHOW' {
  if (raw.startsWith('CANCELLED') || raw === 'REFUNDED') return 'CANCELLED';
  if (raw === 'EXECUTED' || raw === 'NO_SHOW' || raw === 'PENDING' || raw === 'CONFIRMED') {
    return raw;
  }
  return 'CANCELLED';
}
