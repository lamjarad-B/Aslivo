import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { CatalogDepartures, CatalogSearch, TravellerLanguage } from '@aslivo/contracts';
import { FX_RATE_MAX_AGE_DAYS, quote, type PriceBreakdown, type PricingRule } from '@aslivo/domain';
import { buildImageSources } from '@aslivo/integrations';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * The public catalogue.
 *
 * Two rules govern everything below, and both are about what an anonymous
 * caller may see.
 *
 * A listing is visible only while its operator is publishable. `status =
 * 'ACTIVE'` already carries that — the compliance sweep delists an experience
 * whose operator's insurance lapsed — so the catalogue trusts one column rather
 * than re-deriving the rule. Re-deriving it would mean two definitions of
 * "publishable" that drift, and the one on the public site would be the one
 * nobody checks.
 *
 * A departure is visible only while it can still be booked. Not merely open:
 * open, in the future, and with room for the party asked about. Showing a full
 * departure and refusing it at checkout is the failure that costs the booking.
 */

export type PriceBasis = 'PER_PERSON' | 'PER_GROUP';

export interface CatalogCard {
  slug: string;
  title: string;
  summary: string;
  city: string;
  durationMinutes: number;
  difficulty: string | null;
  wheelchairAccess: boolean;
  hotelPickup: boolean;
  imageUrl: string | null;
  imageAlt: string | null;
  /**
   * Ready-made `srcset` strings, most-preferred format first.
   *
   * Empty until the worker has encoded the renditions, and the page then serves
   * `imageUrl` alone. That fallback is the point: a photograph is live the
   * moment it is approved and gets lighter a minute later, rather than leaving
   * a hole in the grid while an encoder catches up.
   */
  imageSources: { format: string; srcset: string }[];
  /** Per person, or the group price when the experience is sold whole. */
  fromPriceCents: number;
  priceBasis: PriceBasis;
  currency: 'MAD';
  ratingAverage: number | null;
  ratingCount: number;
  /** Soonest bookable departure for the requested party, if any. */
  nextDepartureAt: Date | null;
  availability?: { seatsRemaining: number; capacity: number };
}

/**
 * A card, plus where it meets and how far that is.
 *
 * Distance is on the card rather than resolved by the browser because the
 * ordering depends on it: a list sorted client-side can only sort the page it
 * was given, so the nearest departure would be missing from it whenever the
 * radius holds more than the limit.
 */
export interface NearbyCard extends CatalogCard {
  latitude: number;
  longitude: number;
  /** Metres over the spheroid, from the point the traveller named. */
  distanceMeters: number;
}

export interface CatalogPage {
  items: CatalogCard[];
  page: number;
  perPage: number;
  total: number;
}

export interface Departure {
  slotId: string;
  startsAt: Date;
  seatsRemaining: number;
  /**
   * The slot's total seats, for the charter's gauge (@aslivo/brand).
   *
   * Without it, "last seats" can only be read off an absolute count — 5 seats
   * left reads as comfortable on a 40-seat departure and as urgent on a 6-seat
   * one, and the fixed threshold gets both wrong in opposite directions. This
   * is what lets the traveller site apply the charter's actual rule (a quarter
   * of capacity) instead of the fallback it documents for when capacity is
   * unknown.
   */
  capacity: number;
  /** Resolved by the domain, for the exact party asked about. */
  totalCents: number;
  breakdown: PriceBreakdown;
  currency: 'MAD';
}

export interface CatalogDetail extends Omit<CatalogCard, 'nextDepartureAt' | 'availability'> {
  experienceId: string;
  description: string;
  highlights: string[];
  included: string[];
  notIncluded: string[];
  toBring: string[];
  meetingInstructions: string | null;
  /** Meeting point, WGS 84 (EF-107). Null until the operator has placed one. */
  latitude: number | null;
  longitude: number | null;
  /**
   * What one party pays to take the whole departure (EF-110), or null.
   *
   * Null both when the operator does not offer privatisation and when they
   * have switched it on without setting a rate — from the traveller's side
   * those are the same thing, and offering a price that does not exist would
   * be an option that fails at checkout.
   */
  privatePriceCents: number | null;
  minPax: number;
  maxPax: number;
  minAge: number | null;
  languages: string[];
  cancellationHours: number;
  operatorName: string;
  images: {
    url: string;
    alt: string | null;
    sources: { format: string; srcset: string }[];
    /** Attribution to show beside the photograph. Null when the operator owns it. */
    credit: string | null;
  }[];
}

/**
 * The alt-text column for a locale, falling back to French.
 *
 * A screen reader announces alt text in the page's declared language, so a
 * French string under `lang="es"` is spoken with Spanish phonetics and is
 * unintelligible. Falling back is still right — an image with no alt is worse
 * than one described in the wrong language — but it is a content gap to fill,
 * not a design.
 */
function altColumn(lang: TravellerLanguage): SQL {
  if (lang === 'en') return sql`coalesce(em.alt_en, em.alt_fr)`;
  if (lang === 'es') return sql`coalesce(em.alt_es, em.alt_fr)`;
  return sql`em.alt_fr`;
}

/**
 * Resolves an experience's headline price as of a given date.
 *
 * This was copy-pasted three ways before it was a function, and the copies had
 * already drifted: `search()` prices as of the next departure, `detail()` and
 * `related()` price as of today. A helper cannot paper over that difference —
 * it takes the date as a parameter instead, so the choice is visible at each
 * call site and a future fix to the pricing logic only has one query body to
 * get right.
 */
