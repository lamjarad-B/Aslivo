import { relations, sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { bookings } from './orders';
import { customers } from './orders';
import { experiences } from './catalog';
import { operators } from './operators';
import { reviewStatus } from './enums';
import { primaryId, timestamps } from './columns';

/**
 * Reviews.
 *
 * Not append-only — a status changes under moderation and an operator has a
 * right of reply — but **never deletable**. RG-251 is enforced by revoking
 * DELETE from the application role and by a trigger, in migration 0005: a
 * catalogue where operators can make inconvenient reviews disappear is worth
 * nothing to the travellers it exists for.
 */
export const reviews = pgTable(
  'reviews',
  {
    id: primaryId(),

    /**
     * One review per booking, enforced by the database.
     *
     * "Have they already reviewed this?" is a race between two submissions from
     * the same tab, and a check in application code loses it.
     */
    bookingId: uuid('booking_id')
      .notNull()
      .unique()
      .references(() => bookings.id),

    // Denormalised from the booking so the catalogue can aggregate without
    // joining three tables on every page.
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id),
    operatorId: uuid('operator_id')
      .notNull()
      .references(() => operators.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),

    rating: integer('rating').notNull(),

    // Separate columns rather than one jsonb: a CHECK holds the range, an index
    // can serve a filter, and a mistyped key cannot silently invent a fifth
    // criterion nobody reads.
    ratingValueForMoney: integer('rating_value_for_money'),
    ratingGuide: integer('rating_guide'),
    ratingOrganisation: integer('rating_organisation'),
    ratingAccuracy: integer('rating_accuracy'),

    title: text('title'),
    body: text('body'),

    status: reviewStatus('status').notNull().default('PUBLISHED'),

    moderationReason: text('moderation_reason'),
    moderatedBy: uuid('moderated_by'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),

    /** EF-252. One reply, beside the review; a conversation is a dispute. */
    operatorReply: text('operator_reply'),
    operatorRepliedAt: timestamp('operator_replied_at', { withTimezone: true }),

    /**
     * When the traveller wrote it — what the recency weighting reads.
     *
     * Deliberately distinct from `created_at`: a backfill that set both would
     * hand every imported review full weight and rewrite an operator's standing
     * overnight.
     */
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),

    ...timestamps(),
  },
  (table) => [
    check('reviews_rating_range', sql`${table.rating} BETWEEN 1 AND 5`),
    check(
      'reviews_detailed_range',
      sql`
      (${table.ratingValueForMoney} IS NULL OR ${table.ratingValueForMoney} BETWEEN 1 AND 5) AND
      (${table.ratingGuide}         IS NULL OR ${table.ratingGuide}         BETWEEN 1 AND 5) AND
      (${table.ratingOrganisation}  IS NULL OR ${table.ratingOrganisation}  BETWEEN 1 AND 5) AND
      (${table.ratingAccuracy}      IS NULL OR ${table.ratingAccuracy}      BETWEEN 1 AND 5)
    `,
    ),
    // A rejection nobody can explain later is not a decision anyone can review.
    check(
      'reviews_rejection_needs_reason',
      sql`${table.status} <> 'REJECTED' OR (${table.moderationReason} IS NOT NULL
          AND length(trim(${table.moderationReason})) > 0)`,
    ),
    check(
      'reviews_reply_needs_date',
      sql`(${table.operatorReply} IS NULL) = (${table.operatorRepliedAt} IS NULL)`,
    ),

    // Partial: rejected and pending rows are never aggregated, so indexing them
    // would only make the index larger and the catalogue slower.
    index('reviews_experience_published_idx')
      .on(table.experienceId, table.submittedAt.desc())
      .where(sql`status = 'PUBLISHED'`),
    index('reviews_operator_published_idx')
      .on(table.operatorId, table.submittedAt.desc())
      .where(sql`status = 'PUBLISHED'`),
    index('reviews_pending_idx')
      .on(table.createdAt)
      .where(sql`status = 'PENDING'`),
  ],
);

export const reviewPhotos = pgTable(
  'review_photos',
  {
    id: primaryId(),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => reviews.id),
    fileUrl: text('file_url').notNull(),
    /** Proves the file served is the file that was reviewed. */
    fileHashSha256: text('file_hash_sha256').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('review_photos_review_idx').on(table.reviewId, table.sortOrder)],
);

export const reviewsRelations = relations(reviews, ({ one, many }) => ({
  booking: one(bookings, { fields: [reviews.bookingId], references: [bookings.id] }),
  experience: one(experiences, { fields: [reviews.experienceId], references: [experiences.id] }),
  operator: one(operators, { fields: [reviews.operatorId], references: [operators.id] }),
  photos: many(reviewPhotos),
}));

export const reviewPhotosRelations = relations(reviewPhotos, ({ one }) => ({
  review: one(reviews, { fields: [reviewPhotos.reviewId], references: [reviews.id] }),
}));
