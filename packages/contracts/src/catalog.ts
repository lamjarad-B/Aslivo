import { z } from 'zod';
import { slugSchema, travellerLanguageSchema } from './primitives';

/**
 * The public catalogue.
 *
 * Everything here is unauthenticated and cacheable, and both facts shape it.
 * Unauthenticated means no filter may leak anything an anonymous caller should
 * not see — a draft listing, an operator whose insurance lapsed, a departure in
 * the past. Cacheable means the query has to be expressible as a URL a CDN and
 * a search engine can both reason about, which is why filters are flat query
 * parameters rather than a posted body.
 */

/**
 * Search filters.
 *
 * Every one of them narrows an index that already exists
 * (`experiences_status_city_category_idx`), which is deliberate: a filter with
 * no index behind it is a full scan of the catalogue on a page that is meant to
 * be the fastest in the product.
 */
export const catalogSearchSchema = z.object({
  city: z.string().trim().min(1).max(80).optional(),
  categorySlug: slugSchema.optional(),
  /**
   * Free text over titles and summaries.
   *
   * Deliberately not a fuzzy match. A traveller searching "cooking" expects
   * cooking classes, and trigram similarity on a catalogue this size returns
   * camel treks with a plausible score.
   */
  query: z.string().trim().max(120).optional(),

  /**
   * Departure date, in Moroccan local time.
   *
   * A date rather than a range: a traveller knows the day they are free. The
   * range form belongs to the departures endpoint, which answers "when is this
   * one available" for a single experience.
   */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
    .optional(),

  pax: z.coerce.number().int().min(1).max(50).default(2),

  /**
   * Price bounds in centimes, applied to the card's "from" price.
   *
   * The from price, not the party total, and the difference is not laziness.
   * Resolving an exact party total means running the pricing rules — tiers,
   * group prices, the child rate — and that logic lives in one tested place in
   * the domain. Restating it in SQL so a filter could use it is how a search
   * result starts saying 620 while checkout says 680. The exact total is
   * resolved on the departures and quote routes, which is where a traveller
   * commits to a number.
   */
  minPriceCents: z.coerce.number().int().nonnegative().optional(),
  maxPriceCents: z.coerce.number().int().nonnegative().optional(),

  maxDurationMinutes: z.coerce.number().int().min(15).max(10_080).optional(),
  /** Filters on the weighted score from Phase 15, not the raw average. */
  minRating: z.coerce.number().min(1).max(5).optional(),
  wheelchairAccess: z.coerce.boolean().optional(),

  /**
   * How the results are ordered (EF-142).
   *
   * A closed enumeration, mapped to a fixed SQL fragment on the other side.
   * The value never reaches the query as text: an order-by assembled from a
   * string a caller supplied is the one place in a read-only endpoint where
   * injection is still reachable, and a whitelist is the only defence that does
   * not depend on remembering to escape.
   *
   * RECOMMENDED stays the default and stays first. Sorting by price by
   * default would rank the catalogue by who charges least, which is the
   * opposite of what a marketplace selling vetted operators wants to reward.
   */
  sort: z
    .enum(['RECOMMENDED', 'PRICE_ASC', 'PRICE_DESC', 'RATING', 'DEPARTURE', 'DURATION'])
    .default('RECOMMENDED'),

  lang: travellerLanguageSchema.default('fr'),

  /**
   * Offset paging, not a cursor — and this is the one place it is right.
   *
   * A catalogue page is ranked, shared, and indexed: page 2 has to be a stable
   * URL that returns the same thing tomorrow. A cursor cannot express "page 2"
   * to a crawler, and the drift that makes cursors necessary on a booking list
   * does not exist here, where the ordering key is not time of insertion.
   */
  page: z.coerce.number().int().min(1).max(100).default(1),
  perPage: z.coerce.number().int().min(1).max(48).default(24),
});

export type CatalogSearch = z.infer<typeof catalogSearchSchema>;

export const catalogDetailQuerySchema = z.object({
  lang: travellerLanguageSchema.default('fr'),
  pax: z.coerce.number().int().min(1).max(50).default(2),
});

