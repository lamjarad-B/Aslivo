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
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  difficulty,
  experienceStatus,
  language,
  mediaReviewStatus,
  mediaType,
  pricingAudience,
  pricingMode,
} from './enums';
import {
  geographyPoint,
  moneyCents,
  primaryId,
  timestamps,
  timestampsWithSoftDelete,
} from './columns';
import { operators } from './operators';

// -----------------------------------------------------------------------------
// Taxonomy
// -----------------------------------------------------------------------------

export const categories = pgTable(
  'categories',
  {
    id: primaryId(),
    parentId: uuid('parent_id'),
    slug: text('slug').notNull().unique(),
    /** 1 = universe, 2 = category, 3 = sub-category. */
    level: smallint('level').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps(),
  },
  (table) => [
    check('categories_level_range', sql`${table.level} BETWEEN 1 AND 3`),
    index('categories_parent_idx').on(table.parentId),
  ],
);

export const categoryI18n = pgTable(
  'category_i18n',
  {
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    lang: language('lang').notNull(),
    name: text('name').notNull(),
    description: text('description'),
  },
  (table) => [primaryKey({ columns: [table.categoryId, table.lang] })],
);

// -----------------------------------------------------------------------------
// Experiences
// -----------------------------------------------------------------------------

export const experiences = pgTable(
  'experiences',
  {
    id: primaryId(),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    /** Stable for the lifetime of the experience; renaming requires a 301. */
    slug: text('slug').notNull().unique(),
    status: experienceStatus('status').notNull().default('DRAFT'),
    categoryId: uuid('category_id').references(() => categories.id),
    city: text('city').notNull(),

    durationMinutes: integer('duration_minutes').notNull(),
    minPax: integer('min_pax').notNull(),
    maxPax: integer('max_pax').notNull(),
    minAge: integer('min_age'),
    difficulty: difficulty('difficulty'),
    wheelchairAccess: boolean('wheelchair_access').notNull().default(false),
    /**
     * The operator sells this departure privately (EF-110).
     *
     * Separate from having a PRIVATE pricing rule: both are needed to sell one,
     * and this is what an operator switches off for a season without deleting
     * the price they worked out.
     */
    privatisable: boolean('privatisable').notNull().default(false),
    hotelPickup: boolean('hotel_pickup').notNull().default(false),
    languages: text('languages').array(),

    /** Drives RG-101: a guided experience cannot publish without a licence. */
    requiresGuideLicense: boolean('requires_guide_license').notNull().default(false),

    meetingPointGeog: geographyPoint('meeting_point_geog'),

    cancellationHours: integer('cancellation_hours').notNull().default(24),
    /** 0 means the departure is guaranteed regardless of headcount. */
    minPaxToConfirm: integer('min_pax_to_confirm').notNull().default(0),

    reviewNote: text('review_note'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    ...timestampsWithSoftDelete(),
  },
  (table) => [
    check('experiences_pax_range', sql`${table.minPax} <= ${table.maxPax}`),
    check('experiences_pax_positive', sql`${table.minPax} > 0`),
    check('experiences_duration_positive', sql`${table.durationMinutes} > 0`),
    index('experiences_status_city_category_idx').on(table.status, table.city, table.categoryId),
    index('experiences_operator_idx').on(table.operatorId),
    // GIST index for distance search — the concierge module sorts by proximity.
    index('experiences_meeting_point_idx').using('gist', table.meetingPointGeog),
  ],
);

export const experienceI18n = pgTable(
  'experience_i18n',
  {
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    lang: language('lang').notNull(),
    title: text('title').notNull(),
    /** Doubles as the meta description; kept short for that reason. */
    summary: text('summary').notNull(),
    description: text('description').notNull(),
    highlights: text('highlights').array(),
    included: text('included').array(),
    notIncluded: text('not_included').array(),
    toBring: text('to_bring').array(),
    meetingInstructions: text('meeting_instructions'),
    ...timestamps(),
  },
  (table) => [primaryKey({ columns: [table.experienceId, table.lang] })],
);

/**
 * Media. Visuals are supplied by the operator; Aslivo sets the standard,
 * curates and **exercises a right of refusal** — the enforceable photographic
 * charter. The differentiator is not producing the images, it is refusing the
 * non-conforming ones and actually doing so.
 */
export const experienceMedia = pgTable(
  'experience_media',
  {
    id: primaryId(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    type: mediaType('type').notNull().default('PHOTO'),
    position: integer('position').notNull().default(0),
    altFr: text('alt_fr'),
    altEn: text('alt_en'),
    /**
     * Spanish alternative text (EF-323).
     *
     * A screen reader announces alt text in the page's declared language, so a
     * French string under `lang="es"` is read with Spanish phonetics and is
     * unintelligible — a WCAG 1.1.1 failure rather than a cosmetic gap.
     */
    altEs: text('alt_es'),
    width: integer('width'),
    height: integer('height'),
    /** Charter checks need the orientation; both are required per experience. */
    isPortrait: boolean('is_portrait'),
    /**
     * The storage key, kept rather than derived from `url`.
     *
     * Deriving it means parsing the public URL back through whatever origin was
     * configured at upload time. Move to a CDN — the expected end state — and
     * every derivation quietly points at objects that are not there.
     */
    storageKey: text('storage_key'),
    /**
     * Generated renditions: `{ format, width, url, bytes }[]`.
     *
     * Empty means *not generated yet*, not "none wanted" — the catalogue falls
     * back to the original. Keeping the two states apart is what lets a
     * photograph go live at once and get lighter a minute later, instead of
     * being invisible until the encoder catches up.
     */
    variants: jsonb('variants')
      .$type<{ format: string; width: number; url: string; bytes: number }[]>()
      .notNull()
      .default([]),
    variantsGeneratedAt: timestamp('variants_generated_at', { withTimezone: true }),
    /** Attribution text, required for a photograph the operator did not shoot themselves. */
    credit: text('credit'),
    reviewStatus: mediaReviewStatus('review_status').notNull().default('PENDING'),
    rejectionReason: text('rejection_reason'),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [index('experience_media_experience_idx').on(table.experienceId, table.position)],
);

// -----------------------------------------------------------------------------
// Pricing
// -----------------------------------------------------------------------------

/**
 * Pricing stays deliberately simple in V1, but its shape must absorb resident
 * pricing, seasonality and per-date surcharges (Phase 17) without a destructive
 * migration.
 *
 * `audience` makes resident pricing a matter of rows, not schema. `validity` as
 * a daterange with an exclusion constraint makes overlapping seasonal rules
 * *impossible* rather than merely discouraged — without it, resolution becomes
 * ambiguous and the wrong price gets charged.
 *
 * The exclusion constraint is added in the migration: Drizzle cannot express
 * `EXCLUDE USING gist` declaratively.
 */
export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: primaryId(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    pricingMode: pricingMode('pricing_mode').notNull().default('PER_PERSON'),
    audience: pricingAudience('audience').notNull().default('STANDARD'),
    /** Higher wins when two applicable rules tie. */
    priority: integer('priority').notNull().default(0),

    priceAdultCents: moneyCents('price_adult_cents').notNull(),
    priceChildCents: moneyCents('price_child_cents'),
    priceInfantCents: moneyCents('price_infant_cents'),
    priceGroupCents: moneyCents('price_group_cents'),

    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    ...timestamps(),
  },
  (table) => [
    check('pricing_rules_adult_non_negative', sql`${table.priceAdultCents} >= 0`),
    check(
      'pricing_rules_validity_ordered',
      sql`${table.validFrom} IS NULL OR ${table.validTo} IS NULL OR ${table.validFrom} <= ${table.validTo}`,
    ),
    index('pricing_rules_experience_idx').on(table.experienceId, table.audience),
  ],
);

export const priceTiers = pgTable(
  'price_tiers',
  {
    id: primaryId(),
    pricingRuleId: uuid('pricing_rule_id')
      .notNull()
      .references(() => pricingRules.id, { onDelete: 'cascade' }),
    minPax: integer('min_pax').notNull(),
    maxPax: integer('max_pax').notNull(),
    priceCents: moneyCents('price_cents').notNull(),
    ...timestamps(),
  },
  (table) => [
    check('price_tiers_pax_range', sql`${table.minPax} <= ${table.maxPax}`),
    check('price_tiers_price_non_negative', sql`${table.priceCents} >= 0`),
    unique('price_tiers_rule_min_pax_unique').on(table.pricingRuleId, table.minPax),
  ],
);

// -----------------------------------------------------------------------------
// Slug history — a slug never changes without a permanent redirect (RG-141)
// -----------------------------------------------------------------------------

export const slugRedirects = pgTable(
  'slug_redirects',
  {
    id: primaryId(),
    entityType: text('entity_type').notNull(),
    oldPath: text('old_path').notNull().unique(),
    newPath: text('new_path').notNull(),
    ...timestamps(),
  },
  (table) => [index('slug_redirects_lookup_idx').on(table.oldPath)],
);

/**
 * Retired slugs, so a renamed experience keeps answering its old URL (RG-141).
 *
 * Written by a database trigger, not by application code. A slug can be
 * changed from the operator space and from the back office, and a rule that
 * lives in one service is a rule that holds until somebody adds a second.
 */
export const experienceSlugHistory = pgTable(
  'experience_slug_history',
  {
    /** The retired slug is the key: one URL, one destination, newest claim wins. */
    slug: text('slug').primaryKey(),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    replacedAt: timestamp('replaced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('experience_slug_history_experience_idx').on(table.experienceId)],
);

// -----------------------------------------------------------------------------
// Relations
// -----------------------------------------------------------------------------

export const experiencesRelations = relations(experiences, ({ one, many }) => ({
  operator: one(operators, { fields: [experiences.operatorId], references: [operators.id] }),
  category: one(categories, { fields: [experiences.categoryId], references: [categories.id] }),
  translations: many(experienceI18n),
  media: many(experienceMedia),
  pricingRules: many(pricingRules),
}));

export const categoriesRelations = relations(categories, ({ many, one }) => ({
  translations: many(categoryI18n),
  parent: one(categories, { fields: [categories.parentId], references: [categories.id] }),
}));

export const pricingRulesRelations = relations(pricingRules, ({ one, many }) => ({
  experience: one(experiences, {
    fields: [pricingRules.experienceId],
    references: [experiences.id],
  }),
  tiers: many(priceTiers),
}));
