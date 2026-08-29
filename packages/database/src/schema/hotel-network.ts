import { relations, sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { experiences } from './catalog';
import { hotels } from './hotels';
import { language, prearrivalConsentBasis } from './enums';
import { primaryId } from './columns';

/**
 * What an establishment chooses to offer (EF-238).
 *
 * Without a selection the widget shows the whole catalogue for the city, which
 * is not what a riad wants on its own booking page.
 */
export const hotelSelections = pgTable(
  'hotel_selections',
  {
    hotelId: uuid('hotel_id')
      .notNull()
      .references(() => hotels.id, { onDelete: 'cascade' }),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),

    /** Lower sorts first; ties fall back to distance, as the desk search does. */
    sortOrder: integer('sort_order').notNull().default(0),
    /** Shown to the guest as the establishment's own words. */
    note: text('note'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.hotelId, table.experienceId] }),
    index('hotel_selections_hotel_idx').on(table.hotelId, table.sortOrder),
  ],
);

/**
 * One upload of an arrival list (EF-240).
 *
 * The consent basis is recorded per upload rather than assumed, because these
 * are people who have no relationship with the platform and have not been asked
 * anything. The legal groundwork behind the basis is open question B9 and is not
 * settled by this table — what the table does is make it impossible to run the
 * feature without recording the answer.
 */
export const prearrivalBatches = pgTable(
  'prearrival_batches',
  {
    id: primaryId(),
    hotelId: uuid('hotel_id')
      .notNull()
      .references(() => hotels.id),

    uploadedBy: uuid('uploaded_by'),
    consentBasis: prearrivalConsentBasis('consent_basis').notNull(),
    /** Points at the agreement or assessment relied on. */
    consentReference: text('consent_reference').notNull(),

    rowCount: integer('row_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('prearrival_batches_reference_present', sql`length(trim(${table.consentReference})) > 0`),
    index('prearrival_batches_hotel_idx').on(table.hotelId, table.createdAt.desc()),
  ],
);

export const prearrivalGuests = pgTable(
  'prearrival_guests',
  {
    id: primaryId(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => prearrivalBatches.id),
    hotelId: uuid('hotel_id')
      .notNull()
      .references(() => hotels.id),

    fullName: text('full_name').notNull(),
    phone: text('phone'),
    email: text('email'),
    language: language('language').notNull().default('fr'),

    arrivalDate: date('arrival_date').notNull(),
    departureDate: date('departure_date'),

    contactedAt: timestamp('contacted_at', { withTimezone: true }),
    /** Honoured for ever, across batches and across hotels. */
    optedOutAt: timestamp('opted_out_at', { withTimezone: true }),

    /**
     * When this row must be gone.
     *
     * Required, and enforced by a job rather than left to a policy document. A
     * list kept past the stay is a list nobody has a reason to hold, and "we
     * meant to delete it" is not an answer to a regulator.
     */
    purgeAfter: date('purge_after').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'prearrival_guests_has_contact',
      sql`${table.phone} IS NOT NULL OR ${table.email} IS NOT NULL`,
    ),
    check(
      'prearrival_guests_stay_ordered',
      sql`${table.departureDate} IS NULL OR ${table.departureDate} >= ${table.arrivalDate}`,
    ),
    check(
      'prearrival_guests_purge_bounded',
      sql`${table.purgeAfter} > ${table.arrivalDate}
          AND ${table.purgeAfter} <= ${table.arrivalDate} + 90`,
    ),
    index('prearrival_guests_purge_idx').on(table.purgeAfter),
    index('prearrival_guests_hotel_idx').on(table.hotelId, table.arrivalDate),
  ],
);

/**
 * A refusal that outlives the row it came from.
 *
 * Guest rows are purged, so an opt-out recorded only there disappears with the
 * stay and the same person is contacted again after their next booking. The
 * contact is hashed: the platform needs to recognise a refusal, not to keep a
 * list of people who refused.
 */
export const prearrivalOptouts = pgTable('prearrival_optouts', {
  contactHash: text('contact_hash').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const hotelSelectionsRelations = relations(hotelSelections, ({ one }) => ({
  hotel: one(hotels, { fields: [hotelSelections.hotelId], references: [hotels.id] }),
  experience: one(experiences, {
    fields: [hotelSelections.experienceId],
    references: [experiences.id],
  }),
}));

export const prearrivalBatchesRelations = relations(prearrivalBatches, ({ one, many }) => ({
  hotel: one(hotels, { fields: [prearrivalBatches.hotelId], references: [hotels.id] }),
  guests: many(prearrivalGuests),
}));

export const prearrivalGuestsRelations = relations(prearrivalGuests, ({ one }) => ({
  batch: one(prearrivalBatches, {
    fields: [prearrivalGuests.batchId],
    references: [prearrivalBatches.id],
  }),
}));