export type CatalogDetailQuery = z.infer<typeof catalogDetailQuerySchema>;

/**
 * The categories worth offering, optionally narrowed to one city.
 *
 * Its own schema rather than a third field on the detail query, which is shared
 * with the experience endpoint and has no business carrying a city. The city is
 * optional because the unscoped list is still the right answer on a page that
 * has not chosen one — and when it is given, a category with nothing bookable
 * in that city is a dead end a reader would have to discover by clicking.
 */
export const catalogCategoriesQuerySchema = z.object({
  lang: travellerLanguageSchema.default('fr'),
  city: z.string().trim().min(1).max(120).optional(),
});

export type CatalogCategoriesQuery = z.infer<typeof catalogCategoriesQuerySchema>;

/**
 * Departures for one experience over a window.
 *
 * Capped at 90 days. An unbounded window invites a caller to ask for a year of
 * a hundred experiences and makes the calendar view indistinguishable from a
 * scrape.
 */
export const catalogDeparturesSchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
    .optional(),
  days: z.coerce.number().int().min(1).max(90).default(30),
  pax: z.coerce.number().int().min(1).max(50).default(2),
});

export type CatalogDepartures = z.infer<typeof catalogDeparturesSchema>;

/**
 * A map viewport (EF-146).
 *
 * A rectangle, resolved by PostGIS against the GIST index on meeting points.
 * The alternative — fetching a city and filtering in the browser — sends every
 * experience in Marrakech to a phone to draw the eleven pins on screen.
 *
 * The span is capped at ten degrees, roughly the country. A viewport wider than
 * that is not a map gesture, it is a request for the whole catalogue with
 * coordinates attached.
 */
export const mapViewportSchema = z
  .object({
    west: z.coerce.number().min(-180).max(180),
    south: z.coerce.number().min(-90).max(90),
    east: z.coerce.number().min(-180).max(180),
    north: z.coerce.number().min(-90).max(90),
    lang: travellerLanguageSchema.default('fr'),
  })
  .refine((box) => box.west < box.east && box.south < box.north, {
    message: 'The south-west corner must be below and left of the north-east corner',
  })
  .refine((box) => box.east - box.west <= 10 && box.north - box.south <= 10, {
    message: 'The viewport may span at most ten degrees',
  });

export type MapViewport = z.infer<typeof mapViewportSchema>;

/**
 * What is bookable around one point (EF-146).
 *
 * The traveller has already told the page where they are sleeping, so this
 * answers "what leaves from near here" rather than "what is on screen". The
 * difference from the viewport above is the ordering: a rectangle has no centre
 * worth sorting by, an address does, and the whole value of the feature is that
 * the nearest thing comes first.
 *
 * The radius is capped at thirty kilometres. Past that the answer stops being
 * "near your accommodation" and becomes the city page the reader is already on,
 * fetched again and sorted differently.
 */
export const catalogNearbySchema = z.object({
  lng: z.coerce.number().min(-180).max(180),
  lat: z.coerce.number().min(-90).max(90),
  radiusMeters: z.coerce.number().int().min(250).max(30_000).default(3_000),
  lang: travellerLanguageSchema.default('fr'),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});

export type CatalogNearby = z.infer<typeof catalogNearbySchema>;

/**
 * An address or a place name, to be resolved to a point.
 *
 * Three characters minimum: anything shorter matches half a country, and it
 * costs an upstream call to learn that. The city is a bias rather than a
 * filter — a reader on the Marrakech page who types "Riad Yasmine" means the
 * one in Marrakech, but a guesthouse just outside the municipal boundary is
 * still the right answer.
 */
export const placeSearchSchema = z.object({
  q: z.string().trim().min(3).max(120),
  city: z.string().trim().min(1).max(80).optional(),
  lang: travellerLanguageSchema.default('fr'),
});

export type PlaceSearch = z.infer<typeof placeSearchSchema>;

/** How many recommendations a fiche carries. */
export const relatedQuerySchema = z.object({
  lang: travellerLanguageSchema.default('fr'),
  limit: z.coerce.number().int().min(1).max(12).default(4),
});

export type RelatedQuery = z.infer<typeof relatedQuerySchema>;
