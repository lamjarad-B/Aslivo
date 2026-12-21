import { safeErrorMessage } from '../common/database-error';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AvailabilityRepository } from '@aslivo/database';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { NotificationService } from '../notifications/notification.service';
import { RefundService } from '../payments/refund.service';
import { SettlementService } from '../payments/settlement.service';

/**
 * An operator calling off a whole departure.
 *
 * The desert road is closed by a sandstorm, the minibus broke down, the guide
 * is ill. Until this existed an operator had no way to say so: the booking
 * state `CANCELLED_OPERATOR` was in the schema and nothing ever wrote it. The
 * departure stayed on sale, travellers turned up at the meeting point, and each
 * refund was a support ticket.
 *
 * Everyone on the departure gets **everything** back, whatever the cancellation
 * window says. The window protects an operator from a traveller changing their
 * mind; it has nothing to say when the operator is the one who cannot go.
 */

export interface DepartureCancellation {
  slotId: string;
  bookingsCancelled: number;
  refundsScheduled: number;
  holdsReleased: number;
}

interface CancelledLine extends Record<string, unknown> {
  booking_id: string;
  order_id: string;
  operator_id: string;
  pax: number;
  gross_amount_cents: number;
  commission_cents: number;
  discount_cents: number;
  payment_id: string | null;
  customer_id: string;
  customer_email: string | null;
  customer_name: string;
  reference: string;
}