function pricingLateral(asOf: SQL): SQL {
  return sql`
          JOIN LATERAL (
            SELECT
              CASE pr.pricing_mode
                WHEN 'PER_GROUP' THEN coalesce(pr.price_group_cents, pr.price_adult_cents)
                WHEN 'TIERED' THEN coalesce(
                  (SELECT min(pt.price_cents) FROM price_tiers pt WHERE pt.pricing_rule_id = pr.id),
                  pr.price_adult_cents)
                ELSE pr.price_adult_cents
              END AS from_cents,
              CASE WHEN pr.pricing_mode = 'PER_GROUP' THEN 'PER_GROUP' ELSE 'PER_PERSON' END
                AS price_basis
            FROM pricing_rules pr
            WHERE pr.experience_id = e.id
              AND pr.audience = 'STANDARD'
              AND (pr.valid_from IS NULL OR pr.valid_from <= ${asOf})
              AND (pr.valid_to   IS NULL OR pr.valid_to   >= ${asOf})
            ORDER BY pr.priority DESC
            LIMIT 1
          ) price ON true`;
}

/** As of today — the pricing date `detail()` and `related()` both resolve against. */
const PRICE_AS_OF_TODAY = sql`current_date`;

/** As of the next bookable departure — the pricing date `search()` resolves against. */
const PRICE_AS_OF_NEXT_DEPARTURE = sql`(b.next_departure_at AT TIME ZONE 'Africa/Casablanca')::date`;

/**
 * The orderings a reader may ask for (EF-142).
 *
 * A lookup table of ready-made fragments, keyed by the closed enumeration the
 * contract validates. Nothing a caller sends is ever spliced into an ORDER BY:
 * a sort column assembled from a request parameter is injectable even when
 * every filter beside it binds correctly, and no amount of escaping is as
 * dependable as never building the clause from input at all.
 *
 * Every one of them ends in `slug`. Sorting by a value many rows share leaves
 * the rest of the order to the planner, which means page 2 can repeat a listing
 * from page 1 and silently drop another — the kind of paging bug that only
 * shows up once there is enough inventory for two pages.
 */
const ORDERINGS: Record<CatalogSearch['sort'], SQL> = {
  // Rating first, then what departs soonest. The catalogue's own judgement:
  // operators readers rated well, available soon.
  RECOMMENDED: sql`ORDER BY rating_average DESC NULLS LAST, next_departure_at, slug`,
  PRICE_ASC: sql`ORDER BY from_cents ASC, slug`,
  PRICE_DESC: sql`ORDER BY from_cents DESC, slug`,
  // An unrated listing sorts last rather than as a zero. A new operator with no
  // reviews yet is not worse than one rated one star, and ranking it there
  // would make the catalogue impossible to enter.
  RATING: sql`ORDER BY rating_average DESC NULLS LAST, rating_count DESC, slug`,
  DEPARTURE: sql`ORDER BY next_departure_at ASC, slug`,
  DURATION: sql`ORDER BY duration_minutes ASC, slug`,
};

/** One filterable category, with what is actually for sale in it. */
/**
 * A currency the site will display prices in (EF-165, RG-164).
 *
 * Everything is charged and settled in dirhams; this is presentation. The rate
 * and its margin travel together and are both shown, because a hidden exchange
 * margin is a fee by another name and the whole proposition is that the price
 * shown is the price paid.
 */
export interface DisplayCurrency {
  currency: string;
  /** Units of the target currency for one dirham, before margin. */
  referenceRate: number;
  marginBps: number;
  /** When a person last set it, so a page can say how current it is. */
  updatedAt: string;
}

export interface CatalogCategory {
  slug: string;
  name: string;
  experiences: number;
}

export interface CatalogCity {
  city: string;
  experiences: number;
}

export interface CatalogActivity {
  /** Bookings confirmed over the window, or 0 when too few to publish. */
  bookings: number;
  windowDays: number;
}

/**
 * Below five, the count is not published.
 *
 * The catalogue is public and small: "3 réservations cette semaine" beside a
 * catalogue of twelve experiences narrows the field far more than it reassures.
 */
const ACTIVITY_FLOOR = 5;

/** One row of catalogue output, however it was queried. */
type CardRow = {
  slug: string;
  title: string;
  summary: string;
  city: string;
  duration_minutes: number;
  difficulty: string | null;
  wheelchair_access: boolean;
  hotel_pickup: boolean;
  image_url: string | null;
  image_alt: string | null;
  image_variants: { format: string; width: number; url: string }[] | null;
  from_cents: string;
  price_basis: PriceBasis;
  rating_average: string | null;
  rating_count: string;
  next_departure_at: string | null;
  seats_remaining?: number;
  capacity_total?: number;
};

@Injectable()
export class CatalogService {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** Shared by search and recommendations, so a card is a card everywhere. */
  private toCard(row: CardRow): CatalogCard {
    return {
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      city: row.city,
      durationMinutes: Number(row.duration_minutes),
      difficulty: row.difficulty,
      wheelchairAccess: row.wheelchair_access,
      hotelPickup: row.hotel_pickup,
      imageUrl: row.image_url,
      imageAlt: row.image_alt,
      imageSources: buildImageSources(row.image_variants ?? []),
      fromPriceCents: Number(row.from_cents),
      priceBasis: row.price_basis,
      currency: 'MAD' as const,
      ratingAverage: row.rating_average === null ? null : Number(row.rating_average),
      ratingCount: Number(row.rating_count),
      ...(row.seats_remaining !== undefined && row.capacity_total !== undefined
        ? {
            availability: {
              seatsRemaining: Number(row.seats_remaining),
              capacity: Number(row.capacity_total),
            },
          }
        : {}),
      nextDepartureAt: row.next_departure_at ? new Date(row.next_departure_at) : null,
    };
  }

