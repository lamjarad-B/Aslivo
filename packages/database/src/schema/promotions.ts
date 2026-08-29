import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { experiences } from './catalog';
import { orders } from './orders';
import { promotionFunding } from './enums';
import { primaryId, timestamps } from './columns';

/**
 * A premium on specific dates (EF-110).
 *
 * Deliberately not a pricing rule. A season is a period with its own price
 * list; a surcharge is "this weekend costs fifteen percent more" without
 * restating every fare. Expressing New Year's Eve as a full rule would mean
 * duplicating the adult, child, infant and group prices to change one number,
 * and then keeping the copies in step for ever.
 */
export const dateSurcharges = pgTable(
  'date_surcharges',
  {
    id: primaryId(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),

    label: text('label').notNull(),

    /** Inclusive on both ends. */
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to').notNull(),

    rateBps: integer('rate_bps'),
    amountCents: integer('amount_cents'),

    ...timestamps(),
  },
  (table) => [
    check('date_surcharges_window_ordered', sql`${table.validFrom} <= ${table.validTo}`),
    // Exactly one. Both together has no defined value; neither is a row that
    // does nothing but will still be read by whatever query trusts it.
    check(
      'date_surcharges_one_measure',
      sql`(${table.rateBps} IS NULL) <> (${table.amountCents} IS NULL)`,
    ),
    check(
      'date_surcharges_rate_range',
      sql`${table.rateBps} IS NULL OR (${table.rateBps} > 0 AND ${table.rateBps} <= 10000)`,
    ),
    check(
      'date_surcharges_amount_positive',
      sql`${table.amountCents} IS NULL OR ${table.amountCents} > 0`,
    ),
    index('date_surcharges_experience_idx').on(table.experienceId, table.validFrom),
  ],
);

/**
 * Promotional codes (EF-168, EF-303).
 *
 * A discount is a platform cost unless the operator chose the campaign. That
 * default is the rule rather than a convenience: an operator who discovers a
 * marketing decision reduced their payout stops trusting the platform.
 */
export const promotions = pgTable(
  'promotions',
  {
    id: primaryId(),

    /** Stored upper-cased; lookups normalise before comparing. */
    code: text('code').notNull().unique(),
    label: text('label').notNull(),

    rateBps: integer('rate_bps'),
    amountCents: integer('amount_cents'),

    validFrom: timestamp('valid_from', { withTimezone: true }),
    validTo: timestamp('valid_to', { withTimezone: true }),

    /** Null means unlimited. */
    maxRedemptions: integer('max_redemptions'),
    redemptions: integer('redemptions').notNull().default(0),

    minOrderCents: integer('min_order_cents'),

    /** Restricted to one experience, or platform-wide when null. */
    experienceId: uuid('experience_id').references(() => experiences.id),

    funding: promotionFunding('funding').notNull().default('PLATFORM'),
    /** Under SHARED, the operator's share in basis points of the discount. */
    operatorFundedBps: integer('operator_funded_bps').notNull().default(0),

    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by'),

    ...timestamps(),
  },
  (table) => [
    check('promotions_code_upper', sql`${table.code} = upper(${table.code})`),
    check(
      'promotions_one_measure',
      sql`(${table.rateBps} IS NULL) <> (${table.amountCents} IS NULL)`,
    ),
    check(
      'promotions_rate_range',
      sql`${table.rateBps} IS NULL OR (${table.rateBps} > 0 AND ${table.rateBps} <= 10000)`,
    ),
    check(
      'promotions_amount_positive',
      sql`${table.amountCents} IS NULL OR ${table.amountCents} > 0`,
    ),
    check('promotions_redemptions_non_negative', sql`${table.redemptions} >= 0`),
    check(
      'promotions_window_ordered',
      sql`${table.validFrom} IS NULL OR ${table.validTo} IS NULL
          OR ${table.validFrom} <= ${table.validTo}`,
    ),
    check(
      'promotions_operator_share_range',
      sql`${table.operatorFundedBps} >= 0 AND ${table.operatorFundedBps} <= 10000`,
    ),
    // An operator share on a platform-funded campaign is a contradiction that
    // would otherwise sit in the table waiting for a query to trust it.
    check(
      'promotions_share_matches_funding',
      sql`(${table.funding} = 'SHARED' AND ${table.operatorFundedBps} > 0)
          OR (${table.funding} <> 'SHARED' AND ${table.operatorFundedBps} = 0)`,
    ),
    index('promotions_active_idx')
      .on(table.code)
      .where(sql`active`),
  ],
);

/**
 * One row per use.
 *
 * So `promotions.redemptions` can be checked against reality rather than
 * trusted: a counter that drifts silently lets a capped campaign run past its
 * budget, and the budget is the whole reason for capping it.
 */
export const promotionRedemptions = pgTable(
  'promotion_redemptions',
  {
    id: primaryId(),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),

    discountCents: integer('discount_cents').notNull(),
    platformCents: integer('platform_cents').notNull(),
    operatorCents: integer('operator_cents').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'promotion_redemptions_amounts_positive',
      sql`${table.discountCents} > 0 AND ${table.platformCents} >= 0
          AND ${table.operatorCents} >= 0`,
    ),
    // A discount whose parts do not sum to the whole is money unaccounted for
    // on one side or the other.
    check(
      'promotion_redemptions_split_balances',
      sql`${table.platformCents} + ${table.operatorCents} = ${table.discountCents}`,
    ),
    // Stacking codes is a decision nobody has taken, and allowing it by
    // omission is how a campaign budget disappears in a weekend.
    uniqueIndex('promotion_redemptions_one_per_order').on(table.orderId),
    index('promotion_redemptions_promotion_idx').on(table.promotionId, table.createdAt),
  ],
);

export const dateSurchargesRelations = relations(dateSurcharges, ({ one }) => ({
  experience: one(experiences, {
    fields: [dateSurcharges.experienceId],
    references: [experiences.id],
  }),
}));

export const promotionsRelations = relations(promotions, ({ many }) => ({
  redemptions: many(promotionRedemptions),
}));

export const promotionRedemptionsRelations = relations(promotionRedemptions, ({ one }) => ({
  promotion: one(promotions, {
    fields: [promotionRedemptions.promotionId],
    references: [promotions.id],
  }),
  order: one(orders, { fields: [promotionRedemptions.orderId], references: [orders.id] }),
}));