@Injectable()
export class DepartureCancellationService {
  private readonly logger = new Logger(DepartureCancellationService.name);
  private readonly availability: AvailabilityRepository;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly settlement: SettlementService,
    private readonly refunds: RefundService,
    private readonly notifications: NotificationService,
  ) {
    this.availability = new AvailabilityRepository(db);
  }

  async cancel(input: {
    slotId: string;
    operatorId: string;
    reason: string;
    now?: Date;
  }): Promise<DepartureCancellation> {
    const refundIds: string[] = [];
    let cancelled: CancelledLine[] = [];
    let holdsReleased = 0;
    let title = '';
    let startsAt = new Date();

    await this.db.transaction(async (tx) => {
      // The operator's own departure, still to come. Locked so that a booking
      // landing at this moment either completes before (and is cancelled
      // below) or finds the departure closed.
      const slots = await tx.execute<{
        id: string;
        status: string;
        starts_at: string;
        title: string;
      }>(sql`
        SELECT s.id, s.status::text AS status, s.starts_at,
               coalesce(i.title, e.slug) AS title
        FROM availability_slots s
        JOIN experiences e ON e.id = s.experience_id
        LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = 'fr'
        WHERE s.id = ${input.slotId} AND e.operator_id = ${input.operatorId}
        FOR UPDATE OF s
      `);

      const slot = slots[0];
      if (!slot) throw ApiException.notFound('Departure');

      if (slot.status === 'CANCELLED') {
        throw ApiException.conflict('Ce départ est déjà annulé.');
      }

      startsAt = new Date(slot.starts_at);
      title = slot.title;

      if (startsAt.getTime() <= (input.now ?? new Date()).getTime()) {
        throw new ApiException(
          'CHANGE_NOT_ALLOWED',
          'Un départ déjà parti ne peut plus être annulé : signalez plutôt un incident.',
        );
      }

      // Checkouts still in progress lose their seats now. Their orders are
      // closed by the reaper, and a payment that lands anyway finds no hold and
      // is refunded by settlement.
      const holds = await tx.execute<{ id: string }>(sql`
        UPDATE capacity_holds SET released_at = now()
        WHERE slot_id = ${input.slotId} AND released_at IS NULL
        RETURNING id
      `);
      holdsReleased = holds.length;

      cancelled = await tx.execute<CancelledLine>(sql`
        UPDATE bookings b
        SET status = 'CANCELLED_OPERATOR', cancelled_at = now(), updated_at = now()
        FROM customers c
        WHERE b.slot_id = ${input.slotId} AND b.status = 'CONFIRMED' AND c.id = b.customer_id
        RETURNING b.id AS booking_id, b.order_id, b.operator_id,
                  coalesce((b.price_breakdown->>'reservedSeats')::int,(SELECT max(pax) FROM capacity_holds WHERE booking_id=b.id),b.pax_adult+b.pax_child) AS pax,
                  b.gross_amount_cents, b.commission_cents,
                  coalesce((b.price_breakdown ->> 'discountCents')::int, 0) AS discount_cents,
                  (SELECT coalesce(o.settled_by_payment_id,
                            (SELECT p.id FROM payments p
                             WHERE p.order_id = o.id
                               AND p.status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
                             ORDER BY p.captured_at DESC NULLS LAST LIMIT 1))
                   FROM orders o WHERE o.id = b.order_id) AS payment_id,
                  b.customer_id, c.email AS customer_email, c.full_name AS customer_name,
                  b.reference
      `);

      const seats = cancelled.reduce((sum, line) => sum + Number(line.pax), 0);

      await tx.execute(sql`
        UPDATE availability_slots
        SET status = 'CANCELLED',
            capacity_held = 0,
            capacity_booked = GREATEST(0, capacity_booked - ${seats}),
            updated_at = now()
        WHERE id = ${input.slotId}
      `);

      for (const line of cancelled) {
        await tx.execute(sql`
          INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, actor_id, reason)
          VALUES (${line.booking_id}, 'CONFIRMED', 'CANCELLED_OPERATOR', 'OPERATOR',
                  ${input.operatorId}, ${input.reason})
        `);

        const [balance] = await tx.execute<{ remaining: string }>(
          sql`SELECT remaining FROM booking_payments WHERE booking_id=${line.booking_id}`,
        );
        const paidCents = Number(balance!.remaining);

        // Paid online: the whole line goes back, and the ledger says so in the
        // same transaction. Cash and folio bookings were never collected —
        // there is nothing to return, and the guest is told not to pay.
        if (line.payment_id && paidCents > 0) {
          const refundId = await this.refunds.scheduleWithin(tx, {
            paymentId: line.payment_id,
            bookingId: line.booking_id,
            amountCents: paidCents,
            reason: `departure cancelled by the operator: ${input.reason}`,
            idempotencyKey: `departure-cancel:${line.booking_id}`,
          });

          if (refundId) refundIds.push(refundId);
        } else if (paidCents > 0) {
          await this.refunds.manualWithin(tx, {
            bookingId: line.booking_id,
            amountCents: paidCents,
            idempotencyKey: `departure-cancel:${line.booking_id}`,
            reason: 'Départ annulé',
          });
        }
        if (
          paidCents > 0 ||
          (line.discount_cents > 0 && line.discount_cents === line.gross_amount_cents)
        ) {
          await this.settlement.refundWithin(tx, {
            orderId: line.order_id,
            bookingId: line.booking_id,
            operatorId: line.operator_id,
            grossAmountCents: Number(line.gross_amount_cents),
            commissionCents: Number(line.commission_cents),
            refundCents: paidCents,
          });
        }
      }

      // Each order follows its lines, as on a traveller's own cancellation.
      const orderIds = [...new Set(cancelled.map((line) => line.order_id))];
      for (const orderId of orderIds) {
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
          WHERE o.id = ${orderId}
        `);
      }

      // Nobody is going, so the vehicle and the guide are free.
      await this.availability.releaseIdleAllocationsWithin(tx, input.slotId);

      await tx.execute(sql`
        INSERT INTO audit_log (actor_id, actor_type, action, entity_type, entity_id, diff)
        VALUES (${input.operatorId}, 'OPERATOR', 'DEPARTURE_CANCELLED', 'slot', ${input.slotId},
                ${JSON.stringify({
                  reason: input.reason,
                  bookings: cancelled.length,
                  holdsReleased,
                })}::jsonb)
      `);
    });

    if (refundIds.length > 0) await this.refunds.executeNow(refundIds);

    // Told after the commit, one message per booking. A failed message never
    // undoes the cancellation; the notification table keeps it for a retry.
    for (const line of cancelled) {
      if (!line.customer_email) continue;

      await this.notifications
        .send({
          dedupeKey: `departure-cancelled:${line.booking_id}`,
          recipientType: 'CUSTOMER',
          recipientId: line.customer_id,
          bookingId: line.booking_id,
          type: 'DEPARTURE_CANCELLED',
          channel: 'EMAIL',
          message: {
            to: line.customer_email,
            subject: `Votre sortie du ${formatDate(startsAt)} est annulée`,
            text:
              `Bonjour ${line.customer_name},\n\n` +
              `L’opérateur a dû annuler « ${title} » prévu le ${formatDate(startsAt)}.\n` +
              `Motif : ${input.reason}\n\n` +
              (line.payment_id
                ? `Vous êtes remboursé intégralement, sur le moyen de paiement utilisé.\n`
                : `Vous n’avez rien à régler pour cette réservation.\n`) +
              `\nRéférence : ${line.reference}\n`,
          },
        })
        .catch((error: unknown) => {
          this.logger.error(
            { bookingId: line.booking_id, err: safeErrorMessage(error) },
            'Could not tell a traveller their departure was cancelled',
          );
        });
    }

    this.logger.warn(
      { slotId: input.slotId, bookings: cancelled.length, refunds: refundIds.length },
      'Departure cancelled by its operator',
    );

    return {
      slotId: input.slotId,
      bookingsCancelled: cancelled.length,
      refundsScheduled: refundIds.length,
      holdsReleased,
    };
  }
}

function formatDate(date: Date): string {
  return date.toLocaleString('fr-FR', {
    timeZone: 'Africa/Casablanca',
    dateStyle: 'long',
    timeStyle: 'short',
  });
}