  /**
   * The categories a reader can filter by, named in their language.
   *
   * Public and separate from the operator-facing list, which returns every
   * category whether or not anything is for sale in it. A filter offering a
   * category with no listings behind it is a dead end a reader has to discover
   * by clicking, so this counts what is actually bookable and drops the rest.
   */
  /**
   * Currencies the site may show prices in, with their rate and margin.
   *
   * Stale rates are not returned at all. They are entered by hand, so one that
   * has not been looked at in a fortnight is a number nobody has confirmed —
   * and a converted price computed from it looks exactly as authoritative on
   * the page as a good one. Offering nothing makes the site quote dirhams,
   * which is what it charges.
   */
  async displayCurrencies(): Promise<DisplayCurrency[]> {
    const rows = await this.db.execute<{
      currency: string;
      reference_rate: string;
      margin_bps: number;
      updated_at: string;
    }>(sql`
      SELECT currency, reference_rate, margin_bps, updated_at
      FROM fx_rates
      WHERE enabled
        AND updated_at <= now()
        AND updated_at > now() - make_interval(days => ${FX_RATE_MAX_AGE_DAYS})
      ORDER BY currency
    `);

    return rows.map((row) => ({
      currency: row.currency,
      referenceRate: Number(row.reference_rate),
      marginBps: Number(row.margin_bps),
      updatedAt: new Date(row.updated_at).toISOString(),
    }));
  }

  /**
   * The categories a reader can filter by, optionally within one city.
   *
   * Scoped to a city, this answers "what can I do in Marrakech" rather than
   * "what does the platform sell": a theme offered on a city page with nothing
   * bookable behind it in that city is a dead end the reader discovers by
   * clicking. Bound as a parameter like every other filter, so a city name with
   * a quote in it stays a city name.
   */
  async categories(lang: TravellerLanguage, city?: string): Promise<CatalogCategory[]> {
    const inCity = city ? sql`AND e.city ILIKE ${city}` : sql``;

    const rows = await this.db.execute<{
      slug: string;
      name: string;
      experiences: string;
    }>(sql`
      SELECT c.slug,
             coalesce(i.name, fallback.name, c.slug) AS name,
             count(e.id) AS experiences
      FROM categories c
      LEFT JOIN category_i18n i ON i.category_id = c.id AND i.lang = ${lang}::language
      LEFT JOIN category_i18n fallback ON fallback.category_id = c.id AND fallback.lang = 'fr'
      JOIN experiences e
        ON e.category_id = c.id AND e.status = 'ACTIVE' AND e.deleted_at IS NULL
        ${inCity}
      GROUP BY c.id, c.slug, c.sort_order, i.name, fallback.name
      HAVING count(e.id) > 0
      ORDER BY c.sort_order, name
    `);

    return rows.map((row) => ({
      slug: row.slug,
      name: row.name,
      experiences: Number(row.experiences),
    }));
  }

  /**
   * How much was actually booked over the last seven days.
   *
   * The social proof every large catalogue prints, computed instead of
   * asserted — and deliberately reduced to a single number. No experience, no
   * city, no hour: an "X vient de réserver Y" ticker is a stream of other
   * people's purchases, and on a catalogue this size it would be re-identifying
   * within a week.
   *
   * Suppressed below a small floor rather than published as "2". A count of one
   * or two, on a site whose catalogue is public, is close enough to naming the
   * booking; zero is returned instead and the block that reads this simply does
   * not render.
   */
  async activity(): Promise<CatalogActivity> {
    const rows = await this.db.execute<{ bookings: string }>(sql`
      SELECT count(*) AS bookings
      FROM bookings
      WHERE status IN ('CONFIRMED', 'EXECUTED')
        AND confirmed_at > now() - interval '7 days'
    `);

    const bookings = Number(rows[0]?.bookings ?? 0);

    return { bookings: bookings >= ACTIVITY_FLOOR ? bookings : 0, windowDays: 7 };
  }

  /**
   * The cities with something for sale in them, and how much.
   *
   * The home page invites a reader to pick a departure city before it can show
   * them anything useful, and an invitation with a real count behind it — "38
   * expériences" — is the difference between a menu and a decoration. Counted
   * from what is actually bookable, so a city whose last listing was delisted
   * this morning stops being offered today rather than at the next deploy.
   */
  async cities(): Promise<CatalogCity[]> {
    const rows = await this.db.execute<{ city: string; experiences: string }>(sql`
      SELECT e.city, count(*) AS experiences
      FROM experiences e
      WHERE e.status = 'ACTIVE' AND e.deleted_at IS NULL
      GROUP BY e.city
      ORDER BY count(*) DESC, e.city
    `);

    return rows.map((row) => ({ city: row.city, experiences: Number(row.experiences) }));
  }

