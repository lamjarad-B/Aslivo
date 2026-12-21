import { Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { eq, sql } from 'drizzle-orm';
import {
  conciergeBookingSchema,
  conciergeSearchSchema,
  conciergeVoucherSendSchema,
  type AccessTokenClaims,
  type ConciergeBooking,
  type ConciergeSearch,
  type ConciergeVoucherSend,
} from '@aslivo/contracts';
import {
  AvailabilityRepository,
  LedgerRepository,
  bookings,
  customers,
  hotels,
  orders,
} from '@aslivo/database';
import {
  PLATFORM_ENTITY_ID,
  assertWellFormed,
  computeCommission,
  guaranteeRequirement,
  entriesForSale,
} from '@aslivo/domain';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { DATABASE, type Db } from '../database/database.module';
import { JobDispatcher } from '../queue/job-dispatcher.service';
import { CashReconciliationJob } from '../admin/cash-reconciliation.job';
import { InvoicingService } from '../payments/invoicing.service';
import { VoucherDeliveryJob } from '../voucher/voucher-delivery.job';
import { CheckoutPricingService } from '../checkout/pricing.service';
import { ConciergeService } from './concierge.service';

/**
 * Booking from a hotel desk.
 *
 * Acceptance criterion 3 gives a receptionist forty-five seconds with a guest
 * in front of them, and most of that is the conversation. Every route here is
 * shaped by what is left: one search that already carries prices and distance,
 * one call that books.
 *
 * Scoped to the signed-in establishment inside each query. A receptionist must
 * never see or book against another hotel's guests or commission.
 */
@ApiTags('concierge')
@ApiBearerAuth()
@AllowPrincipals('HOTEL_USER')
@Controller('concierge')
export class ConciergeController {
  private readonly availability: AvailabilityRepository;
  private readonly ledger: LedgerRepository;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly concierge: ConciergeService,
    private readonly jobs: JobDispatcher,
    private readonly cash: CashReconciliationJob,
    private readonly invoicing: InvoicingService,
    private readonly voucherDelivery: VoucherDeliveryJob,
    private readonly pricing: CheckoutPricingService,
  ) {
    this.availability = new AvailabilityRepository(db);
    this.ledger = new LedgerRepository(db);
  }

  @Get('search')
  @ApiOperation({ summary: 'Bookable departures today or tomorrow, nearest first' })
  async search(
    @Principal() principal: AccessTokenClaims,
    @Query(new ZodValidationPipe(conciergeSearchSchema)) query: ConciergeSearch,
  ) {
    const hotelId = requireHotel(principal);

    return this.concierge.search({
      hotelId,
      horizon: query.horizon,
      pax: query.pax,
      ...(query.query ? { query: query.query } : {}),
    });
  }

  @Post('bookings')
  @HttpCode(201)
  @ApiOperation({ summary: 'Books a departure for a guest, in one call' })
  async book(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(conciergeBookingSchema)) body: ConciergeBooking,
  ) {
    const hotelId = requireHotel(principal);
    const key = `desk:${hotelId}:${body.idempotencyKey}`;
    const replay = async () => {
      const [existing] = await this.db.execute<{
        bookingId: string;
        reference: string;
        grossAmountCents: number;
        hotelCommissionCents: number;
        paymentMethod: string;
      }>(
        sql`SELECT b.id AS "bookingId",b.reference,b.gross_amount_cents AS "grossAmountCents", b.hotel_commission_cents AS "hotelCommissionCents",o.payment_method AS "paymentMethod" FROM orders o JOIN bookings b ON b.order_id=o.id WHERE o.hotel_id=${hotelId} AND o.idempotency_key=${key}`,
      );
      return existing;
    };
    const existing = await replay();
    if (existing) return existing;

    const [hotel] = await this.db
      .select({
        id: hotels.id,
        rebateRateBps: hotels.rebateRateBps,
        billingModel: hotels.billingModel,
        status: hotels.status,
      })
      .from(hotels)
      .where(eq(hotels.id, hotelId))
      .limit(1);

    if (!hotel) throw ApiException.notFound('Hotel');

    // Checked here as well as at sign-in: a desk suspended mid-shift still
    // holds a token, and a booking is the one thing it must not be able to do.
    if (hotel.status !== 'ACTIVE') throw ApiException.forbidden();

    // Priced by the same engine as the website, before anything is held.
    //
    // The desk used to compute `adult price × (adults + children)` from one
    // pricing rule: children paid the adult fare, a per-group or tiered
    // experience was multiplied per head, and seasonal surcharges and the
    // resident fare never applied — so the same departure cost something
    // different depending on which door the guest came through. The engine
    // also refuses a departure that is closed, past, or whose experience is no
    // longer ACTIVE: the desk could otherwise sell an experience the
    // compliance sweep had withdrawn for an expired insurance certificate.
    const priced = await this.pricing.price({
      lines: [
        {
          slotId: body.slotId,
          adults: body.paxAdult,
          children: body.paxChild,
          infants: body.paxInfant,
          private: false,
        },
      ],
      isResident: body.guest.isResident,
    });

    const line = priced.lines[0]!;
    const pax = line.pax;
    const grossAmountCents = line.grossAmountCents;

    // Seats first, and through the same locked path the traveller site uses.
    // A desk booking that skipped the advisory lock would be the one that
    // oversells a departure, and it would do it at the moment a guest is
    // watching.
    const hold = await this.availability.holdSeats({
      slotId: body.slotId,
      pax,
      idempotencyKey: key,
      ttlSeconds: 300,
    });

    if (!hold.granted) throw ApiException.capacityUnavailable();

    try {
      const booked = await this.db.transaction(async (tx) => {
        const slot = { experienceId: line.experienceId, operatorId: line.operatorId };

        // RG-163, checked against the price the API resolved and never against
        // a total the client sent. A desk that could decide for itself whether
        // a guarantee was needed is a desk that never needs one.
        const guarantee = guaranteeRequirement({
          paymentMethod: body.paymentMethod,
          grossAmountCents,
        });

        if (guarantee.required && !body.guarantee) {
          throw new ApiException(
            'VALIDATION_FAILED',
            `Au-delà de ${guarantee.thresholdCents / 100} MAD en espèces, prenez une empreinte de carte, portez la course sur la note de la chambre, ou encaissez une caution — puis notez-la ici.`,
          );
        }

        // Refused rather than ignored on a booking that is already paid or
        // already on the folio. A guarantee recorded against a card payment is
        // a record of something that did not happen, and it would be read later
        // as one that did.
        if (body.guarantee && !guarantee.required) {
          throw new ApiException(
            'VALIDATION_FAILED',
            'Aucune garantie n’est requise pour ce paiement.',
          );
        }

        // The rate follows the channel, never the person who entered it. A
        // booking made for a hotel guest is a concierge booking whatever link
        // the receptionist happened to use (RG-203, RG-232).
        const commission = computeCommission({
          grossAmountCents,
          channel: 'CONCIERGE',
          standardRateBps: 2000,
          conciergeRateBps: 2200,
          hotelRebateBps: hotel.billingModel === 'SUBSCRIPTION' ? 0 : hotel.rebateRateBps,
          viaOperatorOwnLink: false,
        });

        // The guest record is created per booking rather than matched on the
        // phone number. Two guests at the same riad may share a desk phone, and
        // silently merging them would put one person's booking under another's
        // name at the meeting point.
        const [guest] = await tx
          .insert(customers)
          .values({
            fullName: body.guest.fullName,
            phone: body.guest.phone,
            email: body.guest.email ?? null,
            isResident: body.guest.isResident,
            language: body.guest.language ?? 'fr',
            nationality: body.guest.nationality ?? null,
          })
          .returning({ id: customers.id });

        if (!guest) throw new Error('Guest insert returned no row');

        const referenceRows = await tx.execute<{ reference: string }>(sql`
          SELECT 'ASL-' || to_char(now() AT TIME ZONE 'Africa/Casablanca', 'YYYY') || '-'
                 || lpad(nextval('order_reference_seq')::text, 7, '0') AS reference
        `);

        const orderReference = referenceRows[0]?.reference;
        if (!orderReference) throw new Error('Reference sequence returned nothing');

        const [order] = await tx
          .insert(orders)
          .values({
            reference: orderReference,
            idempotencyKey: key,
            customerId: guest.id,
            source: 'HOTEL',
            channel: 'CONCIERGE',
            hotelId,
            // Confirmed on all three routes, and dated.
            //
            // A desk booking is committed the moment the receptionist takes it:
            // the card is charged there, the amount is posted to the room, or
            // the guest undertakes to pay the operator on site. Leaving the
            // order PENDING and `confirmed_at` null would keep it out of the
            // day's collected total while its booking counts as sold, and the
            // day could never reconcile.
            status: 'CONFIRMED',
            confirmedAt: new Date(),
            currencyDisplayed: 'MAD',
            paymentMethod: body.paymentMethod,
            // Aggregate column: bigint, since GMV in centimes outgrows int4.
            grossAmountCents: BigInt(grossAmountCents),
          })
          .returning({ id: orders.id, reference: orders.reference });

        if (!order) throw new Error('Order insert returned no row');

        const [booking] = await tx
          .insert(bookings)
          .values({
            orderId: order.id,
            reference: `${order.reference}-1`,
            experienceId: slot.experienceId,
            operatorId: slot.operatorId,
            slotId: body.slotId,
            customerId: guest.id,
            status: 'CONFIRMED',
            commissionChannel: 'CONCIERGE',
            commissionRateBps: commission.rateBps,
            paxAdult: body.paxAdult,
            paxChild: body.paxChild,
            paxInfant: body.paxInfant,
            grossAmountCents,
            commissionCents: commission.commissionCents,
            hotelCommissionCents: commission.hotelCommissionCents,
            operatorAmountCents: commission.operatorAmountCents,
            // The resolved quote, frozen, in the same shape the website stores.
            priceBreakdown: { quote: line.breakdown, surcharge: line.surcharge, discountCents: 0 },
            ...(body.guarantee
              ? {
                  guaranteeKind: body.guarantee.kind,
                  guaranteeReference: body.guarantee.reference,
                }
              : {}),
            // Room number has no column of its own — it is where the desk finds
            // the guest again, not part of the price or the trip — so it rides
            // ahead of the note rather than force a schema change for one field.
            customerNote:
              [body.guest.roomNumber ? `Chambre ${body.guest.roomNumber}` : null, body.guest.note]
                .filter(Boolean)
                .join(' — ') || null,
            confirmedAt: new Date(),
          })
          .returning({ id: bookings.id, reference: bookings.reference });

        if (!booking) throw new Error('Booking insert returned no row');

        // Inside this transaction, on this connection. Calling the pooled
        // variant would take a second connection and ask the slot row for
        // `FOR UPDATE` while the booking insert above still holds a key-share
        // lock on it — two connections waiting on each other, with the database
        // unable to see the cycle because one side is waiting on a client.
        const confirmed = await this.availability.confirmHoldWithin(tx, hold.holdId, booking.id);
        if (!confirmed.confirmed) throw ApiException.capacityUnavailable();

        // The accounting, in the same transaction as the booking.
        //
        // Not a later job and not a second transaction: the ledger is
        // append-only, so entries missed in the window between the two could
        // never be inserted where they belong. Either the booking and its
        // accounting both exist, or neither does.
        const entries = entriesForSale({
          operatorId: slot.operatorId,
          platformId: PLATFORM_ENTITY_ID,
          hotelId,
          grossAmountCents,
          commissionCents: commission.commissionCents,
          // Out of the platform's commission, never the operator's side
          // (RG-231).
          hotelRebateCents: commission.hotelCommissionCents,
          discountCents: 0,
          // Cash the guest will hand the operator at the meeting point. The
          // offset is what makes acceptance criterion 11 hold without anyone
          // raising an invoice: the operator is credited the sale and debited
          // what they collect, leaving them owing exactly the commission.
          paidInCash: body.paymentMethod === 'CASH_ONSITE',
        });

        // Direction carries the sign, so a negative amount is a movement
        // written two ways — and every later sum becomes ambiguous.
        assertWellFormed(entries);

        await this.ledger.appendWithin(tx, entries, {
          orderId: order.id,
          bookingId: booking.id,
        });

        // Both invoices, beside the ledger entries they describe. A desk
        // booking is a sale like any other: the operator invoices the guest,
        // the platform invoices the operator for its commission.
        await this.invoicing.issueForBooking(tx, {
          bookingId: booking.id,
          orderId: order.id,
          grossAmountCents,
          commissionCents: commission.commissionCents,
          hotelRebateCents: commission.hotelCommissionCents,
          discountCents: 0,
        });

        // What somebody is expected to physically hold, declared beside the
        // entry that debits it (EF-211b).
        //
        // The ledger's CASH_OFFSET records the *expectation*; this is what the
        // nightly sweep reconciles against the scan, so an operator who never
        // ran the departure — or who was never debited for the money — is found
        // by a job rather than by an accountant noticing months later.
        if (body.paymentMethod === 'CASH_ONSITE' || body.paymentMethod === 'HOTEL_FOLIO') {
          await this.cash.declareWithin(tx, {
            bookingId: booking.id,
            bookingReference: booking.reference,
            // A folio charge is collected by the establishment; cash at the
            // meeting point by the operator. Different parties, different
            // conversation when it does not reconcile.
            collectedByType: body.paymentMethod === 'HOTEL_FOLIO' ? 'HOTEL' : 'OPERATOR',
            collectedById: body.paymentMethod === 'HOTEL_FOLIO' ? hotelId : slot.operatorId,
            amountCents: grossAmountCents,
          });
        }

        return {
          bookingId: booking.id,
          reference: booking.reference,
          grossAmountCents,
          // Shown at the desk the moment the booking lands, so the
          // establishment sees what it earned without asking (RG-232).
          hotelCommissionCents: commission.hotelCommissionCents,
          paymentMethod: body.paymentMethod,
        };
      });

      // Queued after the commit, never inside it.
      //
      // Enqueuing within the transaction would publish a job for a booking that
      // may still roll back, and the worker would then look up a row that never
      // existed. This is also the step that was missing entirely: the delivery
      // handler has been registered since Phase 10 and nothing produced its
      // job, so no confirmed booking ever sent a voucher.
      await this.jobs.deliverVoucher(booked.bookingId);

      return booked;
    } catch (error) {
      // Seats held for a booking that failed must come back immediately rather
      // than waiting for the reaper: the guest is still standing there, and the
      // receptionist will try again.
      const retry = await replay();
      if (retry) return retry;
      await this.availability.releaseHold(hold.holdId).catch(() => undefined);
      throw error;
    }
  }

  @Post('vouchers/send')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sends the voucher to the guest’s own phone or inbox (EF-236)' })
  async sendVoucher(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(conciergeVoucherSendSchema)) body: ConciergeVoucherSend,
  ) {
    const hotelId = requireHotel(principal);

    // Scoped to the signed-in establishment through the order the booking
    // belongs to, the same guard every other route in this controller uses —
    // a receptionist at one riad must not be able to resend another's guest a
    // voucher just by guessing a booking id.
    const [row] = await this.db
      .select({
        hotelId: orders.hotelId,
        status: bookings.status,
        phone: customers.phone,
        email: customers.email,
        language: customers.language,
      })
      .from(bookings)
      .innerJoin(orders, eq(orders.id, bookings.orderId))
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .where(eq(bookings.id, body.bookingId))
      .limit(1);

    if (!row || row.hotelId !== hotelId || row.status !== 'CONFIRMED')
      throw ApiException.notFound('Booking');

    const to = body.channel === 'WHATSAPP' ? row.phone : row.email;

    if (!to) {
      throw ApiException.validation([
        {
          path: 'channel',
          message:
            body.channel === 'WHATSAPP'
              ? 'Aucun numéro de téléphone enregistré pour ce client.'
              : 'Aucun courriel enregistré pour ce client.',
        },
      ]);
    }

    const outcome = await this.voucherDelivery.sendTo(
      body.bookingId,
      body.channel,
      to,
      row.language,
      true,
    );

    if (outcome.status === 'FAILED') {
      throw new ApiException('CHANGE_NOT_ALLOWED', outcome.error);
    }

    return { status: outcome.status };
  }
}

function requireHotel(principal: AccessTokenClaims): string {
  // A HOTEL_USER token without an establishment cannot be scoped to anything,
  // and an unscoped concierge query would read every hotel's guests.
  if (!principal.hotelId) throw ApiException.forbidden();
  return principal.hotelId;
}
