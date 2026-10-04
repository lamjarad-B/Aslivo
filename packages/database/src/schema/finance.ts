import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  cashCollectionStatus,
  collectedByType,
  currency,
  invoiceIssuerType,
  ledgerDirection,
  ledgerEntityType,
  ledgerEntryType,
  paymentMethod,
  paymentProvider,
  paymentStatus,
  payoutBatchStatus,
  payoutStatus,
  webhookProcessingStatus,
} from './enums';
import { moneyCents, moneyCentsAggregate, primaryId, timestamps } from './columns';
import { bookings, orders } from './orders';
import { operators } from './operators';

// -----------------------------------------------------------------------------
// Payments
// -----------------------------------------------------------------------------

/**
 * Payments attach to the **order**, never to a booking. One payment can cover
 * several experiences from several operators; the split is resolved through the
 * bookings, each of which already carries its operator.
 */
export const payments = pgTable(
  'payments',
  {
    id: primaryId(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    provider: paymentProvider('provider').notNull(),
    providerRef: text('provider_ref'),
    method: paymentMethod('method').notNull(),
    amountCents: moneyCentsAggregate('amount_cents').notNull(),
    currency: currency('currency').notNull().default('MAD'),
    status: paymentStatus('status').notNull().default('PENDING'),
    /** Required on every financial creation; makes retries safe. */
    idempotencyKey: text('idempotency_key'),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('payments_amount_non_negative', sql`${table.amountCents} >= 0`),
    unique('payments_idempotency_unique').on(table.idempotencyKey),
    unique('payments_provider_ref_unique').on(table.provider, table.providerRef),
    index('payments_order_idx').on(table.orderId),
    index('payments_status_idx').on(table.status, table.createdAt),
  ],
);

/**
 * APPEND-ONLY. The raw, immutable evidence of what a provider sent us.
 *
 * The source specification listed this table as append-only while also giving
 * it `processed_at` and `error` columns — a contradiction, since processing
 * necessarily mutates them. Splitting evidence from processing state resolves
 * it and preserves what the rule was actually protecting: the payload as
 * received, unaltered, whatever happens downstream.
 */
export const paymentWebhooks = pgTable(
  'payment_webhooks',
  {
    id: primaryId(),
    provider: paymentProvider('provider').notNull(),
    /** Provider event id — the deduplication key for replayed deliveries. */
    eventId: text('event_id').notNull(),
    payload: jsonb('payload').notNull(),
    /** Verified before any processing; a false value must never be trusted. */
    signatureValid: boolean('signature_valid').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_webhooks_provider_event_unique').on(table.provider, table.eventId),
    index('payment_webhooks_received_idx').on(table.receivedAt),
  ],
);

/** Mutable processing state, kept out of the immutable evidence table. */
export const paymentWebhookProcessing = pgTable(
  'payment_webhook_processing',
  {
    webhookId: uuid('webhook_id')
      .primaryKey()
      .references(() => paymentWebhooks.id),
    status: webhookProcessingStatus('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    index('payment_webhook_processing_pending_idx')
      .on(table.status)
      .where(sql`status = 'PENDING'`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: primaryId(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    /**
     * Null for a goodwill gesture covering the whole order, which is then
     * allocated pro rata across its bookings. Set when the refund is
     * attributable to one operator's line.
     */
    bookingId: uuid('booking_id').references(() => bookings.id),
    amountCents: moneyCents('amount_cents').notNull(),
    reason: text('reason').notNull(),
    idempotencyKey: text('idempotency_key'),
    /** Null while owed and not yet accepted by the provider: the row is the decision. */
    executedAt: timestamp('executed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (table) => [
    check('refunds_amount_positive', sql`${table.amountCents} > 0`),
    check('refunds_attempts_non_negative', sql`${table.attempts} >= 0`),
    unique('refunds_idempotency_unique').on(table.idempotencyKey),
    index('refunds_payment_idx').on(table.paymentId),
  ],
);

/**
 * Cash collected on site — the Moroccan norm, and absent from every
 * international platform. Treated as a first-class payment flow to be
 * reconciled, not as an exception.
 */
export const cashCollections = pgTable(
  'cash_collections',
  {
    id: primaryId(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    collectedByType: collectedByType('collected_by_type').notNull(),
    collectedById: uuid('collected_by_id').notNull(),
    amountCents: moneyCents('amount_cents').notNull(),
    /** Quoted to a person chasing a discrepancy; the id alone is unusable. */
    bookingReference: text('booking_reference'),
    declaredAt: timestamp('declared_at', { withTimezone: true }).notNull().defaultNow(),
    reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
    status: cashCollectionStatus('status').notNull().default('DECLARED'),
    /**
     * Why the nightly sweep could not settle this one.
     *
     * Written by the job, read by a person. A status says somebody must look;
     * this says what they are looking for — the difference between a queue
     * somebody works and a queue somebody stops opening.
     */
    discrepancyReason: text('discrepancy_reason'),
    ...timestamps(),
  },
  (table) => [
    check('cash_collections_amount_positive', sql`${table.amountCents} > 0`),
    // One per booking: the confirmation path is reached from a webhook, and
    // providers redeliver by design. Without this a redelivery declares the
    // same cash twice.
    unique('cash_collections_booking_unique').on(table.bookingId),
    index('cash_collections_booking_idx').on(table.bookingId),
    index('cash_collections_status_idx').on(table.status, table.declaredAt),
  ],
);

// -----------------------------------------------------------------------------
// Ledger
// -----------------------------------------------------------------------------

/**
 * Running balance per entity.
 *
 * This table exists to fix a genuine race in the source design: two concurrent
 * ledger inserts for the same operator would both read the same prior balance
 * and write the same `balance_after_cents`. In an append-only ledger that
 * corruption is silent and unrepairable.
 *
 * Every ledger write locks the matching row here `FOR UPDATE`, which serialises
 * balance computation per entity while leaving different entities concurrent.
 */
export const entityBalances = pgTable(
  'entity_balances',
  {
    entityType: ledgerEntityType('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    balanceCents: moneyCentsAggregate('balance_cents')
      .notNull()
      .default(sql`0`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.entityType, table.entityId] })],
);

/**
 * APPEND-ONLY. The financial record of the platform.
 *
 * Reconstructing accounting after the fact is impossible, which is why every
 * financial operation writes here and nothing ever updates or deletes.
 *
 * Discount accounting: a discounted sale credits the operator the full amount
 * (SALE), debits the commission (COMMISSION), and debits the discount against
 * the PLATFORM (DISCOUNT). The operator's payout is therefore independent of
 * any promotion — they are paid the agreed price, always.
 */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: primaryId(),
    entityType: ledgerEntityType('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    direction: ledgerDirection('direction').notNull(),
    type: ledgerEntryType('type').notNull(),
    amountCents: moneyCentsAggregate('amount_cents').notNull(),
    balanceAfterCents: moneyCentsAggregate('balance_after_cents').notNull(),
    currency: currency('currency').notNull().default('MAD'),

    orderId: uuid('order_id').references(() => orders.id),
    bookingId: uuid('booking_id').references(() => bookings.id),
    payoutId: uuid('payout_id'),
    /** Pairs a reversal with the entry it reverses. */
    relatedEntryId: uuid('related_entry_id'),

    description: text('description'),
    metadata: jsonb('metadata').notNull().default({}),
    correlationId: text('correlation_id'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('ledger_entries_amount_positive', sql`${table.amountCents} > 0`),
    index('ledger_entries_entity_idx').on(table.entityType, table.entityId, table.createdAt),
    index('ledger_entries_booking_idx').on(table.bookingId),
    index('ledger_entries_order_idx').on(table.orderId),
  ],
);

// -----------------------------------------------------------------------------
// Payouts
// -----------------------------------------------------------------------------

export const payoutBatches = pgTable(
  'payout_batches',
  {
    id: primaryId(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    status: payoutBatchStatus('status').notNull().default('DRAFT'),
    totalCents: moneyCentsAggregate('total_cents')
      .notNull()
      .default(sql`0`),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('payout_batches_period_ordered', sql`${table.periodStart} <= ${table.periodEnd}`),
  ],
);

export const payouts = pgTable(
  'payouts',
  {
    id: primaryId(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => payoutBatches.id),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    grossCents: moneyCentsAggregate('gross_cents').notNull(),
    commissionCents: moneyCentsAggregate('commission_cents').notNull(),
    /** Cash the operator already collected on site, netted off. */
    cashOffsetCents: moneyCentsAggregate('cash_offset_cents')
      .notNull()
      .default(sql`0`),
    refundOffsetCents: moneyCentsAggregate('refund_offset_cents')
      .notNull()
      .default(sql`0`),
    /** May be negative: carried over to the following payout. */
    netCents: moneyCentsAggregate('net_cents').notNull(),
    iban: text('iban'),
    status: payoutStatus('status').notNull().default('PENDING'),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    proofUrl: text('proof_url'),
    ...timestamps(),
  },
  (table) => [
    unique('payouts_batch_operator_unique').on(table.batchId, table.operatorId),
    index('payouts_operator_idx').on(table.operatorId, table.createdAt),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: primaryId(),
    bookingId: uuid('booking_id').references(() => bookings.id),
    orderId: uuid('order_id').references(() => orders.id),
    issuerType: invoiceIssuerType('issuer_type').notNull(),
    number: text('number').notNull().unique(),
    amountCents: moneyCentsAggregate('amount_cents').notNull(),
    vatCents: moneyCentsAggregate('vat_cents'),
    pdfUrl: text('pdf_url'),
    /** Anticipates DGI electronic invoicing; format decided at design time. */
    ublXmlUrl: text('ubl_xml_url'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (table) => [index('invoices_booking_idx').on(table.bookingId)],
);

// -----------------------------------------------------------------------------
// Relations
// -----------------------------------------------------------------------------

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  order: one(orders, { fields: [payments.orderId], references: [orders.id] }),
  refunds: many(refunds),
}));

export const paymentWebhooksRelations = relations(paymentWebhooks, ({ one }) => ({
  processing: one(paymentWebhookProcessing),
}));

export const payoutsRelations = relations(payouts, ({ one }) => ({
  batch: one(payoutBatches, { fields: [payouts.batchId], references: [payoutBatches.id] }),
  operator: one(operators, { fields: [payouts.operatorId], references: [operators.id] }),
}));