  async search(input: CatalogSearch): Promise<CatalogPage> {
    const offset = (input.page - 1) * input.perPage;

    // Assembled as fragments rather than interpolated strings: every value
    // below still binds as a parameter, so a city name containing a quote is a
    // city name and not a syntax error somebody discovers by accident.
    const filters: SQL[] = [];

    if (input.city) filters.push(sql`AND e.city ILIKE ${input.city}`);
    if (input.categorySlug) filters.push(sql`AND c.slug = ${input.categorySlug}`);
    if (input.maxDurationMinutes) {
      filters.push(sql`AND e.duration_minutes <= ${input.maxDurationMinutes}`);
    }
    if (input.wheelchairAccess) filters.push(sql`AND e.wheelchair_access`);
    if (input.query) {
      const pattern = `%${input.query}%`;
      filters.push(sql`AND (i.title ILIKE ${pattern} OR i.summary ILIKE ${pattern})`);
    }

    // The party has to fit the experience itself, not only the departure. An
    // experience that takes at most six will not take eight however empty the
    // minibus is.
    filters.push(sql`AND e.min_pax <= ${input.pax} AND e.max_pax >= ${input.pax}`);

    // Applied in the outer query, against the CTE's own output columns. The
    // lateral aliases that produced them (`price`, `rating`) exist only inside
    // the CTE, so naming them here is a query that parses and then fails.
    const priceFilters: SQL[] = [];
    if (input.minPriceCents !== undefined) {
      priceFilters.push(sql`AND m.from_cents >= ${input.minPriceCents}`);
    }
    if (input.maxPriceCents !== undefined) {
      priceFilters.push(sql`AND m.from_cents <= ${input.maxPriceCents}`);
    }
    if (input.minRating !== undefined) {
      priceFilters.push(sql`AND m.rating_average >= ${input.minRating}`);
    }

    // A date narrows the departure window to that single Moroccan day. Without
    // one the window is everything still to come, which is what makes the
    // unfiltered catalogue page show the whole active catalogue.
    const departureWindow = input.date
      ? sql`AND s.starts_at>now()+make_interval(mins=>s.cutoff_minutes) AND s.starts_at >= GREATEST(${input.date}::date AT TIME ZONE 'Africa/Casablanca', now())
            AND s.starts_at <  (${input.date}::date + 1) AT TIME ZONE 'Africa/Casablanca'`
      : sql`AND s.starts_at > now()+make_interval(mins=>s.cutoff_minutes)`;

    const rows = await this.db.execute<CardRow & { total: string }>(sql`
      WITH bookable AS (
        -- Keep capacity and remaining seats from the same slot as the displayed time.
        SELECT DISTINCT ON (s.experience_id) s.experience_id, s.starts_at AS next_departure_at,
               s.capacity_total,
               s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external AS seats_remaining
        FROM availability_slots s
        WHERE s.status = 'OPEN'
          AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
                >= ${input.pax}
          ${departureWindow}
        ORDER BY s.experience_id, s.starts_at, s.id
      ),
      matched AS (
        SELECT
          e.slug, e.city, e.duration_minutes, e.difficulty::text AS difficulty,
          e.wheelchair_access, e.hotel_pickup,
          i.title, i.summary,
          price.from_cents, price.price_basis,
          rating.average AS rating_average, rating.count AS rating_count,
          media.url AS image_url, media.alt AS image_alt, media.variants AS image_variants,
          b.next_departure_at, b.capacity_total, b.seats_remaining
        FROM experiences e
        JOIN bookable b ON b.experience_id = e.id
        LEFT JOIN categories c ON c.id = e.category_id
        -- The requested language, falling back to French. A missing translation
        -- must not remove a listing from the catalogue; it is a content gap,
        -- not a reason to stop selling.
        JOIN LATERAL (
          SELECT t.title, t.summary
          FROM experience_i18n t
          WHERE t.experience_id = e.id AND t.lang IN (${input.lang}::language, 'fr')
          ORDER BY (t.lang = ${input.lang}::language) DESC
          LIMIT 1
        ) i ON true
        ${pricingLateral(PRICE_AS_OF_NEXT_DEPARTURE)}
        -- The plain average, deliberately, and not the recency-weighted score
        -- from Phase 15. This number sits beside the reviews on the page and
        -- feeds AggregateRating in the JSON-LD: it has to be the aggregate of
        -- what a reader can actually count. The weighted score answers a
        -- different question — is this operator's *recent* performance
        -- acceptable — and governs the promotion and sanction floors.
        LEFT JOIN LATERAL (
          SELECT round(avg(r.rating)::numeric, 2) AS average, count(*) AS count
          FROM reviews r
          WHERE r.experience_id = e.id AND r.status = 'PUBLISHED'
        ) rating ON true
        -- Only an approved photo. The charter is enforceable precisely because
        -- a refused image never reaches the catalogue (RG-103).
        LEFT JOIN LATERAL (
          SELECT em.url, em.variants, ${altColumn(input.lang)} AS alt
          FROM experience_media em
          WHERE em.experience_id = e.id
            AND em.review_status = 'APPROVED' AND em.type = 'PHOTO'
          ORDER BY em.position
          LIMIT 1
        ) media ON true
        WHERE e.status = 'ACTIVE' AND e.deleted_at IS NULL
        ${sql.join(filters, sql` `)}
      ),
      -- Counted after every filter and before the page is cut. Counting in the
      -- CTE above would give the size of the unfiltered set, and counting after
      -- the LIMIT would give the size of the page — both are the wrong number
      -- to build a pager from.
      filtered AS (
        SELECT m.*, count(*) OVER () AS total
        FROM matched m
        WHERE true ${sql.join(priceFilters, sql` `)}
      )
      SELECT * FROM filtered
      ${ORDERINGS[input.sort]}
      LIMIT ${input.perPage} OFFSET ${offset}
    `);

    return {
      items: rows.map((row) => this.toCard(row)),
      page: input.page,
      perPage: input.perPage,
      // The window function counts the matched set before the page is cut, so
      // the total is the real one rather than the size of the page returned.
      total: rows[0] ? Number(rows[0].total) : 0,
    };
  }

