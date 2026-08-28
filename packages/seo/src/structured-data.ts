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
 * Note what is absent: `aggregateRating` and `review`. They are added in
 * Phase 15, from real reviews tied to executed and scanned bookings. Until
 * then their absence is the honest state.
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
  };
}

/**
 * Guards against emitting a rating before reviews exist.
 *
 * A build-time check rather than a convention: the day someone adds a rating
 * field "just to see", this fails instead of shipping a fabricated score.
 */
export function assertNoFabricatedRating(jsonLd: JsonLd): void {
  const serialised = JSON.stringify(jsonLd);

  if (serialised.includes('aggregateRating') || serialised.includes('"@type":"Review"')) {
    throw new Error(
      'Structured data must not carry a rating before the review system ships (Phase 15).',
    );
  }
}
