import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  actorType,
  bookingChannel,
  bookingSource,
  bookingStatus,
  currency,
  guaranteeKind,
  language,
  orderStatus,
  paymentMethod,
  scanMethod,
} from './enums';
import {
  moneyCents,
  moneyCentsAggregate,
  primaryId,
  timestamps,
  timestampsWithSoftDelete,
} from './columns';
import { experiences } from './catalog';
import { availabilitySlots } from './availability';
import { operators } from './operators';
import { hotels } from './hotels';

export const customers = pgTable(
  'customers',
  {
    id: primaryId(),
    email: text('email'),
    phone: text('phone'),
    fullName: text('full_name').notNull(),
    nationality: text('nationality'),
    language: language('language').notNull().default('fr'),
    /** Drives resident pricing from Phase 17; captured from V1 regardless. */
    isResident: boolean('is_resident').notNull().default(false),
    ...timestampsWithSoftDelete(),
  },
  (table) => [
    index('customers_email_idx').on(table.email),
    index('customers_phone_idx').on(table.phone),
  ],
);

/**
 * An order is the **money unit**; a booking is the **settlement unit**.
 * Splits live on the line, movement of money lives on the order.
 *
 * V1 only ever creates single-line orders. The table exists from the start
 * because retrofitting it later would mean rewriting payments, refunds and the
 * ledger rather than adding to them — the multi-experience cart (Phase 19)
 * would become a rewrite instead of a feature.
 */
export const orders = pgTable(
  'orders',
  {
    id: primaryId(),
    /** Customer-facing code, e.g. ASL-2026-0001234. */
    reference: text('reference').notNull().unique(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),

    /** Acquisition context of the order as a whole. */
    source: bookingSource('source').notNull(),
    channel: bookingChannel('channel').notNull(),
    hotelId: uuid('hotel_id').references(() => hotels.id),

    status: orderStatus('status').notNull().default('PENDING'),

    /** Displayed to the customer; settlement is always in dirhams. */
    currencyDisplayed: currency('currency_displayed').notNull().default('MAD'),
    /** Shown to the customer with its margin, never hidden (RG-164). */
    fxRate: numeric('fx_rate', { precision: 12, scale: 6 }),
    paymentMethod: paymentMethod('payment_method'),

    grossAmountCents: moneyCentsAggregate('gross_amount_cents')
      .notNull()
      .default(sql`0`),
    discountAmountCents: moneyCentsAggregate('discount_amount_cents')
      .notNull()
      .default(sql`0`),

    /**
     * Client-generated, on the public funnel only.
     *
     * A traveller whose connection drops as they submit will press the button
     * again, and unlike a receptionist there is nobody to notice that two
     * orders were created. Null for the concierge desk and the back office,
     * where the caller is authenticated and a human is watching — which is why
     * the uniqueness is a partial index rather than a constraint.
     */
    idempotencyKey: text('idempotency_key'),

    /**
     * The campaign applied at creation.
     *
     * `promotion_redemptions` records consumption at confirmation, because that
     * is when a budget is actually spent. This records the decision, minutes
     * earlier, and survives an order that is never confirmed.
     */
    promotionId: uuid('promotion_id'),

    /**
     * The payment whose capture confirmed this order.
     *
     * Distinguishes a redelivered capture (the same payment, nothing to do)
     * from a second charge on an order already paid (refunded). References
     * `payments` in the migration; not declared here to avoid an import cycle.
     */
    settledByPaymentId: uuid('settled_by_payment_id'),

    /** When the traveller accepted the booking conditions, and which version. Web orders only. */
    termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
    termsVersion: text('terms_version'),

    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check(
      'orders_amounts_non_negative',
      sql`
      ${table.grossAmountCents} >= 0 AND ${table.discountAmountCents} >= 0
    `,
    ),
    index('orders_customer_idx').on(table.customerId, table.createdAt),
    index('orders_source_idx').on(table.source, table.createdAt),
    index('orders_status_idx').on(table.status, table.createdAt),
  ],
);

