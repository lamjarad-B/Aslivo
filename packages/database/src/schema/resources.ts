import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { availabilitySlots } from './availability';
import { experiences } from './catalog';
import { operators } from './operators';
import { resourceKind } from './enums';
import { primaryId, timestamps } from './columns';

/**
 * Guides, vehicles, venues.
 *
 * A resource is consumed by a **departure**, not by a passenger: one minibus
 * carries the whole group, and a second booking does not need a second
 * minibus. It is shared across experiences, which is the point — an operator
 * running a desert tour and a city circuit with one vehicle cannot sell both at
 * nine in the morning, and neither experience's seat count says so.
 */
export const resources = pgTable(
  'resources',
  {
    id: primaryId(),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),

    kind: resourceKind('kind').notNull(),
    name: text('name').notNull(),

    /**
     * How many exist and can run at once.
     *
     * Three interchangeable guides of the same qualification are one resource
     * of capacity three, not three resources. Modelling them separately would
     * force the operator to name a guide at booking time, months ahead, and
     * reshuffle every allocation the first time one is ill.
     */
    capacity: integer('capacity').notNull().default(1),

    /** Seats the vehicle carries, or people the venue holds. Informational. */
    seats: integer('seats'),

    active: boolean('active').notNull().default(true),

    ...timestamps(),
  },
  (table) => [
    check('resources_capacity_positive', sql`${table.capacity} > 0`),
    check('resources_seats_positive', sql`${table.seats} IS NULL OR ${table.seats} > 0`),
    index('resources_operator_idx')
      .on(table.operatorId, table.kind)
      .where(sql`active`),
  ],
);

/** Which resources an experience needs, and how many units per departure. */
export const experienceResources = pgTable(
  'experience_resources',
  {
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => resources.id),
    /** Per departure, never per passenger. */
    units: integer('units').notNull().default(1),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.experienceId, table.resourceId] }),
    check('experience_resources_units_positive', sql`${table.units} > 0`),
    index('experience_resources_resource_idx').on(table.resourceId),
  ],
);

/**
 * A resource committed to a departure for its duration.
 *
 * Capacity above one is checked by a read-then-write under the resource's
 * advisory lock rather than by an `EXCLUDE` constraint: exclusion can forbid
 * any overlap, but it cannot express "at most three at once".
 */
export const resourceAllocations = pgTable(
  'resource_allocations',
  {
    id: primaryId(),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => resources.id),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => availabilitySlots.id, { onDelete: 'cascade' }),

    units: integer('units').notNull().default(1),

    /**
     * Denormalised from the slot and its experience duration.
     *
     * Overlap is asked on every hold, and resolving it through two joins on the
     * hot path would put the experience table inside the seat lock.
     */
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('resource_allocations_units_positive', sql`${table.units} > 0`),
    check('resource_allocations_window_ordered', sql`${table.endsAt} > ${table.startsAt}`),
    // One allocation per resource per departure: a retried hold must not commit
    // the minibus twice.
    uniqueIndex('resource_allocations_unique').on(table.resourceId, table.slotId),
    index('resource_allocations_slot_idx').on(table.slotId),
  ],
);

export const resourcesRelations = relations(resources, ({ one, many }) => ({
  operator: one(operators, { fields: [resources.operatorId], references: [operators.id] }),
  allocations: many(resourceAllocations),
}));

export const resourceAllocationsRelations = relations(resourceAllocations, ({ one }) => ({
  resource: one(resources, {
    fields: [resourceAllocations.resourceId],
    references: [resources.id],
  }),
  slot: one(availabilitySlots, {
    fields: [resourceAllocations.slotId],
    references: [availabilitySlots.id],
  }),
}));
