import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type AccessTokenClaims } from '@aslivo/contracts';
import { auditLog } from '@aslivo/database';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals, RequireRoles } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { DATABASE, type Db } from '../database/database.module';
import { CancellationService } from '../checkout/cancellation.service';
import { UNSCANNED_GRACE_HOURS } from '../inventory/unscanned-sweep.job';

/**
 * Booking search, and the one action support needs on top of it: cancel and
 * refund a line (EF-293).
 *
 * `CancellationService` already exists, tested and used by the traveller's own
 * self-service cancellation (EF-167). This calls the same service rather than
 * writing a second cancellation path — a support agent who could cancel a
 * booking through a route with different refund arithmetic is exactly the kind
 * of divergence a financial system cannot afford.
 */

const searchSchema = z.object({
  query: z.string().trim().min(2).max(200),
});

const cancelSchema = z.object({
  reason: z.string().trim().min(4).max(1000),
});

/** Required reason: it records what the phone call established, for the operator and for audit. */
const executionSchema = z.object({
  outcome: z.enum(['EXECUTED', 'NO_SHOW']),
  reason: z.string().trim().min(10).max(1000),
});

export interface BookingSearchRow {
  bookingId: string;
  orderId: string;
  orderReference: string;
  bookingReference: string;
  status: string;
  experienceTitle: string;
  operatorName: string;
  customerName: string;
  startsAt: string;
  grossAmountCents: number;
}