/**
 * One booking = one experience with one operator.
 *
 * `commissionChannel` is intentionally separate from `orders.channel`. A cart
 * entered through operator A's own link but containing operator B's experience
 * needs both levels: the order records how the customer was acquired, the line
 * records what the commission rate follows. This is precisely the
 * anti-circumvention rule (RG-203) and it cannot be expressed with one column.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: primaryId(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    /** Voucher code, scanned per experience. Distinct from orders.reference. */
    reference: text('reference').notNull().unique(),

    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => availabilitySlots.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),

    status: bookingStatus('status').notNull().default('PENDING'),

    /** Frozen at confirmation: the rate that applied, not today's rate. */
    commissionChannel: bookingChannel('commission_channel').notNull(),
    commissionRateBps: integer('commission_rate_bps').notNull(),

    paxAdult: integer('pax_adult').notNull(),
    paxChild: integer('pax_child').notNull().default(0),
    paxInfant: integer('pax_infant').notNull().default(0),

    grossAmountCents: moneyCents('gross_amount_cents').notNull(),
    commissionCents: moneyCents('commission_cents').notNull(),
    hotelCommissionCents: moneyCents('hotel_commission_cents').notNull().default(0),
    /** Independent of any discount: the operator is paid the agreed price. */
    operatorAmountCents: moneyCents('operator_amount_cents').notNull(),

    /**
     * Resolved quote snapshot: base, tier, surcharges, discount lines.
     *
     * The real forward-compatibility lever. Per-date surcharges and promotions
     * land as new keys, and a historical booking is never re-priced — what the
     * customer was charged stays exactly reproducible.
     */
    priceBreakdown: jsonb('price_breakdown').notNull().default({}),

    customerNote: text('customer_note'),

    /**
     * Self-service date changes made by the traveller (EF-167).
     *
     * Counted rather than derived from the event history: the rule is "once",
     * and inferring it would make the limit depend on which events happened to
     * be written. A booking that moves repeatedly holds a seat on every
     * departure it touches and lands on none of them.
     */
    lateMove: boolean('late_move').notNull().default(false),
    movesUsed: integer('moves_used').notNull().default(0),

    /**
     * What the desk took behind a cash booking over the threshold (RG-163).
     *
     * Recorded, not taken: no card-imprint provider is contracted, and the
     * recourse that actually exists is the establishment's — a folio, an
     * imprint on their own terminal, a deposit at the desk.
     */
    guaranteeKind: guaranteeKind('guarantee_kind'),
    /** The desk's own reference: a folio number, a terminal slip, a receipt. */
    guaranteeReference: text('guarantee_reference'),
    lastMovedAt: timestamp('last_moved_at', { withTimezone: true }),

    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    /** Set by the scan: proof of execution, and what makes payout eligible. */
    executedAt: timestamp('executed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('bookings_moves_non_negative', sql`${table.movesUsed} >= 0`),
    check('bookings_pax_positive', sql`${table.paxAdult} + ${table.paxChild} > 0`),
    check(
      'bookings_pax_non_negative',
      sql`
      ${table.paxAdult} >= 0 AND ${table.paxChild} >= 0 AND ${table.paxInfant} >= 0
    `,
    ),
    check(
      'bookings_amounts_non_negative',
      sql`
      ${table.grossAmountCents} >= 0 AND ${table.commissionCents} >= 0
      AND ${table.operatorAmountCents} >= 0 AND ${table.hotelCommissionCents} >= 0
    `,
    ),
    check(
      'bookings_commission_rate_range',
      sql`${table.commissionRateBps} >= 0 AND ${table.commissionRateBps} <= 10000`,
    ),
    index('bookings_order_idx').on(table.orderId),
    index('bookings_operator_status_idx').on(table.operatorId, table.status, table.createdAt),
    index('bookings_customer_idx').on(table.customerId, table.createdAt),
    index('bookings_slot_idx').on(table.slotId),
    index('bookings_executed_idx')
      .on(table.executedAt)
      .where(sql`executed_at IS NOT NULL`),
  ],
);

/**
 * APPEND-ONLY. Every state transition, forever.
 *
 * Enforced at database level (REVOKE + trigger), not by application discipline:
 * one mistaken UPDATE would silently corrupt the audit trail, and there would
 * be no way to detect it afterwards.
 */
export const bookingEvents = pgTable(
  'booking_events',
  {
    id: primaryId(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    fromStatus: bookingStatus('from_status'),
    toStatus: bookingStatus('to_status').notNull(),
    actorType: actorType('actor_type').notNull(),
    actorId: uuid('actor_id'),
    reason: text('reason'),
    metadata: jsonb('metadata').notNull().default({}),
    correlationId: text('correlation_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('booking_events_booking_idx').on(table.bookingId, table.createdAt)],
);

export const vouchers = pgTable(
  'vouchers',
  {
    id: primaryId(),
    bookingId: uuid('booking_id')
      .notNull()
      .unique()
      .references(() => bookings.id),
    qrCode: text('qr_code').notNull().unique(),
    /** Six digits, quotable over the phone when scanning is impossible. */
    shortCode: text('short_code').notNull().unique(),
    pdfUrl: text('pdf_url'),
    scannedAt: timestamp('scanned_at', { withTimezone: true }),
    scannedBy: uuid('scanned_by'),
    scanMethod: scanMethod('scan_method'),
    ...timestamps(),
  },
  (table) => [
    unique('vouchers_booking_unique').on(table.bookingId),
    index('vouchers_short_code_idx').on(table.shortCode),
  ],
);

// -----------------------------------------------------------------------------
// Relations
// -----------------------------------------------------------------------------

export const ordersRelations = relations(orders, ({ one, many }) => ({
  customer: one(customers, { fields: [orders.customerId], references: [customers.id] }),
  hotel: one(hotels, { fields: [orders.hotelId], references: [hotels.id] }),
  bookings: many(bookings),
}));

export const bookingsRelations = relations(bookings, ({ one, many }) => ({
  order: one(orders, { fields: [bookings.orderId], references: [orders.id] }),
  experience: one(experiences, {
    fields: [bookings.experienceId],
    references: [experiences.id],
  }),
  operator: one(operators, { fields: [bookings.operatorId], references: [operators.id] }),
  slot: one(availabilitySlots, {
    fields: [bookings.slotId],
    references: [availabilitySlots.id],
  }),
  customer: one(customers, { fields: [bookings.customerId], references: [customers.id] }),
  voucher: one(vouchers),
  events: many(bookingEvents),
}));
