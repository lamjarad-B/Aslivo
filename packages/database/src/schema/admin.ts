import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  date,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { adminRole, adminStatus, bookingSource, notificationChannel, recipientType } from './enums';
import { bookings } from './orders';
import { moneyCentsAggregate, primaryId, timestamps, timestampsWithSoftDelete } from './columns';

/** Internal Aslivo staff. Two-factor authentication is mandatory (Phase 3). */
export const adminUsers = pgTable(
  'admin_users',
  {
    id: primaryId(),
    email: text('email').notNull().unique(),
    /** Argon2id. */
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    role: adminRole('role').notNull().default('SUPPORT'),
    /** Encrypted at rest; mandatory for every internal account. */
    totpSecret: text('totp_secret'),
    totpConfirmedAt: timestamp('totp_confirmed_at', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    status: adminStatus('status').notNull().default('ACTIVE'),
    ...timestampsWithSoftDelete(),
  },
  (table) => [index('admin_users_email_idx').on(table.email)],
);

/**
 * APPEND-ONLY. Immutable record of every administrative action.
 *
 * Retained ten years for financial operations. Enforced at database level, not
 * by convention: an audit trail that the application can rewrite is not an
 * audit trail.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: primaryId(),
    actorId: uuid('actor_id'),
    actorType: text('actor_type').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    /** Before/after of what changed — never the full row, never secrets. */
    diff: jsonb('diff').notNull().default({}),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    correlationId: text('correlation_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_log_entity_idx').on(table.entityType, table.entityId, table.createdAt),
    index('audit_log_actor_idx').on(table.actorId, table.createdAt),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: primaryId(),
    recipientType: recipientType('recipient_type').notNull(),
    recipientId: uuid('recipient_id'),
    type: text('type').notNull(),
    channel: notificationChannel('channel').notNull(),
    /**
     * Stable key identifying what this notification is about, for example
     * `booking:<id>:J_MINUS_2`.
     *
     * Unique when present, so a retrying job produces an insert conflict rather
     * than a second message to the customer. At-most-once delivery is a
     * database guarantee here, not something the worker checks for itself:
     * between an application-side read and its write there is a window in which
     * a second worker reads the same answer.
     *
     * Null for notifications with no natural key — a back-office message sent
     * by hand — which are therefore never deduplicated.
     */
    dedupeKey: text('dedupe_key'),
    /**
     * Which booking this concerns.
     *
     * The recipient alone cannot identify a reminder: the same customer may
     * hold several bookings, and a reminder for one must not suppress the other.
     */
    bookingId: uuid('booking_id').references(() => bookings.id),
    payload: jsonb('payload').notNull().default({}),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /** Separates a transient outage from an address that will never work. */
    attempts: integer('attempts').notNull().default(0),
    /**
     * Lease held by the worker currently attempting delivery; in the past means
     * unclaimed.
     *
     * A unique key alone gives at-most-once only if a failure is never retried,
     * which would silently cost a traveller their reminder whenever a mail
     * server hiccups. Allowing a retry naively reopens the double-send window.
     * The lease closes it: claiming moves this into the future inside the same
     * statement that conflicts on the key, so a second worker re-evaluates
     * against the updated row and gets nothing. It expires, so a worker that
     * dies mid-send does not strand the notification forever.
     */
    claimedUntil: timestamp('claimed_until', { withTimezone: true })
      .notNull()
      .default(sql`'-infinity'`),
    error: text('error'),
    ...timestamps(),
  },
  (table) => [
    index('notifications_recipient_idx').on(table.recipientType, table.recipientId),
    index('notifications_booking_idx').on(table.bookingId),
    uniqueIndex('notifications_dedupe_key_unique')
      .on(table.dedupeKey)
      .where(sql`dedupe_key IS NOT NULL`),
    index('notifications_unsent_idx')
      .on(table.createdAt)
      .where(sql`sent_at IS NULL`),
    index('notifications_retryable_idx')
      .on(table.claimedUntil)
      .where(sql`sent_at IS NULL`),
    check('notifications_attempts_non_negative', sql`attempts >= 0`),
  ],
);

/**
 * Marketing spend per channel, entered manually.
 *
 * Required by the budget discipline rule: no paid channel is scaled while its
 * cost per booking exceeds the threshold, measured weekly. The spend side of
 * that ratio exists in no other table.
 */
export const marketingSpend = pgTable(
  'marketing_spend',
  {
    id: primaryId(),
    /**
     * Reuses `booking_source` so spend and bookings are counted against the
     * same vocabulary. Two channel lists would drift, and the ratio between
     * them would quietly stop meaning anything.
     */
    channel: bookingSource('channel').notNull(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    amountCents: moneyCentsAggregate('amount_cents').notNull(),
    /**
     * Who entered the figure.
     *
     * These are numbers a person reads off four advertising dashboards, and
     * they get questioned. A figure with no attribution cannot be checked
     * against anything.
     */
    recordedBy: uuid('recorded_by').references(() => adminUsers.id),
    note: text('note'),
    ...timestamps(),
  },
  (table) => [
    check('marketing_spend_amount_non_negative', sql`${table.amountCents} >= 0`),
    check('marketing_spend_period_ordered', sql`${table.periodStart} <= ${table.periodEnd}`),
    index('marketing_spend_channel_idx').on(table.channel, table.periodStart),
    // Overlap exclusion lives in migration 0004: two overlapping periods for
    // one channel would be summed, doubling the spend and making the channel
    // look twice as expensive as it is. Drizzle cannot express EXCLUDE, so the
    // constraint is written by hand there.
  ],
);

/**
 * Displayed currencies (EF-165, RG-164).
 *
 * Entered by a person in the back office, never fetched from a feed: a
 * displayed price is a commercial commitment, and the margin over the reference
 * rate is a pricing decision the interface is required to show. `updatedAt` is
 * load-bearing — a rate past its freshness window is not offered, because a
 * converted price from a stale rate looks exactly as authoritative as a good
 * one.
 */
export const fxRates = pgTable(
  'fx_rates',
  {
    /** ISO 4217. One live rate per currency, replaced in place. */
    currency: char('currency', { length: 3 }).primaryKey(),
    /** Units of the target currency for one dirham, before margin. */
    referenceRate: numeric('reference_rate', { precision: 12, scale: 6 }).notNull(),
    /** Shown beside every converted price. Never hidden — that is RG-164. */
    marginBps: integer('margin_bps').notNull().default(0),
    /** Disabled rather than deleted, so turning one off does not lose the rate. */
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => adminUsers.id),
  },
  (table) => [
    check('fx_rates_currency_iso', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check('fx_rates_rate_positive', sql`${table.referenceRate} > 0`),
    check('fx_rates_margin_range', sql`${table.marginBps} BETWEEN 0 AND 1000`),
    check('fx_rates_not_settlement', sql`${table.currency} <> 'MAD'`),
  ],
);