@ApiTags('admin')
@ApiBearerAuth()
@AllowPrincipals('ADMIN')
@Controller('admin/bookings')
export class BookingAdminController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly cancellation: CancellationService,
  ) {}

  @Get()
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Finds bookings by reference, voucher code, customer name/phone/email' })
  async search(
    @Query(new ZodValidationPipe(searchSchema)) query: { query: string },
  ): Promise<BookingSearchRow[]> {
    const needle = `%${query.query}%`;

    const rows = await this.db.execute<{
      booking_id: string;
      order_id: string;
      order_reference: string;
      booking_reference: string;
      status: string;
      experience_title: string;
      operator_name: string;
      customer_name: string;
      starts_at: string;
      gross_amount_cents: number;
    }>(sql`
      SELECT b.id AS booking_id, o.id AS order_id, o.reference AS order_reference,
             b.reference AS booking_reference, b.status::text AS status,
             ei.title AS experience_title, op.legal_name AS operator_name,
             c.full_name AS customer_name, s.starts_at::text AS starts_at,
             b.gross_amount_cents
      FROM bookings b
      JOIN orders o ON o.id = b.order_id
      JOIN customers c ON c.id = b.customer_id
      JOIN operators op ON op.id = b.operator_id
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      JOIN experience_i18n ei ON ei.experience_id = e.id AND ei.lang = 'fr'
      LEFT JOIN vouchers v ON v.booking_id = b.id
      WHERE o.reference ILIKE ${needle}
         OR b.reference ILIKE ${needle}
         OR v.short_code ILIKE ${needle}
         OR c.full_name ILIKE ${needle}
         OR c.email ILIKE ${needle}
         OR c.phone ILIKE ${needle}
      ORDER BY b.created_at DESC
      LIMIT 50
    `);

    return rows.map((row) => ({
      bookingId: row.booking_id,
      orderId: row.order_id,
      orderReference: row.order_reference,
      bookingReference: row.booking_reference,
      status: row.status,
      experienceTitle: row.experience_title,
      operatorName: row.operator_name,
      customerName: row.customer_name,
      startsAt: row.starts_at,
      grossAmountCents: Number(row.gross_amount_cents),
    }));
  }

  @Get(':id')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'A booking, its order and its customer, for the support screen' })
  async detail(@Param('id') bookingId: string) {
    const rows = await this.db.execute<{
      booking_id: string;
      order_id: string;
      order_reference: string;
      booking_reference: string;
      status: string;
      experience_title: string;
      operator_name: string;
      operator_phone: string | null;
      customer_name: string;
      customer_email: string | null;
      customer_phone: string | null;
      starts_at: string;
      pax_adult: number;
      pax_child: number;
      pax_infant: number;
      gross_amount_cents: number;
      commission_cents: number;
      payment_method: string | null;
      short_code: string | null;
      scanned_at: string | null;
    }>(sql`
      SELECT b.id AS booking_id, o.id AS order_id, o.reference AS order_reference,
             b.reference AS booking_reference, b.status::text AS status,
             ei.title AS experience_title, op.legal_name AS operator_name, op.phone AS operator_phone,
             c.full_name AS customer_name, c.email AS customer_email, c.phone AS customer_phone,
             s.starts_at::text AS starts_at,
             b.pax_adult, b.pax_child, b.pax_infant,
             b.gross_amount_cents, b.commission_cents,
             o.payment_method::text AS payment_method,
             v.short_code, v.scanned_at::text AS scanned_at
      FROM bookings b
      JOIN orders o ON o.id = b.order_id
      JOIN customers c ON c.id = b.customer_id
      JOIN operators op ON op.id = b.operator_id
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      JOIN experience_i18n ei ON ei.experience_id = e.id AND ei.lang = 'fr'
      LEFT JOIN vouchers v ON v.booking_id = b.id
      WHERE b.id = ${bookingId}
    `);

    const booking = rows[0];
    if (!booking) throw ApiException.notFound('Booking');

    return {
      bookingId: booking.booking_id,
      orderId: booking.order_id,
      orderReference: booking.order_reference,
      bookingReference: booking.booking_reference,
      status: booking.status,
      experienceTitle: booking.experience_title,
      operatorName: booking.operator_name,
      operatorPhone: booking.operator_phone,
      customerName: booking.customer_name,
      customerEmail: booking.customer_email,
      customerPhone: booking.customer_phone,
      startsAt: booking.starts_at,
      paxAdult: booking.pax_adult,
      paxChild: booking.pax_child,
      paxInfant: booking.pax_infant,
      grossAmountCents: Number(booking.gross_amount_cents),
      commissionCents: Number(booking.commission_cents),
      paymentMethod: booking.payment_method,
      shortCode: booking.short_code,
      scannedAt: booking.scanned_at,
    };
  }

  @Get('unscanned')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Paid bookings whose departure ended without a check-in' })
  async unscanned() {
    const rows = await this.db.execute<{
      booking_id: string;
      reference: string;
      starts_at: string;
      experience_title: string;
      operator_name: string;
      operator_phone: string | null;
      customer_name: string;
      pax: number;
    }>(sql`
      SELECT b.id AS booking_id, b.reference, s.starts_at::text AS starts_at,
             coalesce(i.title, e.slug) AS experience_title,
             o.legal_name AS operator_name, o.phone AS operator_phone,
             c.full_name AS customer_name, (b.pax_adult + b.pax_child) AS pax
      FROM bookings b
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      JOIN operators o ON o.id = b.operator_id
      JOIN customers c ON c.id = b.customer_id
      LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = 'fr'
      WHERE b.status = 'CONFIRMED'
        AND s.starts_at + make_interval(mins => e.duration_minutes)
            < now() - make_interval(hours => ${UNSCANNED_GRACE_HOURS})
      -- Oldest first: the operator waiting longest for their money.
      ORDER BY s.starts_at
      LIMIT 200
    `);

    return rows.map((row) => ({
      bookingId: row.booking_id,
      reference: row.reference,
      startsAt: row.starts_at,
      experienceTitle: row.experience_title,
      operatorName: row.operator_name,
      operatorPhone: row.operator_phone,
      customerName: row.customer_name,
      pax: Number(row.pax),
    }));
  }

  /**
   * Settles a past booking nobody checked in, after a phone call.
   *
   * `EXECUTED` records the scan the guide could not make, with the method
   * `MANUAL_ADMIN` the schema has reserved for exactly this, so the payout
   * follows. `NO_SHOW` records that the traveller never came. Only for a
   * departure that has started: settling one still to come would pay for a
   * trip that has not happened.
   */
  @Post(':id/execution')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Records a past departure as run or as a no-show, by hand' })
  async settleExecution(
    @Principal() principal: AccessTokenClaims,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(executionSchema)) body: z.infer<typeof executionSchema>,
  ) {
    return this.db.transaction(async (tx) => {
      const updated = await tx.execute<{ id: string }>(sql`
        UPDATE bookings b
        SET status = ${body.outcome}::booking_status,
            executed_at = CASE WHEN ${body.outcome} = 'EXECUTED' THEN now() ELSE executed_at END,
            updated_at = now()
        FROM availability_slots s
        WHERE b.id = ${bookingId} AND s.id = b.slot_id
          AND b.status = 'CONFIRMED' AND s.starts_at < now()
        RETURNING b.id
      `);

      if (updated.length === 0) {
        throw ApiException.conflict(
          'Seule une réservation confirmée dont le départ a eu lieu peut être tranchée ici.',
        );
      }

      if (body.outcome === 'EXECUTED') {
        await tx.execute(sql`
          UPDATE vouchers
          SET scanned_at = now(), scanned_by = ${principal.sub}, scan_method = 'MANUAL_ADMIN'
          WHERE booking_id = ${bookingId} AND scanned_at IS NULL
        `);
      }

      await tx.execute(sql`
        INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, actor_id, reason)
        VALUES (${bookingId}, 'CONFIRMED', ${body.outcome}::booking_status, 'ADMIN',
                ${principal.sub}, ${body.reason})
      `);

      await tx.insert(auditLog).values({
        actorId: principal.sub,
        actorType: 'ADMIN',
        action: body.outcome === 'EXECUTED' ? 'BOOKING_EXECUTED_MANUAL' : 'BOOKING_NO_SHOW_MANUAL',
        entityType: 'booking',
        entityId: bookingId,
        diff: { reason: body.reason },
      });

      return { bookingId, status: body.outcome };
    });
  }

  @Post(':id/cancel')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancels and refunds one line on a customer’s behalf' })
  async cancel(
    @Principal() principal: AccessTokenClaims,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(cancelSchema)) body: { reason: string },
  ) {
    const rows = await this.db.execute<{ order_id: string }>(sql`
      SELECT order_id FROM bookings WHERE id = ${bookingId}
    `);

    const booking = rows[0];
    if (!booking) throw ApiException.notFound('Booking');

    const result = await this.cancellation.cancelLine({
      orderId: booking.order_id,
      bookingId,
      reason: body.reason,
      actorType: 'ADMIN',
    });

    await this.db.insert(auditLog).values({
      actorId: principal.sub,
      actorType: 'ADMIN',
      action: 'BOOKING_CANCELLED_ADMIN',
      entityType: 'booking',
      entityId: bookingId,
      diff: { reason: body.reason, refundCents: result.refundCents },
    });

    return result;
  }
}
