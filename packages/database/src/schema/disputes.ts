import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorType } from './enums';
import { availabilitySlots } from './availability';
import { bookings, customers } from './orders';
import { operators } from './operators';
import { disputeOutcome, disputeReason, disputeStatus, incidentSeverity } from './enums';
import { primaryId, timestamps } from './columns';

/**
 * Disputes.
 *
 * A dispute is a claim about money, and an open one freezes the operator's
 * payout for the booking it concerns. `selectPayable` has read that flag since
 * Phase 13 against a hardcoded `false`, so this table joins into the payout
 * query without the decision itself changing.
 */
export const disputes = pgTable(
  'disputes',
  {
    id: primaryId(),

    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    customerId: uuid('customer_id').references(() => customers.id),

    reason: disputeReason('reason').notNull(),
    status: disputeStatus('status').notNull().default('OPEN'),

    openedBy: actorType('opened_by').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),

    /**
     * Frozen at opening.
     *
     * The target depends on the reason — a safety claim gets one day, everything
     * else five. Deriving it on read would let a change to those numbers
     * silently move the deadline of every dispute already in flight.
     */
    resolutionDueAt: timestamp('resolution_due_at', { withTimezone: true }).notNull(),

    description: text('description').notNull(),

    outcome: disputeOutcome('outcome'),
    refundCents: integer('refund_cents').notNull().default(0),
    resolutionNote: text('resolution_note'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),

    /** A resolved dispute never reopens; a new claim links back to the old one. */
    supersedesId: uuid('supersedes_id'),

    ...timestamps(),
  },
  (table) => [
    check('disputes_refund_non_negative', sql`${table.refundCents} >= 0`),
    // A settled dispute states what was decided. Without this, one marked
    // resolved with no outcome would unfreeze a payout while nobody had ruled.
    check(
      'disputes_resolution_is_complete',
      sql`(${table.status} IN ('RESOLVED', 'CLOSED'))
          = (${table.outcome} IS NOT NULL AND ${table.resolvedAt} IS NOT NULL)`,
    ),
    // `IS NOT NULL` is load-bearing: a CHECK fails only on FALSE, and
    // `NULL IN (...)` is NULL. Without it, a refund could be attached to a
    // dispute that has decided nothing.
    check(
      'disputes_refund_needs_outcome',
      sql`${table.refundCents} = 0
          OR (${table.outcome} IS NOT NULL
              AND ${table.outcome} IN ('REFUND_FULL', 'REFUND_PARTIAL', 'GOODWILL'))`,
    ),
    index('disputes_operator_idx').on(table.operatorId, table.openedAt.desc()),
  ],
);

export const disputeMessages = pgTable(
  'dispute_messages',
  {
    id: primaryId(),
    disputeId: uuid('dispute_id')
      .notNull()
      .references(() => disputes.id),
    authorType: actorType('author_type').notNull(),
    authorId: uuid('author_id'),
    body: text('body').notNull(),
    /**
     * Never shown to the operator or the traveller, but stored alongside so the
     * timeline reads in one query: a moderator needs what was said and what was
     * noted, in order.
     */
    internal: boolean('internal').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('dispute_messages_dispute_idx').on(table.disputeId, table.createdAt)],
);

export const disputeEvidence = pgTable(
  'dispute_evidence',
  {
    id: primaryId(),
    disputeId: uuid('dispute_id')
      .notNull()
      .references(() => disputes.id),
    uploadedBy: actorType('uploaded_by').notNull(),
    fileUrl: text('file_url').notNull(),
    /** Proves the file examined is the file still served. */
    fileHashSha256: text('file_hash_sha256').notNull(),
    caption: text('caption'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('dispute_evidence_dispute_idx').on(table.disputeId, table.createdAt)],
);

/**
 * Incidents.
 *
 * Reported while the service is running or just after. Deliberately lighter
 * than a dispute: the value of an incident report is entirely in arriving
 * quickly, and one that waits for a workflow arrives after the day is lost.
 */
export const incidents = pgTable(
  'incidents',
  {
    id: primaryId(),
    bookingId: uuid('booking_id').references(() => bookings.id),
    slotId: uuid('slot_id').references(() => availabilitySlots.id),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),

    severity: incidentSeverity('severity').notNull().default('MINOR'),
    reportedBy: actorType('reported_by').notNull(),
    reporterId: uuid('reporter_id'),
    description: text('description').notNull(),

    /** Set when the report went to a human rather than into a queue. */
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: uuid('acknowledged_by'),
    /** A dispute that grew out of this report. An incident is not one itself. */
    disputeId: uuid('dispute_id').references(() => disputes.id),

    ...timestamps(),
  },
  (table) => [
    // Nothing to investigate without one or the other.
    check(
      'incidents_needs_context',
      sql`${table.bookingId} IS NOT NULL OR ${table.slotId} IS NOT NULL`,
    ),
    index('incidents_operator_idx').on(table.operatorId, table.createdAt.desc()),
  ],
);

export const disputesRelations = relations(disputes, ({ one, many }) => ({
  booking: one(bookings, { fields: [disputes.bookingId], references: [bookings.id] }),
  operator: one(operators, { fields: [disputes.operatorId], references: [operators.id] }),
  messages: many(disputeMessages),
  evidence: many(disputeEvidence),
}));

export const disputeMessagesRelations = relations(disputeMessages, ({ one }) => ({
  dispute: one(disputes, { fields: [disputeMessages.disputeId], references: [disputes.id] }),
}));

export const disputeEvidenceRelations = relations(disputeEvidence, ({ one }) => ({
  dispute: one(disputes, { fields: [disputeEvidence.disputeId], references: [disputes.id] }),
}));

export const incidentsRelations = relations(incidents, ({ one }) => ({
  operator: one(operators, { fields: [incidents.operatorId], references: [operators.id] }),
  dispute: one(disputes, { fields: [incidents.disputeId], references: [disputes.id] }),
}));
