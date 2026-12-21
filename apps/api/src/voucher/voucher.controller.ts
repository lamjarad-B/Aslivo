import { Controller, Get, Header, Inject, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { selfServiceRescheduleOffer } from '@aslivo/domain';
import { ApiException, ClientIp } from '../common';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { DATABASE, type Db } from '../database/database.module';

/**
 * The traveller's own voucher.
 *
 * Public, because a traveller has no account — acceptance criterion 2 allows
 * ninety seconds from an experience page to a paid booking, and nobody creates
 * one inside that.
 *
 * So what authorises the read is the **pair**: the booking reference and the
 * six-digit code. Neither alone is enough, and that is deliberate. The
 * reference is derived from a sequence because a support agent has to be able
 * to take it over the phone, so anyone holding one can count to the next; the
 * short code is what turns a guessable identifier into a credential. The
 * traveller has both — they are in the email, on the PDF and in the link.
 *
 * A million codes against a known reference is not a realistic attack given the
 * budget below, and the pair is what somebody standing at a meeting point
 * actually has to hand.
 */
@ApiTags('voucher')
@Controller('voucher')
export class VoucherController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get(':reference')
  @ApiOperation({ summary: 'A voucher, by its reference and short code' })
  // Never cached anywhere but the traveller's own device. This carries a name,
  // a meeting point and a headcount.
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async show(
    @Param('reference') reference: string,
    @Query('code') code: string | undefined,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('voucher-read', clientIp, RATE_LIMITS.voucherRead);

    // Both, or nothing. Checked before the query so a missing code costs no
    // database work at all.
    await this.rateLimit.consume('voucher-reference', reference.trim().toUpperCase(), {
      limit: 10,
      windowSeconds: 3600,
    });
    if (!code || !/^\d{6}$/.test(code)) throw ApiException.notFound('Voucher');

    const rows = await this.db.execute<{
      reference: string;
      short_code: string;
      status: string;
      starts_at: string;
      pax_adult: number;
      pax_child: number;
      pax_infant: number;
      customer_name: string;
      title: string | null;
      meeting_instructions: string | null;
      operator_name: string;
      operator_phone: string;
      city: string;
      duration_minutes: number;
      scanned_at: string | null;
      slug: string;
      moves_used: number;
    }>(sql`
      SELECT b.reference, v.short_code, b.status::text AS status, s.starts_at,
             b.pax_adult, b.pax_child, b.pax_infant,
             c.full_name AS customer_name,
             coalesce(i.title, e.slug) AS title,
             i.meeting_instructions,
             o.legal_name AS operator_name, o.phone AS operator_phone,
             e.city, e.duration_minutes,
             v.scanned_at,
             -- What the date-change control needs: which listing to ask for
             -- departures, and whether the one free move is still unspent.
             e.slug, b.moves_used
      FROM vouchers v
      JOIN bookings b ON b.id = v.booking_id
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      JOIN operators o ON o.id = b.operator_id
      JOIN customers c ON c.id = b.customer_id
      LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = 'fr'
      WHERE b.reference = ${reference} AND v.short_code = ${code}
    `);

    const voucher = rows[0];

    // One answer for a wrong reference and a wrong code. Distinguishing them
    // would turn this into an oracle for which half of the pair is already
    // right.
    if (!voucher) throw ApiException.notFound('Voucher');
    await this.rateLimit.refund('voucher-reference', reference.trim().toUpperCase());

    return {
      reference: voucher.reference,
      shortCode: voucher.short_code,
      status: voucher.status,
      startsAt: voucher.starts_at,
      title: voucher.title,
      city: voucher.city,
      durationMinutes: Number(voucher.duration_minutes),
      pax: {
        adults: Number(voucher.pax_adult),
        children: Number(voucher.pax_child),
        infants: Number(voucher.pax_infant),
      },
      customerName: voucher.customer_name,
      meetingInstructions: voucher.meeting_instructions,
      operatorName: voucher.operator_name,
      // The number somebody calls when the guide is not at the meeting point.
      // It is the single most useful thing on the page at the moment it is
      // actually read.
      operatorPhone: voucher.operator_phone,
      scannedAt: voucher.scanned_at,
      experienceSlug: voucher.slug,
      /**
       * Whether the traveller may still move this booking themselves (EF-167).
       *
       * Decided here, by the domain, rather than left to the page: a screen
       * that offers a control and then refuses the choice it collected is the
       * shape of every booking flow travellers complain about. The move itself
       * is re-evaluated against the chosen departure when it is submitted —
       * this answers only whether to show the option.
       */
      change: selfServiceRescheduleOffer(
        {
          status: voucher.status as 'CONFIRMED',
          movesUsed: Number(voucher.moves_used),
          currentStartsAt: new Date(voucher.starts_at),
        },
        new Date(),
      ),
    };
  }
}