  async detail(slug: string, lang: TravellerLanguage): Promise<CatalogDetail> {
    const rows = await this.db.execute<{
      id: string;
      slug: string;
      city: string;
      duration_minutes: number;
      difficulty: string | null;
      wheelchair_access: boolean;
      hotel_pickup: boolean;
      min_pax: number;
      max_pax: number;
      min_age: number | null;
      languages: string[] | null;
      cancellation_hours: number;
      operator_name: string;
      title: string;
      summary: string;
      description: string;
      highlights: string[] | null;
      included: string[] | null;
      not_included: string[] | null;
      to_bring: string[] | null;
      meeting_instructions: string | null;
      from_cents: string;
      price_basis: PriceBasis;
      rating_average: string | null;
      rating_count: string;
      latitude: number | null;
      longitude: number | null;
      private_cents: string | null;
    }>(sql`
      SELECT
        e.id, e.slug, e.city, e.duration_minutes, e.difficulty::text AS difficulty,
        e.wheelchair_access, e.hotel_pickup, e.min_pax, e.max_pax, e.min_age,
        e.languages, e.cancellation_hours,
        o.legal_name AS operator_name,
        i.title, i.summary, i.description, i.highlights, i.included,
        i.not_included, i.to_bring, i.meeting_instructions,
        price.from_cents, price.price_basis,
        rating.average AS rating_average, rating.count AS rating_count,
        -- The meeting point as a pair of numbers (EF-107). Stored as a
        -- geography, so it is the projection that has to be asked for; the
        -- column is nullable and a listing without one simply shows no map.
        ST_Y(e.meeting_point_geog::geometry) AS latitude,
        ST_X(e.meeting_point_geog::geometry) AS longitude,
        -- The private rate, and only when the experience is actually offered
        -- privately. A rate behind a switched-off flag is a price nobody can
        -- buy, and showing it would be an option that fails at checkout.
        CASE WHEN e.privatisable THEN (
          SELECT pr.price_group_cents::text FROM pricing_rules pr
          WHERE pr.experience_id = e.id AND pr.audience = 'PRIVATE'
            AND (pr.valid_from IS NULL OR pr.valid_from <= current_date)
            AND (pr.valid_to IS NULL OR pr.valid_to >= current_date)
          ORDER BY pr.priority DESC LIMIT 1
        ) END AS private_cents
      FROM experiences e
      JOIN operators o ON o.id = e.operator_id
      JOIN LATERAL (
        SELECT t.*
        FROM experience_i18n t
        WHERE t.experience_id = e.id AND t.lang IN (${lang}::language, 'fr')
        ORDER BY (t.lang = ${lang}::language) DESC
        LIMIT 1
      ) i ON true
      ${pricingLateral(sql`coalesce((SELECT (min(s.starts_at) AT TIME ZONE 'Africa/Casablanca')::date FROM availability_slots s WHERE s.experience_id=e.id AND s.status='OPEN' AND s.starts_at>now()+make_interval(mins=>s.cutoff_minutes) AND s.capacity_total>s.capacity_held+s.capacity_booked+s.capacity_external),current_date)`)}
      LEFT JOIN LATERAL (
        SELECT round(avg(r.rating)::numeric, 2) AS average, count(*) AS count
        FROM reviews r WHERE r.experience_id = e.id AND r.status = 'PUBLISHED'
      ) rating ON true
      WHERE e.status = 'ACTIVE' AND e.deleted_at IS NULL
        AND (
          e.slug = ${slug}
          -- A slug this experience used to hold (RG-141). The row comes back
          -- carrying its current slug, and the caller redirects.
          OR e.id = (SELECT h.experience_id FROM experience_slug_history h WHERE h.slug = ${slug})
        )
      -- The live slug wins over a retired one. The trigger deletes a history
      -- row the moment its slug goes live again, so this cannot normally
      -- match twice — but a redirect that outranks a real page is the one
      -- failure worth being certain about rather than merely confident.
      ORDER BY (e.slug = ${slug}) DESC
      LIMIT 1
    `);

    const row = rows[0];
    // A delisted experience is a 404 to the public, not a 403. Distinguishing
    // them tells an anonymous caller that a listing exists and why it is
    // hidden, which is an operator's compliance state.
    if (!row) throw ApiException.notFound('Experience');

    const images = await this.db.execute<{
      url: string;
      alt: string | null;
      credit: string | null;
      variants: { format: string; width: number; url: string }[] | null;
    }>(sql`
      SELECT em.url, em.variants, em.credit, ${altColumn(lang)} AS alt
      FROM experience_media em
      WHERE em.experience_id = ${row.id} AND em.review_status = 'APPROVED'
      ORDER BY em.position
      LIMIT 12
    `);

    return {
      experienceId: row.id,
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      description: row.description,
      city: row.city,
      durationMinutes: Number(row.duration_minutes),
      difficulty: row.difficulty,
      wheelchairAccess: row.wheelchair_access,
      hotelPickup: row.hotel_pickup,
      highlights: row.highlights ?? [],
      included: row.included ?? [],
      notIncluded: row.not_included ?? [],
      toBring: row.to_bring ?? [],
      meetingInstructions: row.meeting_instructions,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      privatePriceCents: row.private_cents === null ? null : Number(row.private_cents),
      minPax: Number(row.min_pax),
      maxPax: Number(row.max_pax),
      minAge: row.min_age === null ? null : Number(row.min_age),
      languages: row.languages ?? [],
      cancellationHours: Number(row.cancellation_hours),
      operatorName: row.operator_name,
      imageUrl: images[0]?.url ?? null,
      imageAlt: images[0]?.alt ?? null,
      imageSources: buildImageSources(images[0]?.variants ?? []),
      images: images.map((image) => ({
        url: image.url,
        alt: image.alt,
        credit: image.credit,
        sources: buildImageSources(image.variants ?? []),
      })),
      fromPriceCents: Number(row.from_cents),
      priceBasis: row.price_basis,
      currency: 'MAD' as const,
      ratingAverage: row.rating_average === null ? null : Number(row.rating_average),
      ratingCount: Number(row.rating_count),
    };
  }

