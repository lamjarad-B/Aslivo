import { relations, sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { slotExceptionAction, slotStatus } from './enums';
import { moneyCents, primaryId, timestamps } from './columns';
import { experiences } from './catalog';

export const availabilityRules = pgTable(
  'availability_rules',
  {
    id: primaryId(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    /** ISO weekdays, 1 = Monday. */
    daysOfWeek: smallint('days_of_week').array().notNull(),
    startTime: time('start_time').notNull(),
    capacity: integer('capacity').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to').notNull(),
    /** Minimum lead time before departure. */
    cutoffMinutes: integer('cutoff_minutes').notNull().default(240),
    ...timestamps(),
  },
  (table) => [
    check('availability_rules_capacity_positive', sql`${table.capacity} > 0`),
    check('availability_rules_validity_ordered', sql`${table.validFrom} <= ${table.validTo}`),
    index('availability_rules_experience_idx').on(table.experienceId),
  ],
);

/**
 * The single source of truth for availability.
 *
 *   available = capacity_total - capacity_held - capacity_booked - capacity_external
 *
 * The four counters are kept distinct from the very first slot. Merging held
 * with booked, or omitting external, would force a risky data migration over
 * live slots the day shared resources or channel synchronisation arrive.
 *
 * `capacity_external` is fed in V1 by the operator's manual declarations
 * (external_blocks). The availability calculation would be identical if an
 * automatic synchronisation ever fed it instead.
 */
export const availabilitySlots = pgTable(
  'availability_slots',
  {
    id: primaryId(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),

    capacityTotal: integer('capacity_total').notNull(),
    /** Reserved during checkout, released by the reaper on expiry. */
    capacityHeld: integer('capacity_held').notNull().default(0),
    capacityBooked: integer('capacity_booked').notNull().default(0),
    /** Declared as sold on another channel by the operator. */
    capacityExternal: integer('capacity_external').notNull().default(0),

    /** Booking closes this many minutes before departure. */
    cutoffMinutes: integer('cutoff_minutes').notNull().default(0),

    status: slotStatus('status').notNull().default('OPEN'),
    ...timestamps(),
  },
  (table) => [
    unique('availability_slots_experience_start_unique').on(table.experienceId, table.startsAt),

    // Database-level guarantee that overselling cannot be persisted, whatever
    // the application does. The row lock prevents the race; this catches bugs.
    check(
      'availability_slots_capacity_not_oversold',
      sql`${table.capacityHeld} + ${table.capacityBooked} + ${table.capacityExternal} <= ${table.capacityTotal}`,
    ),
    check(
      'availability_slots_counters_non_negative',
      sql`
      ${table.capacityHeld} >= 0 AND ${table.capacityBooked} >= 0 AND ${table.capacityExternal} >= 0
    `,
    ),
    check('availability_slots_total_positive', sql`${table.capacityTotal} >= 0`),

    index('availability_slots_experience_start_idx').on(
      table.experienceId,
      table.startsAt,
      table.status,
    ),
    index('availability_slots_open_idx')
      .on(table.startsAt)
      .where(sql`status = 'OPEN'`),
  ],
);

export const slotExceptions = pgTable(
  'slot_exceptions',
  {
    id: primaryId(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    action: slotExceptionAction('action').notNull(),
    capacity: integer('capacity'),
    priceCents: moneyCents('price_cents'),
    reason: text('reason'),
    ...timestamps(),
  },
  (table) => [unique('slot_exceptions_experience_date_unique').on(table.experienceId, table.date)],
);

/**
 * Manual declaration of seats sold elsewhere (EF-126).
 *
 * This is a full V1 requirement, not preparation for a later version: it
 * delivers roughly 80 % of multi-channel value — no double-selling, one
 * calendar, no more paper ledger — for two days of work.
 */
export const externalBlocks = pgTable(
  'external_blocks',
  {
    id: primaryId(),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => availabilitySlots.id, { onDelete: 'cascade' }),
    /** Free text: "GetYourGuide", "Viator", "Direct", "Agence". */
    channelLabel: text('channel_label').notNull(),
    pax: integer('pax').notNull(),
    note: text('note'),
    declaredBy: uuid('declared_by'),
    declaredAt: timestamp('declared_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('external_blocks_pax_positive', sql`${table.pax} > 0`),
    index('external_blocks_slot_idx').on(table.slotId),
  ],
);

/**
 * Temporary seat holds during checkout.
 *
 * Both `orderId` and `bookingId` are nullable, and that is deliberate. A
 * multi-experience cart holds several slots *before* any booking row exists —
 * a `booking_id NOT NULL` column would make the cart impossible to build
 * without restructuring this table later.
 *
 * `idempotencyKey` lets a retried checkout request reuse its own hold instead
 * of consuming a second seat. Its uniqueness is scoped to **live** holds: a
 * released hold has given its seats back, so a retry must be able to take them
 * again. Enforcing it unconditionally made every retry after a failed checkout
 * collide with the row it had just released, permanently.
 */
export const capacityHolds = pgTable(
  'capacity_holds',
  {
    id: primaryId(),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => availabilitySlots.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id'),
    bookingId: uuid('booking_id'),
    pax: integer('pax').notNull(),
    idempotencyKey: text('idempotency_key'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Null while the hold is live. Guards the reaper against double release. */
    releasedAt: timestamp('released_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('capacity_holds_pax_positive', sql`${table.pax} > 0`),
    // One *live* hold per key, not one row ever — see the note above.
    uniqueIndex('capacity_holds_live_idempotency_unique')
      .on(table.idempotencyKey)
      .where(sql`idempotency_key IS NOT NULL AND released_at IS NULL`),
    // Partial index: the reaper only ever looks at live holds, which are a
    // small and bounded subset.
    index('capacity_holds_live_idx')
      .on(table.expiresAt)
      .where(sql`released_at IS NULL`),
    index('capacity_holds_slot_idx').on(table.slotId),
    index('capacity_holds_order_idx').on(table.orderId),
  ],
);

export const availabilitySlotsRelations = relations(availabilitySlots, ({ one, many }) => ({
  experience: one(experiences, {
    fields: [availabilitySlots.experienceId],
    references: [experiences.id],
  }),
  externalBlocks: many(externalBlocks),
  holds: many(capacityHolds),
}));

export const capacityHoldsRelations = relations(capacityHolds, ({ one }) => ({
  slot: one(availabilitySlots, {
    fields: [capacityHolds.slotId],
    references: [availabilitySlots.id],
  }),
}));
