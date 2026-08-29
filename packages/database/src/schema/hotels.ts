import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { hotelBillingModel, hotelStatus, hotelType, hotelUserRole } from './enums';
import { geographyPoint, primaryId, timestampsWithSoftDelete } from './columns';

export const hotels = pgTable(
  'hotels',
  {
    id: primaryId(),
    name: text('name').notNull(),
    type: hotelType('type').notNull().default('RIAD'),
    city: text('city').notNull(),
    geog: geographyPoint('geog'),
    address: text('address'),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    roomsCount: integer('rooms_count'),

    /**
     * Mutually exclusive per contract, chosen once — never per booking.
     *
     * Without this, an establishment could arbitrage: a high-volume one would
     * prefer the 22 % concierge rate with a 10-point rebate, a low-volume one
     * the flat subscription. Fixing the model at contract level removes the
     * incentive to game it.
     */
    billingModel: hotelBillingModel('billing_model').notNull().default('COMMISSION_REBATE'),
    /**
     * Rebate to the establishment, in basis points **of the gross** — not of
     * the commission.
     *
     * The default of 800 is eight points out of the twenty-two the concierge
     * channel charges, leaving the platform fourteen. Read as a share of the
     * commission it would be 1.76 % of the sale, which is not an incentive
     * anyone would staff a desk for; the distinction is worth stating because
     * the two readings differ by more than a factor of ten.
     */
    rebateRateBps: integer('rebate_rate_bps').notNull().default(800),

    status: hotelStatus('status').notNull().default('PENDING'),
    /** Dedicated page: /c/<slug>. */
    accessSlug: text('access_slug').notNull().unique(),

    /**
     * The white-label widget (EF-239).
     *
     * Origins are exact and have no wildcard: the widget runs on a domain the
     * platform does not control, calling an API that creates bookings, and the
     * origin the browser reports is the only credential in the exchange. An
     * establishment that cannot name its own domains has not decided where its
     * widget runs.
     */
    widgetEnabled: boolean('widget_enabled').notNull().default(false),
    widgetOrigins: text('widget_origins').array().notNull().default([]),
    widgetTheme: jsonb('widget_theme').notNull().default({}),

    bankIban: text('bank_iban'),
    bankHolderName: text('bank_holder_name'),

    ...timestampsWithSoftDelete(),
  },
  (table) => [
    check(
      'hotels_rebate_rate_range',
      sql`${table.rebateRateBps} >= 0 AND ${table.rebateRateBps} <= 10000`,
    ),
    index('hotels_city_status_idx').on(table.city, table.status),
    // Distance search: "available tomorrow, sorted by distance" is the core
    // concierge interaction.
    index('hotels_geog_idx').using('gist', table.geog),
  ],
);

/**
 * Reception staff. Access is by individual PIN — a receptionist will not
 * manage a password, and shared credentials would destroy accountability.
 *
 * The rebate is owed to the establishment, never to the individual who entered
 * the booking (RG-231). This table identifies *who acted*, for traceability;
 * it is not a payee.
 */
export const hotelUsers = pgTable(
  'hotel_users',
  {
    id: primaryId(),
    hotelId: uuid('hotel_id')
      .notNull()
      .references(() => hotels.id),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    role: hotelUserRole('role').notNull().default('RECEPTION'),
    /** Argon2id. The PIN itself is never stored. */
    pinCodeHash: text('pin_code_hash').notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    status: hotelStatus('status').notNull().default('ACTIVE'),
    ...timestampsWithSoftDelete(),
  },
  (table) => [index('hotel_users_hotel_idx').on(table.hotelId)],
);

export const hotelsRelations = relations(hotels, ({ many }) => ({
  users: many(hotelUsers),
}));

export const hotelUsersRelations = relations(hotelUsers, ({ one }) => ({
  hotel: one(hotels, { fields: [hotelUsers.hotelId], references: [hotels.id] }),
}));