  /**
   * Bookable departures for one experience, priced exactly.
   *
   * The price comes from the domain's `quote`, the same function the checkout
   * and the concierge desk use. That is the point: a calendar that resolved
   * prices its own way would eventually show a number the funnel refuses to
   * honour, and the traveller would be right to distrust both.
   */
  async departures(slug: string, input: CatalogDepartures): Promise<Departure[]> {
    const from = input.from ?? new Date().toISOString().slice(0, 10);

    const experience = await this.db.execute<{ id: string; min_pax: number; max_pax: number }>(sql`
      SELECT id, min_pax, max_pax FROM experiences
      WHERE slug = ${slug} AND status = 'ACTIVE' AND deleted_at IS NULL
    `);

    const found = experience[0];
    if (!found) throw ApiException.notFound('Experience');

    if (input.pax < found.min_pax || input.pax > found.max_pax) return [];
    const slots = await this.db.execute<{
      id: string;
      starts_at: string;
      seats_remaining: number;
      capacity_total: number;
    }>(sql`
      SELECT s.id, s.starts_at, s.capacity_total,
             (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
               AS seats_remaining
      FROM availability_slots s
      WHERE s.experience_id = ${found.id}
        AND s.status = 'OPEN'
        AND s.starts_at>now()+make_interval(mins=>s.cutoff_minutes) AND s.starts_at >= GREATEST(${from}::date AT TIME ZONE 'Africa/Casablanca', now())
        -- The day count is cast explicitly: bound untyped, adding it to a date
        -- is ambiguous and PostgreSQL refuses the statement rather than guess.
        AND s.starts_at <  (${from}::date + ${input.days}::int) AT TIME ZONE 'Africa/Casablanca'
        AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
              >= ${input.pax}
      ORDER BY s.starts_at
      LIMIT 200
    `);

    if (slots.length === 0) return [];

    const rules = await this.loadPricingRules(found.id);
    const party = { adults: input.pax, children: 0, infants: 0 };

    return slots.flatMap((slot) => {
      const startsAt = new Date(slot.starts_at);
      const priced = quote({ rules, party, departureDate: startsAt, audience: 'STANDARD' });

      // A departure with no applicable rule has no price, so it is not offered.
      // Returning it at zero would be worse than omitting it.
      if (!priced.ok) return [];

      return [
        {
          slotId: slot.id,
          startsAt,
          seatsRemaining: Number(slot.seats_remaining),
          capacity: Number(slot.capacity_total),
          totalCents: priced.breakdown.totalCents,
          breakdown: priced.breakdown,
          currency: 'MAD' as const,
        },
      ];
    });
  }

  /**
   * What else a traveller looking at this might book (EF-145).
   *
   * Ranked by what they can actually take, in this order: the same city, then a
   * shared category, then rating. City first and deliberately — a traveller
   * reading about a hammam in Marrakech is in Marrakech, and the finest camel
   * trek in Merzouga is nine hours away and therefore not a recommendation, it
   * is a distraction.
   *
   * The experience itself is excluded, and so is every listing with no bookable
   * departure. Recommending something unbookable is worse than recommending
   * nothing: it costs the click and returns an empty calendar.
   */
  async related(slug: string, lang: TravellerLanguage, limit = 4): Promise<CatalogCard[]> {
    const rows = await this.db.execute<{
      slug: string;
      title: string;
      summary: string;
      city: string;
      duration_minutes: number;
      difficulty: string | null;
      wheelchair_access: boolean;
      hotel_pickup: boolean;
      image_url: string | null;
      image_alt: string | null;
      image_variants: { format: string; width: number; url: string }[] | null;
      from_cents: string;
      price_basis: PriceBasis;
      rating_average: string | null;
      rating_count: string;
      next_departure_at: string | null;
    }>(sql`
      WITH seed AS (
        SELECT id, city, category_id, operator_id
        FROM experiences
        WHERE slug = ${slug} AND status = 'ACTIVE' AND deleted_at IS NULL
      ),
      bookable AS (
        SELECT s.experience_id, min(s.starts_at) AS next_departure_at
        FROM availability_slots s
        WHERE s.status = 'OPEN' AND s.starts_at > now()+make_interval(mins=>s.cutoff_minutes)
          AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external) > 0
        GROUP BY s.experience_id
      )
      SELECT
        e.slug, e.city, e.duration_minutes, e.difficulty::text AS difficulty,
        e.wheelchair_access, e.hotel_pickup, i.title, i.summary,
        price.from_cents, price.price_basis,
        rating.average AS rating_average, rating.count AS rating_count,
        media.url AS image_url, media.alt AS image_alt, media.variants AS image_variants,
        b.next_departure_at
      FROM experiences e
      CROSS JOIN seed
      JOIN bookable b ON b.experience_id = e.id
      JOIN LATERAL (
        SELECT t.title, t.summary FROM experience_i18n t
        WHERE t.experience_id = e.id AND t.lang IN (${lang}::language, 'fr')
        ORDER BY (t.lang = ${lang}::language) DESC LIMIT 1
      ) i ON true
      ${pricingLateral(PRICE_AS_OF_TODAY)}
      LEFT JOIN LATERAL (
        SELECT round(avg(r.rating)::numeric, 2) AS average, count(*) AS count
        FROM reviews r WHERE r.experience_id = e.id AND r.status = 'PUBLISHED'
      ) rating ON true
      LEFT JOIN LATERAL (
        SELECT em.url, em.variants, ${altColumn(lang)} AS alt
        FROM experience_media em
        WHERE em.experience_id = e.id
          AND em.review_status = 'APPROVED' AND em.type = 'PHOTO'
        ORDER BY em.position LIMIT 1
      ) media ON true
      WHERE e.status = 'ACTIVE' AND e.deleted_at IS NULL
        AND e.id <> seed.id
      ORDER BY
        (e.city = seed.city) DESC,
        (e.category_id IS NOT DISTINCT FROM seed.category_id) DESC,
        rating.average DESC NULLS LAST,
        e.slug
      LIMIT ${limit}
    `);

    return rows.map((row) => this.toCard(row));
  }

