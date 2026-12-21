import { databaseErrorCode, UNIQUE_VIOLATION } from '../common/database-error';
import { PAYMENT_PROVIDER_REGISTRY, type PaymentProviderRegistry } from '@aslivo/integrations';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { TERMS_VERSION, type CreateOrder } from '@aslivo/contracts';
import { AvailabilityRepository } from '@aslivo/database';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { CheckoutPricingService, type PricedBasket } from './pricing.service';

/**
 * Creating a traveller's order.
 *
 * Three things happen and their order is the whole design: the basket is
 * priced, the seats are held, and only then is anything written. Holding before
 * writing means a refused basket leaves nothing behind; writing before holding
 * would mean an order that exists for seats nobody has.
 *
 * The order is created **PENDING with PENDING bookings**, not confirmed. The
 * bookings exist from this moment because they are what the held seats are for
 * and what the traveller is about to pay for — but nothing is confirmed, no
 * voucher is issued and nothing reaches the ledger until money moves. That
 * separation is why an abandoned checkout costs a departure fifteen minutes of
 * inventory and nothing else.
 */

export interface OrderLineView {
  bookingId: string;
  reference: string;
  experienceSlug: string;
  title: string;
  startsAt: Date;
  adults: number;
  children: number;
  infants: number;
  grossAmountCents: number;
  discountCents: number;
  status: string;
}

