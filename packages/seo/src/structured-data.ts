/**
 * JSON-LD structured data.
 *
 * Two rules govern everything here:
 *
 *   1. **Only ever describe what the page actually shows.** Structured data
 *      that contradicts the visible page is a manual-action risk, and it lies
 *      to the reader who trusted the rich result.
 *   2. **No AggregateRating until real reviews exist.** Reviews arrive in
 *      Phase 15. Emitting a rating before then would be fabricating one, which
 *      is both a policy violation and the sort of thing the platform exists to
 *      stop operators doing.
 */

export interface OrganisationInput {
  name: string;
  url: string;
  logoUrl?: string;
  sameAs?: string[];
}

export interface BreadcrumbEntry {
  name: string;
  url: string;
}

export interface OfferInput {
  priceCents: number;
  currency: string;
  url: string;
  /** Available while the departure has seats and has not yet left. */
  inStock: boolean;
  validUntil?: string;
}

export interface ExperienceInput {
  name: string;
  description: string;
  url: string;
  images: string[];
  offer: OfferInput;
  operatorName: string;
  city: string;
  durationMinutes: number;
  /**
   * Real reviews, or nothing.
   *
   * Optional, and it stays optional after Phase 15: an experience with no
   * reviews yet must emit no rating rather than a placeholder. Google penalises
   * markup that does not match the page, and a rating nobody gave is exactly
   * that.
   */
  rating?: RatingInput;
}

export interface RatingInput {
  /** The recency-weighted average shown on the page. */
  value: number;
  /**
   * How many published reviews there are — an honest integer.
   *
   * Never the weighted sum. The weighting decides how much each review counts
   * towards the average; it does not change how many people wrote one, and
   * "43.2 reviews" in structured data is markup that lies.
   */
  count: number;
}

type JsonLd = Record<string, unknown>;

const SCHEMA_CONTEXT = 'https://schema.org';

/** Centimes to the decimal string schema.org expects. */
export function formatPrice(priceCents: number): string {
  return (priceCents / 100).toFixed(2);
}

export function organisationJsonLd(input: OrganisationInput): JsonLd {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'Organization',
    name: input.name,
    url: input.url,
    ...(input.logoUrl ? { logo: input.logoUrl } : {}),
    ...(input.sameAs?.length ? { sameAs: input.sameAs } : {}),
  };
}

export function webSiteJsonLd(input: OrganisationInput): JsonLd {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'WebSite',
    name: input.name,
    url: input.url,
  };
}

/**
 * Breadcrumbs, present on every page.
 *
 * Positions are 1-based and must be contiguous: a gap makes the trail
 * ambiguous and search engines drop it entirely.
 */
export function breadcrumbJsonLd(entries: BreadcrumbEntry[]): JsonLd {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'BreadcrumbList',
    itemListElement: entries.map((entry, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: entry.name,
      item: entry.url,
    })),
  };
}

/**
 * An experience listing.
 *
 * `aggregateRating` is emitted only when real reviews exist — reviews tied to
 * bookings that were executed and scanned. An experience with none emits no
 * rating at all, which is the honest state and also the safe one: search
 * engines penalise markup that does not match the page.
 */
export function experienceJsonLd(input: ExperienceInput): JsonLd {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'Product',
    name: input.name,
    description: input.description,
    url: input.url,
    ...(input.images.length ? { image: input.images } : {}),
    brand: { '@type': 'Organization', name: input.operatorName },
    offers: {
      '@type': 'Offer',
      price: formatPrice(input.offer.priceCents),
      priceCurrency: input.offer.currency,
      url: input.offer.url,
      availability: input.offer.inStock
        ? 'https://schema.org/InStock'
        : 'https://schema.org/SoldOut',
      ...(input.offer.validUntil ? { priceValidUntil: input.offer.validUntil } : {}),
    },
    // Emitted only with at least one real review. `reviewCount: 0` alongside a
    // rating is invalid markup, and a rating with no reviews behind it is a
    // fabrication whatever number it carries.
    ...(input.rating && input.rating.count > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: input.rating.value.toFixed(1),
            reviewCount: String(input.rating.count),
            bestRating: '5',
            worstRating: '1',
          },
        }
      : {}),
  };
}

/**
 * Guards against emitting a rating nothing supports.
 *
 * Before Phase 15 this refused any rating at all, because none could be real.
 * Reviews now exist, so the question changed: not "is there a rating?" but "is
 * there anything behind it?". A rating with no reviews is still a fabrication,
 * and `reviewCount: 0` beside one is invalid markup that search engines act on.
 *
 * A check rather than a convention: the day someone wires a default rating in
 * "just to see", this fails instead of shipping a score nobody gave.
 */
export function assertNoFabricatedRating(jsonLd: JsonLd): void {
  const rating = (jsonLd as { aggregateRating?: { ratingValue?: string; reviewCount?: string } })
    .aggregateRating;

  if (!rating) return;

  const count = Number(rating.reviewCount);
  const value = Number(rating.ratingValue);

  if (!Number.isInteger(count) || count < 1) {
    throw new Error('An aggregateRating must be backed by at least one real review.');
  }

  // A value outside the scale is either a bug or a different scale being
  // published under schema.org's, and both mislead.
  if (!Number.isFinite(value) || value < 1 || value > 5) {
    throw new Error('A published rating must fall within the 1–5 scale it declares.');
  }
}

export interface FaqEntry {
  question: string;
  answer: string;
}

/**
 * A page of questions and answers.
 *
 * Every entry must be visible on the page that carries this markup: search
 * engines check, and a `FAQPage` describing answers a reader cannot see is
 * treated as deceptive rather than as an oversight. That is why the caller
 * passes the same array it renders, rather than a second list kept beside it.
 *
 * Worth setting expectations: since 2023 Google shows FAQ rich results only for
 * a narrow set of authoritative sites, so this is valid markup that will very
 * probably not draw a rich result on a new domain. It still describes the page
 * correctly to every other consumer of structured data, and it costs nothing.
 */
export function faqJsonLd(entries: FaqEntry[]): JsonLd {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'FAQPage',
    mainEntity: entries.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: { '@type': 'Answer', text: entry.answer },
    })),
  };
}

/**
 * A JSON-LD block, serialised for embedding in a `<script>` element.
 *
 * `JSON.stringify` escapes nothing an HTML parser cares about. It leaves `<`
 * and `/` untouched, so a value carrying `</script>` closes the block early and
 * everything after it is parsed as markup — which turns any field an operator
 * writes (a listing title, a summary, their own legal name) into stored XSS on
 * a page every traveller sees.
 *
 * `\u\u003c` is the same character to a JSON parser and inert to an HTML one, so
 * escaping it costs nothing and closes the hole at its only source. The other
 * two are belt and braces: `>` and `&` cannot terminate the element on their
 * own, but escaping them keeps the payload legible as JSON in a page source
 * whatever a future consumer does with it.
 *
 * Every `dangerouslySetInnerHTML` carrying structured data goes through here —
 * the escaping has to be at the serialisation boundary rather than at each call
 * site, because a call site added later would not know to do it.
 */
export function serialiseJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