  /**
   * Meeting points inside a viewport (EF-146).
   *
   * Bounded by the map's own rectangle and answered by PostGIS against the GIST
   * index, because the alternative — fetching a city and filtering in the
   * browser — sends every experience in Marrakech to a phone in order to draw
   * the eleven pins that are on screen.
   *
   * A hard cap on top of the bounding box. A viewport zoomed out to the whole
   * country is a legitimate gesture and an illegitimate query, and the cap is
   * what keeps the two apart without refusing the gesture.
   */
  async mapPins(input: {
    west: number;
    south: number;
    east: number;
    north: number;
    lang: TravellerLanguage;
  }): Promise<
    { slug: string; title: string; longitude: number; latitude: number; fromPriceCents: number }[]
  > {
    const rows = await this.db.execute<{
      slug: string;
      title: string;
      longitude: number;
      latitude: number;
      from_cents: string;
    }>(sql`
      SELECT e.slug, coalesce(i.title, e.slug) AS title,
             ST_X(e.meeting_point_geog::geometry) AS longitude,
             ST_Y(e.meeting_point_geog::geometry) AS latitude,
             price.from_cents
      FROM experiences e
      -- The requested language, falling back to French, exactly as search and
      -- the fiche do. Matching the locale strictly would label a pin with its
      -- slug the moment a translation is missing, and a map of slugs is worse
      -- than a map in the wrong language.
      LEFT JOIN LATERAL (
        SELECT t.title FROM experience_i18n t
        WHERE t.experience_id = e.id AND t.lang IN (${input.lang}::language, 'fr')
        ORDER BY (t.lang = ${input.lang}::language) DESC
        LIMIT 1
      ) i ON true
      JOIN LATERAL (
        SELECT coalesce(
          CASE WHEN pr.pricing_mode = 'PER_GROUP' THEN pr.price_group_cents END,
          pr.price_adult_cents) AS from_cents
        FROM pricing_rules pr
        WHERE pr.experience_id = e.id AND pr.audience = 'STANDARD'
        ORDER BY pr.priority DESC LIMIT 1
      ) price ON true
      WHERE e.status = 'ACTIVE' AND e.deleted_at IS NULL
        AND e.meeting_point_geog IS NOT NULL
        AND ST_Intersects(
              e.meeting_point_geog,
              ST_MakeEnvelope(${input.west}, ${input.south}, ${input.east}, ${input.north}, 4326)::geography)
        -- Only what can be booked. A pin that opens onto an empty calendar is
        -- worse than no pin: it costs the tap and returns nothing.
        AND EXISTS (
          SELECT 1 FROM availability_slots s
          WHERE s.experience_id = e.id AND s.status = 'OPEN' AND s.starts_at > now()+make_interval(mins=>s.cutoff_minutes)
            AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external) > 0
        )
      LIMIT 300
    `);

    return rows.map((row) => ({
      slug: row.slug,
      title: row.title,
      longitude: Number(row.longitude),
      latitude: Number(row.latitude),
      fromPriceCents: Number(row.from_cents),
    }));
  }

