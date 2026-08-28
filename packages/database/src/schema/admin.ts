import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  inet,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { adminRole, adminStatus, bookingSource, notificationChannel, recipientType } from './enums';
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
    payload: jsonb('payload').notNull().default({}),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    error: text('error'),
    ...timestamps(),
  },
  (table) => [
    index('notifications_recipient_idx').on(table.recipientType, table.recipientId),
    index('notifications_unsent_idx')
      .on(table.createdAt)
      .where(sql`sent_at IS NULL`),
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
    channel: bookingSource('channel').notNull(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    amountCents: moneyCentsAggregate('amount_cents').notNull(),
    note: text('note'),
    ...timestamps(),
  },
  (table) => [
    check('marketing_spend_amount_non_negative', sql`${table.amountCents} >= 0`),
    check('marketing_spend_period_ordered', sql`${table.periodStart} <= ${table.periodEnd}`),
    index('marketing_spend_channel_idx').on(table.channel, table.periodStart),
  ],
);
