import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { editorialPageKind, language } from './enums';
import { primaryId, timestamps } from './columns';

/**
 * Destination and theme pages (EF-143, EF-298).
 *
 * The marketing plan publishes these in month 4 for a commercial opening in
 * month 6 — "a page put online in month 4 starts generating traffic in month
 * 7" — which is why they are a first-class thing with their own copy rather
 * than the catalogue's city filter wearing a heading. A filtered list ranks for
 * nothing; a page with two hundred words about Merzouga in February ranks.
 *
 * Deliberately not a generic CMS. Two kinds, both resolving to a filtered
 * catalogue query, because an editorial page whose list of experiences is
 * hand-curated goes stale the day an operator pauses a listing.
 */
export const editorialPages = pgTable(
  'editorial_pages',
  {
    id: primaryId(),
    kind: editorialPageKind('kind').notNull(),

    /** The URL segment: `/fr/destinations/<slug>/`. */
    slug: text('slug').notNull(),

    /**
     * What the page filters the catalogue by: a city for a DESTINATION, a
     * category slug for a THEME.
     *
     * Text rather than a foreign key on purpose — a destination page for a city
     * with no live listing yet is exactly the page the marketing calendar wants
     * published two months before there is anything to sell there.
     */
    filterValue: text('filter_value').notNull(),

    sortOrder: integer('sort_order').notNull().default(100),
    published: boolean('published').notNull().default(false),

    ...timestamps(),
  },
  (table) => [
    unique('editorial_pages_kind_slug_unique').on(table.kind, table.slug),
    // Partial: the traveller site only ever reads published pages, and
    // indexing drafts makes that read slower to serve rows it always discards.
    index('editorial_pages_published_idx')
      .on(table.kind, table.sortOrder)
      .where(sql`published`),
  ],
);

export const editorialPageI18n = pgTable(
  'editorial_page_i18n',
  {
    pageId: uuid('page_id')
      .notNull()
      .references(() => editorialPages.id, { onDelete: 'cascade' }),
    lang: language('lang').notNull(),

    title: text('title').notNull(),
    /** The meta description, and the sentence under the H1. */
    summary: text('summary').notNull(),
    /**
     * The editorial body — what actually ranks.
     *
     * Plain text, blank lines between paragraphs. No markup: markup written by
     * whoever has the back office open is markup rendered on a public page.
     */
    body: text('body').notNull(),

    ...timestamps(),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.lang] })],
);

export const editorialPagesRelations = relations(editorialPages, ({ many }) => ({
  translations: many(editorialPageI18n),
}));

export const editorialPageI18nRelations = relations(editorialPageI18n, ({ one }) => ({
  page: one(editorialPages, {
    fields: [editorialPageI18n.pageId],
    references: [editorialPages.id],
  }),
}));