  /**
   * What is bookable around one point, nearest first (EF-146).
   *
   * The map answers "what is on screen"; this answers "what leaves from near
   * where I am sleeping", and the two are different questions. A rectangle has
   * no centre to sort by, so the map returns pins in whatever order the index
   * yields them — acceptable when the reader is looking at them all at once,
   * useless as a list.
   *
   * `ST_DWithin` rather than a bounding box, for the same reason the radius is
   * drawn on the map as a circle: a box promises a distance it does not
   * enforce, and its corners are half again as far as its edges.
   *
   * Full cards rather than the map's bare pins, because the panel shows a list
   * beside the map — photograph, price, rating. Fetching pins and then a second
   * round of cards for the same experiences would double the queries to render
   * one panel.
   */
  async nearby(input: {
    lng: number;
    lat: number;
    radiusMeters: number;
    lang: TravellerLanguage;
    limit: number;
  }): Promise<NearbyCard[]> {
    // Spelled out rather than `CardRow & { ... }`: `execute` constrains its row
    // type to an index signature, which an interface does not satisfy.
    const rows = await this.db.execute<{
      slug: string;
      title: string;
      summary: string;
      city: string;
      duration_minutes: number;
      difficulty: string | null;
      wheelchair_access: boolean;
      hotel_pickup: boolean;
      image_url: string | null;
      image_alt: string | null;
      image_variants: { format: string; width: number; url: string }[] | null;
      from_cents: string;
      price_basis: PriceBasis;
      rating_average: string | null;
      rating_count: string;
      next_departure_at: string | null;
      longitude: number;
      latitude: number;
      distance_meters: number;
    }>(sql`
      WITH origin AS (
        SELECT ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography AS geog
      ),
      -- The same definition of bookable the rest of the catalogue uses: open,
      -- still to come, and with a seat left. A listing shown as "400 m from
      -- your riad" that opens onto an empty calendar is worse here than
      -- anywhere else — proximity is exactly what made the reader tap it.
      bookable AS (
        SELECT s.experience_id, min(s.starts_at) AS next_departure_at
        FROM availability_slots s
        WHERE s.status = 'OPEN' AND s.starts_at > now()+make_interval(mins=>s.cutoff_minutes)
          AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external) > 0
        GROUP BY s.experience_id
      )
      SELECT
        e.slug, e.city, e.duration_minutes, e.difficulty::text AS difficulty,
        e.wheelchair_access, e.hotel_pickup, i.title, i.summary,
        price.from_cents, price.price_basis,
        rating.average AS rating_average, rating.count AS rating_count,
        media.url AS image_url, media.alt AS image_alt, media.variants AS image_variants,
        b.next_departure_at,
        ST_X(e.meeting_point_geog::geometry) AS longitude,
        ST_Y(e.meeting_point_geog::geometry) AS latitude,
        ST_Distance(e.meeting_point_geog, origin.geog) AS distance_meters
      FROM experiences e
      CROSS JOIN origin
      JOIN bookable b ON b.experience_id = e.id
      JOIN LATERAL (
        SELECT t.title, t.summary FROM experience_i18n t
        WHERE t.experience_id = e.id AND t.lang IN (${input.lang}::language, 'fr')
        ORDER BY (t.lang = ${input.lang}::language) DESC LIMIT 1
      ) i ON true
      ${pricingLateral(PRICE_AS_OF_NEXT_DEPARTURE)}
      LEFT JOIN LATERAL (
        SELECT round(avg(r.rating)::numeric, 2) AS average, count(*) AS count
        FROM reviews r WHERE r.experience_id = e.id AND r.status = 'PUBLISHED'
      ) rating ON true
      LEFT JOIN LATERAL (
        SELECT em.url, em.variants, ${altColumn(input.lang)} AS alt
        FROM experience_media em
        WHERE em.experience_id = e.id
          AND em.review_status = 'APPROVED' AND em.type = 'PHOTO'
        ORDER BY em.position LIMIT 1
      ) media ON true
      WHERE e.status = 'ACTIVE' AND e.deleted_at IS NULL
        AND e.meeting_point_geog IS NOT NULL
        -- Index-assisted on the GIST index over the meeting points, so the
        -- radius narrows the scan rather than filtering the whole catalogue.
        AND ST_DWithin(e.meeting_point_geog, origin.geog, ${input.radiusMeters})
      ORDER BY distance_meters
      LIMIT ${input.limit}
    `);

    return rows.map((row) => ({
      ...this.toCard(row),
      longitude: Number(row.longitude),
      latitude: Number(row.latitude),
      // Rounded to the metre. The figure is displayed to the hundred metres and
      // a fractional distance in the payload only invites a client to print it.
      distanceMeters: Math.round(Number(row.distance_meters)),
    }));
  }

  /**
   * Every pricing rule for an experience, with its tiers.
   *
   * Loaded whole and resolved in the domain rather than filtered in SQL: rule
   * selection has real precedence logic — audience fallback, priority, then the
   * narrowest validity window — and it exists in exactly one tested place.
   */
  async loadPricingRules(experienceId: string): Promise<PricingRule[]> {
    const rows = await this.db.execute<{
      id: string;
      pricing_mode: PricingRule['pricingMode'];
      audience: PricingRule['audience'];
      priority: number;
      price_adult_cents: number;
      price_child_cents: number | null;
      price_infant_cents: number | null;
      price_group_cents: number | null;
      valid_from: string | null;
      valid_to: string | null;
      tiers: { min_pax: number; max_pax: number; price_cents: number }[] | null;
    }>(sql`
      SELECT pr.id, pr.pricing_mode, pr.audience, pr.priority,
             pr.price_adult_cents, pr.price_child_cents, pr.price_infant_cents,
             pr.price_group_cents, pr.valid_from, pr.valid_to,
             (
               SELECT json_agg(json_build_object(
                 'min_pax', pt.min_pax, 'max_pax', pt.max_pax, 'price_cents', pt.price_cents)
                 ORDER BY pt.min_pax)
               FROM price_tiers pt WHERE pt.pricing_rule_id = pr.id
             ) AS tiers
      FROM pricing_rules pr
      WHERE pr.experience_id = ${experienceId}
    `);

    return rows.map((row) => ({
      id: row.id,
      pricingMode: row.pricing_mode,
      audience: row.audience,
      priority: Number(row.priority),
      priceAdultCents: Number(row.price_adult_cents),
      priceChildCents: row.price_child_cents === null ? null : Number(row.price_child_cents),
      priceInfantCents: row.price_infant_cents === null ? null : Number(row.price_infant_cents),
      priceGroupCents: row.price_group_cents === null ? null : Number(row.price_group_cents),
      // Raw `execute` returns dates as strings; the domain compares Date
      // objects, and a string here silently compares as NaN.
      validFrom: row.valid_from ? new Date(row.valid_from) : null,
      validTo: row.valid_to ? new Date(row.valid_to) : null,
      tiers: (row.tiers ?? []).map((tier) => ({
        minPax: Number(tier.min_pax),
        maxPax: Number(tier.max_pax),
        priceCents: Number(tier.price_cents),
      })),
    }));
  }
}
