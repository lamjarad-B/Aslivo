import { RateLimitService } from '../auth/rate-limit.service';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import {
  departureCancellationSchema,
  externalBlockSchema,
  noShowSchema,
  scanRequestSchema,
  uuidSchema,
  type AccessTokenClaims,
  type DepartureCancellationInput,
  type ExternalBlock,
  type ScanRequest,
} from '@aslivo/contracts';
import {
  availabilitySlots,
  bookings,
  customers,
  experienceI18n,
  experiences,
} from '@aslivo/database';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { DATABASE, type Db } from '../database/database.module';
import { VoucherService } from '../voucher/voucher.service';
import { DepartureCancellationService } from '../checkout/departure-cancellation.service';

/**
 * The roadsheet: what an operator is running today, and who is on it.
 *
 * This is the screen used standing at a meeting point, on a phone, possibly on
 * one bar of signal. So it answers in one request — departures, headcount, and
 * every passenger name — rather than making the client assemble it from three.
 * A guide should not be waiting on a spinner while twelve people watch.
 *
 * Every route is scoped to the signed-in operator in its WHERE clause, not by
 * checking afterwards. An operator must never be able to see, scan or cancel
 * another operator's departures, and the safest place to enforce that is the
 * query that reads the rows.
 */
@ApiTags('operator')
@ApiBearerAuth()
@AllowPrincipals('OPERATOR')
@Controller('operator/roadsheet')
export class RoadsheetController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly vouchers: VoucherService,
    private readonly rateLimit: RateLimitService,
    private readonly departures: DepartureCancellationService,
  ) {}

  @Post('departures/:slotId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancels a whole departure and refunds everyone on it' })
  async cancelDeparture(
    @Principal() principal: AccessTokenClaims,
    @Param('slotId') slotId: string,
    @Body(new ZodValidationPipe(departureCancellationSchema)) body: DepartureCancellationInput,
  ) {
    if (!uuidSchema.safeParse(slotId).success) throw ApiException.notFound('Departure');

    // Scoped to the operator inside the service, under the slot's row lock.
    return this.departures.cancel({ slotId, operatorId: principal.sub, reason: body.reason });
  }

  @Get()
  @ApiOperation({ summary: 'Departures for a given day, with their passenger list' })
  async roadsheet(
    @Principal() principal: AccessTokenClaims,
    @Query('date') date?: string,
  ): Promise<RoadsheetDeparture[]> {
    // Africa/Casablanca, not the server's timezone or the caller's: "today" for
    // a guide in Marrakech is a Moroccan day, and a UTC day boundary would move
    // the last departure of the evening onto tomorrow's sheet.
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayInMorocco();
    const from = new Date(`${day}T00:00:00+01:00`);
    const to = new Date(`${day}T23:59:59.999+01:00`);

    const rows = await this.db
      .select({
        slotId: availabilitySlots.id,
        startsAt: availabilitySlots.startsAt,
        capacityTotal: availabilitySlots.capacityTotal,
        capacityExternal: availabilitySlots.capacityExternal,
        experienceId: experiences.id,
        title: experienceI18n.title,
        bookingId: bookings.id,
        reference: bookings.reference,
        status: bookings.status,
        paxAdult: bookings.paxAdult,
        paxChild: bookings.paxChild,
        paxInfant: bookings.paxInfant,
        customerName: customers.fullName,
        customerPhone: customers.phone,
        customerNote: bookings.customerNote,
        executedAt: bookings.executedAt,
        // The fare that was actually resolved, not what the traveller ticked.
        // A resident rate is granted on a declaration and checked against a
        // document at the meeting point (EF-108) — and nothing told the guide
        // which passengers to ask, which left that rule nowhere to be applied.
        audience: sql<
          string | null
        >`coalesce(${bookings.priceBreakdown} #>> '{quote,audience}',${bookings.priceBreakdown}->>'audience')`,
      })
      .from(availabilitySlots)
      .innerJoin(experiences, eq(experiences.id, availabilitySlots.experienceId))
      .leftJoin(
        experienceI18n,
        and(
          eq(experienceI18n.experienceId, experiences.id),
          eq(experienceI18n.lang, sql`'fr'::language`),
        ),
      )
      .leftJoin(
        bookings,
        and(
          eq(bookings.slotId, availabilitySlots.id),
          // Cancelled bookings are not on the sheet: showing a name that will
          // not turn up makes a guide wait for someone who is not coming.
          sql`${bookings.status} IN ('CONFIRMED', 'EXECUTED', 'NO_SHOW')`,
        ),
      )
      .leftJoin(customers, eq(customers.id, bookings.customerId))
      .where(
        and(
          eq(experiences.operatorId, principal.sub),
          gte(availabilitySlots.startsAt, from),
          lte(availabilitySlots.startsAt, to),
        ),
      )
      .orderBy(asc(availabilitySlots.startsAt), asc(bookings.reference));

    return groupByDeparture(rows);
  }

  @Post('scan')
  @HttpCode(200)
  @ApiOperation({ summary: 'Checks a traveller in against their voucher' })
  async scan(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(scanRequestSchema)) body: ScanRequest,
  ) {
    await this.rateLimit.consume('scan', principal.sub, { limit: 15, windowSeconds: 3600 });
    const result = await this.vouchers.scan({
      reference: body.reference,
      code: body.code,
      method: body.method,
      scannedBy: principal.sub,
      operatorId: principal.sub,
    });

    // A refused scan is an answer, not an error. The guide needs to read why on
    // the screen they are already looking at, and an HTTP error status would
    // have the client render a failure banner instead.
    if (result.accepted) await this.rateLimit.refund('scan', principal.sub);
    return result;
  }

  @Post('no-show')
  @HttpCode(200)
  @ApiOperation({ summary: 'Records that a traveller did not turn up' })
  async noShow(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(noShowSchema)) body: { bookingId: string; reason: string },
  ): Promise<{ recorded: true }> {
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(bookings)
        .set({
          status: 'NO_SHOW',
          updatedAt: new Date(),
          customerNote: sql`coalesce(${bookings.customerNote} || E'\n', '') || ${'No-show: ' + body.reason}`,
        })
        .where(
          and(
            eq(bookings.id, body.bookingId),
            eq(bookings.operatorId, principal.sub),
            // Only a confirmed booking can become a no-show. One already scanned
            // was executed, and reversing that would take back a payout the
            // operator has already earned.
            eq(bookings.status, 'CONFIRMED'),
            sql`EXISTS(SELECT 1 FROM availability_slots s WHERE s.id=${bookings.slotId} AND s.starts_at<=now())`,
          ),
        )
        .returning({ id: bookings.id });

      if (!updated[0]) {
        throw ApiException.conflict(
          'Cette réservation ne peut pas être marquée absente : elle est déjà scannée, annulée, ou ne vous appartient pas.',
        );
      }

      // Every transition leaves an event. A no-show decides whether the
      // operator is paid without a scan, so it is the last one to leave
      // unexplained.
      await tx.execute(sql`
        INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, actor_id, reason)
        VALUES (${body.bookingId}, 'CONFIRMED', 'NO_SHOW', 'OPERATOR', ${principal.sub},
                ${body.reason})
      `);

      return { recorded: true as const };
    });
  }

  @Post('external-block')
  @HttpCode(200)
  @ApiOperation({ summary: 'Declares seats sold outside the platform' })
  async externalBlock(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(externalBlockSchema)) body: ExternalBlock,
  ): Promise<{ capacityExternal: number; seatsRemaining: number }> {
    return this.db.transaction(async (tx) => {
      const [slot] = await tx
        .select({
          id: availabilitySlots.id,
          capacityTotal: availabilitySlots.capacityTotal,
          capacityHeld: availabilitySlots.capacityHeld,
          capacityBooked: availabilitySlots.capacityBooked,
        })
        .from(availabilitySlots)
        .innerJoin(experiences, eq(experiences.id, availabilitySlots.experienceId))
        .where(
          and(eq(availabilitySlots.id, body.slotId), eq(experiences.operatorId, principal.sub)),
        )
        // Serialises against a booking landing on the same departure while the
        // operator is declaring seats sold at their own desk.
        .for('update')
        .limit(1);

      if (!slot) throw ApiException.notFound('Departure');

      const committed = slot.capacityBooked + slot.capacityHeld;

      // Refused rather than clamped. An operator who thinks they blocked four
      // seats and actually blocked two will oversell, and the person turned
      // away at the meeting point paid for a seat that was never there.
      if (body.seats + committed > slot.capacityTotal) {
        throw ApiException.conflict(
          `Impossible de bloquer ${body.seats} places : ${committed} sur ${slot.capacityTotal} sont déjà réservées ou en cours de réservation.`,
        );
      }

      const [updated] = await tx
        .update(availabilitySlots)
        .set({ capacityExternal: body.seats })
        .where(eq(availabilitySlots.id, body.slotId))
        .returning({ capacityExternal: availabilitySlots.capacityExternal });

      return {
        capacityExternal: updated?.capacityExternal ?? body.seats,
        seatsRemaining: slot.capacityTotal - committed - body.seats,
      };
    });
  }
}