export interface OrderView {
  orderId: string;
  reference: string;
  status: string;
  totalCents: number;
  grossCents: number;
  discountCents: number;
  currency: 'MAD';
  paymentMethod: string | null;
  /** When the held seats go back to the pool. Null once nothing is held. */
  holdExpiresAt: Date | null;
  lines: OrderLineView[];
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);
  private readonly availability: AvailabilityRepository;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly pricing: CheckoutPricingService,
    @Inject(PAYMENT_PROVIDER_REGISTRY) private readonly providers: PaymentProviderRegistry,
  ) {
    this.availability = new AvailabilityRepository(db);
  }

  async create(input: CreateOrder): Promise<OrderView> {
    // A resubmitted checkout returns its original order. Checked before any
    // seats are touched: the seats from the first attempt are already held, and
    // taking a second set is exactly what the key exists to prevent.
    const existing = await this.findByIdempotencyKey(input.idempotencyKey);
    if (existing) return existing;

    const hotelId = input.widgetSlug ? await this.resolveWidgetHotel(input.widgetSlug) : null;
    const viaOperatorId = input.operatorLinkToken
      ? await this.resolveOperatorLink(input.operatorLinkToken)
      : null;

    const basket = await this.pricing.price({
      lines: input.lines,
      isResident: input.traveller.isResident,
      language: input.traveller.language,
      ...(input.promoCode ? { promoCode: input.promoCode } : {}),
      ...(viaOperatorId ? { viaOperatorId } : {}),
      ...(hotelId ? { channel: 'WIDGET' as const } : {}),
    });

    // A code the traveller typed and that does not apply is refused loudly
    // rather than silently ignored. Charging the full price after they entered
    // a code is the version of this they discover on their card statement.
    if (basket.promotion && !basket.promotion.applied) {
      throw new ApiException(
        'CHANGE_NOT_ALLOWED',
        'Le code promotionnel ne peut pas être appliqué.',
      );
    }

    // Every line's seats, under one sorted lock set. Two travellers holding the
    // same two departures in opposite orders is precisely the deadlock a
    // per-line loop walks into.
    if (basket.cart.totalCents > 0 && !this.providers.available)
      throw new ApiException('CHANGE_NOT_ALLOWED', 'Le paiement en ligne n’est pas encore ouvert.');
    const held = await this.availability.holdCart({
      lines: basket.lines.map((line) => ({ slotId: line.slotId, pax: line.pax })),
      idempotencyKey: input.idempotencyKey,
    });

    if (!held.granted) {
      throw held.reason === 'EMPTY_CART'
        ? new ApiException('VALIDATION_FAILED', 'Votre panier est vide.')
        : ApiException.capacityUnavailable();
    }

    try {
      return await this.write(input, basket, held.holds, hotelId);
    } catch (error) {
      // The seats must come back now rather than at the reaper's next pass: the
      // traveller is still on the page and will try again, and their own seats
      // would be the ones missing.
      if (isUniqueViolation(error)) {
        const raced = await this.findByIdempotencyKey(input.idempotencyKey);
        if (raced) return raced;
      }
      await Promise.all(
        held.holds.map((hold) => this.availability.releaseHold(hold.holdId).catch(() => undefined)),
      );

      // A racing retry that lost the unique index is not a failure: the order
      // it collided with is the answer.

      throw error;
    }
  }

  /**
   * The establishment behind a widget slug, or null.
   *
   * A slug that names no hotel, one that is suspended, or one whose widget is
   * switched off resolves to null rather than refusing the order: the traveller
   * is on the public checkout page and their booking is perfectly valid — only
   * the attribution is not. Refusing here would turn a stale embed on a
   * hotel's own website into an outage for the traveller.
   */
  /**
   * The operator behind a share-link token (EF-206).
   *
   * An unknown or rotated token resolves to nobody and the order is priced at
   * the standard rate, exactly as a widget slug that names no live widget does.
   * Refusing the order instead would turn an operator rotating their own link
   * into an outage for whoever was mid-checkout on the old one.
   *
   * Only a publishable operator's token counts. A suspended operator is not
   * selling, and a delisted one's link granting zero commission would be a rate
   * concession surviving the relationship that justified it.
   */
  private async resolveOperatorLink(token: string): Promise<string | null> {
    const rows = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM operators
      WHERE share_token = ${token} AND status = 'VERIFIED' AND deleted_at IS NULL
      LIMIT 1
    `);

    if (!rows[0]) {
      this.logger.warn('Checkout carried a share token that resolves to no live operator');
      return null;
    }

    return rows[0].id;
  }

  private async resolveWidgetHotel(slug: string): Promise<string | null> {
    const rows = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM hotels
      WHERE access_slug = ${slug} AND status = 'ACTIVE' AND widget_enabled = true
      LIMIT 1
    `);

    if (!rows[0]) {
      this.logger.warn({ slug }, 'Checkout carried a widget slug that resolves to no live widget');
      return null;
    }

    return rows[0].id;
  }

  private async write(
    input: CreateOrder,
    basket: PricedBasket,
    holds: { slotId: string; holdId: string }[],
    hotelId: string | null,
  ): Promise<OrderView> {
    const holdBySlot = new Map(holds.map((hold) => [hold.slotId, hold.holdId]));

    return this.db.transaction(async (tx) => {
      // One customer per order rather than matched on the email.
      //
      // There is no traveller account in the committed scope, so an email is a
      // string somebody typed, not an identity. Merging two people who mistyped
      // the same address would put one person's booking under another's name at
      // the meeting point — the same reasoning as the concierge desk, where two
      // guests may share a lobby phone.
      if (basket.promotion?.applied) {
        const id = basket.promotion.promotionId;
        await tx.execute(sql`SELECT id FROM promotions WHERE id=${id} FOR UPDATE`);
        const [ok] = await tx.execute(
          sql`SELECT 1 FROM promotions WHERE id=${id} AND active AND (max_redemptions IS NULL OR redemptions+(SELECT count(*) FROM orders WHERE promotion_id=${id} AND status='PENDING' AND EXISTS (SELECT 1 FROM capacity_holds h WHERE h.order_id=orders.id AND h.released_at IS NULL))<max_redemptions)`,
        );
        if (!ok) throw ApiException.conflict('Ce code n’est plus disponible.');
      }
      const customer = await tx.execute<{ id: string }>(sql`
        INSERT INTO customers (full_name, email, phone, nationality, language, is_resident)
        VALUES (${input.traveller.fullName}, ${input.traveller.email}, ${input.traveller.phone},
                ${input.traveller.nationality ?? null}, ${input.traveller.language}::language,
                ${input.traveller.isResident})
        RETURNING id
      `);

      const customerId = customer[0]!.id;

      const referenceRows = await tx.execute<{ reference: string }>(sql`
        SELECT 'ASL-' || to_char(now() AT TIME ZONE 'Africa/Casablanca', 'YYYY') || '-'
               || lpad(nextval('order_reference_seq')::text, 7, '0') AS reference
      `);

      const reference = referenceRows[0]!.reference;

      // A widget booking is a hotel's booking, and the source says so as well
      // as the channel: `source` answers "where did this traveller come from",
      // which the marketing cost-per-booking query groups on, and an
      // establishment's embed is not the platform's own direct traffic.
      const channel = hotelId ? 'WIDGET' : 'WEB';
      const source = hotelId ? 'HOTEL' : input.source;

      const orderRows = await tx.execute<{ id: string }>(sql`
        INSERT INTO orders (
          reference, customer_id, source, channel, hotel_id, status, currency_displayed,
          gross_amount_cents, discount_amount_cents, idempotency_key, promotion_id,
          terms_accepted_at, terms_version
        )
        VALUES (
          ${reference}, ${customerId}, ${source}::booking_source,
          ${channel}::booking_channel, ${hotelId},
          -- PENDING, and it stays PENDING until money moves. An order counted
          -- as sold before it is paid inflates every figure the platform
          -- reports about itself.
          'PENDING', 'MAD',
          ${basket.cart.grossCents}, ${basket.cart.discountCents},
          ${input.idempotencyKey},
          ${basket.promotion?.applied ? basket.promotion.promotionId : null},
          -- The conditions the traveller accepted, by version: they will change,
          -- and a dispute is decided on the text in force when they booked.
          now(), ${TERMS_VERSION}
        )
        RETURNING id
      `);

      const orderId = orderRows[0]!.id;
      const lines: OrderLineView[] = [];

      let discounted = 0;
      const funded = (n: number) =>
        basket.promotion?.applied && basket.cart.discountCents
          ? Math.round((n * basket.promotion.operatorFundedCents) / basket.cart.discountCents)
          : 0;
      for (const [index, priced] of basket.cart.lines.entries()) {
        const operatorDiscountCents =
          funded(discounted + priced.discountCents) - funded(discounted);
        discounted += priced.discountCents;
        const resolved = basket.lines.find((line) => line.ref === priced.ref)!;

        const bookingRows = await tx.execute<{ id: string; reference: string }>(sql`
          INSERT INTO bookings (
            order_id, reference, experience_id, operator_id, slot_id, customer_id,
            status, commission_channel, commission_rate_bps,
            pax_adult, pax_child, pax_infant,
            gross_amount_cents, commission_cents, hotel_commission_cents,
            operator_amount_cents, price_breakdown, customer_note
          )
          VALUES (
            ${orderId},
            -- The voucher code, derived from the order's reference and the
            -- line's position. Distinct from the order reference on purpose:
            -- a cart is scanned once per experience, by a different guide each
            -- time, and one code for the whole order could be presented twice.
            ${`${reference}-${index + 1}`},
            ${resolved.experienceId}, ${resolved.operatorId}, ${resolved.slotId}, ${customerId},
            'PENDING', ${channel}::booking_channel, ${priced.rateBps},
            ${resolved.adults}, ${resolved.children}, ${resolved.infants},
            ${resolved.grossAmountCents}, ${priced.commissionCents}, 0,
            ${priced.operatorAmountCents},
            -- The resolved quote, frozen. A booking is never re-priced: what
            -- the traveller was charged in June still reads as that in
            -- December, whatever the rules say by then.
            -- Serialised here rather than handed over as an object. The driver
            -- binds an unrecognised value with String(), which turns a
            -- breakdown into the literal text "[object Object]" — accepted by
            -- nothing, and the insert fails at the moment a traveller pays.
            ${JSON.stringify({
              quote: resolved.breakdown,
              operatorDiscountCents,
              isPrivate: resolved.isPrivate,
              reservedSeats: resolved.pax,
              surcharge: resolved.surcharge,
              discountCents: priced.discountCents,
              promotionCode: basket.promotion?.applied ? basket.promotion.code : null,
            })}::jsonb,
            ${input.traveller.note ?? null}
          )
          RETURNING id, reference
        `);

        const booking = bookingRows[0]!;

        // The hold now names the order it belongs to. Matched on the slot,
        // which is unique within an order because two lines on one departure
        // are refused — and that refusal is what makes this join safe.
        await tx.execute(sql`
          UPDATE capacity_holds SET order_id = ${orderId}
          WHERE id = ${holdBySlot.get(resolved.slotId)!}
        `);

        lines.push({
          bookingId: booking.id,
          reference: booking.reference,
          experienceSlug: resolved.experienceSlug,
          title: resolved.title,
          startsAt: resolved.startsAt,
          adults: resolved.adults,
          children: resolved.children,
          infants: resolved.infants,
          grossAmountCents: resolved.grossAmountCents,
          discountCents: priced.discountCents,
          status: 'PENDING',
        });
      }

      this.logger.log(
        { orderId, reference, lines: lines.length, totalCents: basket.cart.totalCents },
        'Order created, seats held',
      );

      const expiry = await tx.execute<{ expires_at: string | null }>(sql`
        SELECT min(expires_at) AS expires_at FROM capacity_holds
        WHERE order_id = ${orderId} AND released_at IS NULL
      `);

      return {
        orderId,
        reference,
        status: 'PENDING',
        totalCents: basket.cart.totalCents,
        grossCents: basket.cart.grossCents,
        discountCents: basket.cart.discountCents,
        currency: 'MAD' as const,
        paymentMethod: null,
        holdExpiresAt: expiry[0]?.expires_at ? new Date(expiry[0].expires_at) : null,
        lines,
      };
    });
  }

  /**
   * An order by its id.
   *
   * The **id**, not the customer-facing reference, and that distinction is the
   * access control. `ASL-2026-0001235` is sequential by design — it has to be
   * quotable over the phone to a support agent — so anyone who has one can
   * count to the next. The id is a random uuid, which makes the confirmation
   * URL a capability rather than a guess, and the traveller has it because they
   * were handed it.
   */
  async view(orderId: string): Promise<OrderView> {
    const rows = await this.db.execute<{
      id: string;
      reference: string;
      status: string;
      gross_amount_cents: string;
      discount_amount_cents: string;
      payment_method: string | null;
      hold_expires_at: string | null;
    }>(sql`
      SELECT o.id, o.reference, o.status, o.gross_amount_cents, o.discount_amount_cents,
             o.payment_method::text AS payment_method,
             (SELECT min(h.expires_at) FROM capacity_holds h
              WHERE h.order_id = o.id AND h.released_at IS NULL) AS hold_expires_at
      FROM orders o WHERE o.id = ${orderId}
    `);

    const order = rows[0];
    if (!order) throw ApiException.notFound('Order');

    const lines = await this.db.execute<{
      id: string;
      reference: string;
      slug: string;
      title: string;
      starts_at: string;
      pax_adult: number;
      pax_child: number;
      pax_infant: number;
      gross_amount_cents: number;
      price_breakdown: { discountCents?: number };
      status: string;
    }>(sql`
      SELECT b.id, b.reference, e.slug, coalesce(i.title, e.slug) AS title,
             s.starts_at, b.pax_adult, b.pax_child, b.pax_infant,
             b.gross_amount_cents, b.price_breakdown, b.status::text AS status
      FROM bookings b
      JOIN experiences e ON e.id = b.experience_id
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN customers c ON c.id=b.customer_id LEFT JOIN LATERAL (SELECT title FROM experience_i18n WHERE experience_id=e.id AND lang IN (c.language,'fr') ORDER BY (lang=c.language) DESC LIMIT 1) i ON true
      WHERE b.order_id = ${orderId}
      ORDER BY b.reference
    `);

    const gross = Number(order.gross_amount_cents);
    const discount = Number(order.discount_amount_cents);

    return {
      orderId: order.id,
      reference: order.reference,
      status: order.status,
      grossCents: gross,
      discountCents: discount,
      totalCents: gross - discount,
      currency: 'MAD' as const,
      paymentMethod: order.payment_method,
      holdExpiresAt: order.hold_expires_at ? new Date(order.hold_expires_at) : null,
      lines: lines.map((line) => ({
        bookingId: line.id,
        reference: line.reference,
        experienceSlug: line.slug,
        title: line.title,
        startsAt: new Date(line.starts_at),
        adults: Number(line.pax_adult),
        children: Number(line.pax_child),
        infants: Number(line.pax_infant),
        grossAmountCents: Number(line.gross_amount_cents),
        discountCents: Number(line.price_breakdown?.discountCents ?? 0),
        status: line.status,
      })),
    };
  }

  /**
   * Abandons a checkout the traveller has left.
   *
   * Explicit rather than waiting for the reaper. Somebody who closes the
   * payment page has decided; returning the seats now instead of in fifteen
   * minutes is the difference between the next traveller finding the departure
   * available and finding it apparently full.
   *
   * Only a PENDING order: a confirmed one has a paid booking behind it, and
   * releasing its seats would leave a traveller with a voucher for a departure
   * that no longer counts them.
   */
  async abandon(orderId: string): Promise<{ released: number }> {
    return this.db.transaction(async (tx) => {
      const [order] = await tx.execute<{ status: string }>(
        sql`SELECT status FROM orders WHERE id=${orderId} FOR UPDATE`,
      );
      if (order?.status !== 'PENDING') return { released: 0 };
      const holds = await tx.execute<{ id: string }>(sql`
      SELECT h.id FROM capacity_holds h
      JOIN orders o ON o.id = h.order_id
      WHERE h.order_id = ${orderId} AND h.released_at IS NULL AND o.status = 'PENDING' ORDER BY h.slot_id
    `);

      let released = 0;
      for (const hold of holds) {
        if (await this.availability.releaseHoldWithin(tx, hold.id)) released += 1;
      }

      // Closed whether or not anything was still held.
      //
      // Gating this on `released > 0` meant a traveller who abandoned after the
      // hold window had already lapsed left the order PENDING: the seats were
      // gone, so nothing was released, so nothing was cancelled. The reaper
      // eventually collects it, but until then the order sits in every pending
      // figure the platform reports about itself and reads as still payable.
      //
      // Both statements are guarded on PENDING, which is what keeps this from
      // touching an order that was confirmed in the meantime.
      await tx.execute(sql`
      UPDATE bookings SET status = 'CANCELLED_TIMEOUT', cancelled_at = now(), updated_at = now()
      WHERE order_id = ${orderId} AND status = 'PENDING'
    `);
      await tx.execute(sql`
      UPDATE orders SET status = 'CANCELLED', cancelled_at = now(), updated_at = now()
      WHERE id = ${orderId} AND status = 'PENDING'
    `);

      this.logger.log({ orderId, released }, 'Checkout abandoned');

      return { released };
    });
  }

  private async findByIdempotencyKey(key: string): Promise<OrderView | null> {
    const rows = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM orders WHERE idempotency_key = ${key}
    `);

    return rows[0] ? this.view(rows[0].id) : null;
  }
}

/** PostgreSQL 23505. Recognised without depending on the driver's error class. */
function isUniqueViolation(error: unknown) {
  return databaseErrorCode(error) === UNIQUE_VIOLATION;
}
