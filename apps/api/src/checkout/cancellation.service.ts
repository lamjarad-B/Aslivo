import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PAYMENT_PROVIDER, type PaymentProvider } from '@aslivo/integrations';
import { AvailabilityRepository } from '@aslivo/database';
import { evaluateCancellation } from '@aslivo/domain';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { SettlementService } from '../payments/settlement.service';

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
  free: boolean;
  seatsReleased: number;
}

@Injectable()
export class CancellationService {
  private readonly logger = new Logger(CancellationService.name);
  private readonly availability: AvailabilityRepository;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly settlement: SettlementService,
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
      gross_amount_cents: number;
      commission_cents: number;
      discount_cents: number;
      starts_at: string;
      cancellation_hours: number;
      payment_id: string | null;
      provider_ref: string | null;
    }>(sql`
      SELECT b.id, b.status::text AS status, b.operator_id, b.slot_id,
             (b.pax_adult + b.pax_child) AS pax,
             b.gross_amount_cents, b.commission_cents,
             coalesce((b.price_breakdown ->> 'discountCents')::int, 0) AS discount_cents,
             s.starts_at, e.cancellation_hours,
             p.id AS payment_id, p.provider_ref
      FROM bookings b
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      LEFT JOIN payments p ON p.order_id = b.order_id AND p.status = 'CAPTURED'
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
        grossAmountCents: Number(booking.gross_amount_cents) - Number(booking.discount_cents),
        startsAt: new Date(booking.starts_at),
        policy: { freeUntilHoursBefore: Number(booking.cancellation_hours) },
      },
      new Date(),
    );

    if (!outcome.allowed) {
      throw new ApiException('CHANGE_NOT_ALLOWED', `Cancellation refused: ${outcome.reason}`);
    }

    // The refund is asked of the provider **before** the transaction, because a
    // refund that succeeded at the provider and was rolled back here is money
    // gone with no record of it. The reverse — a recorded refund the provider
    // refused — is caught by reconciliation and repairable.
    let refunded = 0;

    if (outcome.refundCents > 0 && booking.provider_ref) {
      const result = await this.provider.refund(booking.provider_ref, outcome.refundCents);

      if (result.status === 'FAILED') {
        throw new ApiException('PAYMENT_FAILED', 'The refund was refused by the payment provider');
      }

      refunded = result.refundedCents;
    }

    const seatsReleased = await this.db.transaction(async (tx) => {
      // Re-read under the row lock. Two tabs, or a traveller and a support
      // agent, must not both cancel — and the second refund would already have
      // been asked of the provider by then.
      const current = await tx.execute<{ status: string }>(sql`
        SELECT status::text AS status FROM bookings WHERE id = ${booking.id} FOR UPDATE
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
        await tx.execute(sql`
          INSERT INTO refunds (payment_id, booking_id, amount_cents, reason, executed_at)
          VALUES (${booking.payment_id}, ${booking.id}, ${refunded},
                  ${input.reason ?? 'customer cancellation'}, now())
        `);

        // In the same transaction as the status change, for the same reason a
        // sale is: a refund recorded apart from the cancellation it belongs to
        // is a pair that can come apart, and the ledger half can never be
        // repaired.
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

      return released.length;
    });

    this.logger.log(
      { bookingId: booking.id, refundCents: refunded, free: outcome.free, actorType },
      actorType === 'ADMIN'
        ? 'Booking cancelled by an administrator'
        : 'Booking cancelled by the traveller',
    );

    return {
      bookingId: booking.id,
      status: 'CANCELLED',
      refundCents: refunded,
      free: outcome.free,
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