interface RoadsheetPassenger {
  bookingId: string;
  reference: string;
  status: string;
  customerName: string;
  customerPhone: string | null;
  pax: number;
  note: string | null;
  checkedIn: boolean;
  /**
   * Booked at the Moroccan resident fare (EF-108).
   *
   * The rate is granted on a declaration and checked against a document at the
   * meeting point. Until this reached the sheet there was nothing telling the
   * guide which passengers to ask, which made "justificatif exigé" a rule with
   * nowhere to be applied.
   */
  residentFare: boolean;
}

interface RoadsheetDeparture {
  slotId: string;
  startsAt: Date;
  title: string | null;
  capacityTotal: number;
  capacityExternal: number;
  paxBooked: number;
  paxCheckedIn: number;
  passengers: RoadsheetPassenger[];
}

/**
 * Flattens the join into one entry per departure.
 *
 * Done here rather than with a lateral join and JSON aggregation: the row count
 * is a day's departures for one operator, and a plain query that anyone can
 * read is worth more than the round trip it would save.
 */
function groupByDeparture(
  rows: {
    slotId: string;
    startsAt: Date;
    title: string | null;
    capacityTotal: number;
    capacityExternal: number;
    bookingId: string | null;
    reference: string | null;
    status: string | null;
    paxAdult: number | null;
    paxChild: number | null;
    paxInfant: number | null;
    customerName: string | null;
    customerPhone: string | null;
    customerNote: string | null;
    executedAt: Date | null;
    audience: string | null;
  }[],
): RoadsheetDeparture[] {
  const departures = new Map<string, RoadsheetDeparture>();

  for (const row of rows) {
    let departure = departures.get(row.slotId);

    if (!departure) {
      departure = {
        slotId: row.slotId,
        startsAt: row.startsAt,
        title: row.title,
        capacityTotal: row.capacityTotal,
        capacityExternal: row.capacityExternal,
        paxBooked: 0,
        paxCheckedIn: 0,
        passengers: [],
      };
      departures.set(row.slotId, departure);
    }

    // A departure with no bookings still belongs on the sheet: the operator
    // needs to see it is empty, which is when they can still do something.
    if (!row.bookingId) continue;

    // Infants are counted on the sheet but not against capacity — a guide needs
    // to know a baby is coming; the seat count does not change.
    const pax = (row.paxAdult ?? 0) + (row.paxChild ?? 0);

    departure.paxBooked += pax;
    if (row.executedAt) departure.paxCheckedIn += pax;

    departure.passengers.push({
      bookingId: row.bookingId,
      reference: row.reference ?? '',
      status: row.status ?? 'CONFIRMED',
      customerName: row.customerName ?? '',
      customerPhone: row.customerPhone,
      pax: pax + (row.paxInfant ?? 0),
      note: row.customerNote,
      checkedIn: row.executedAt !== null,
      residentFare: row.audience === 'RESIDENT_MA',
    });
  }

  return [...departures.values()];
}

function todayInMorocco(): string {
  // en-CA yields ISO-shaped dates, which is what the query needs.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());
}
