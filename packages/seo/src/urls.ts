/**
 * URL construction, canonicals and hreflang.
 *
 * Search is the first acquisition channel, so URL shape is an architectural
 * concern, not a routing detail. A slug never changes without a permanent
 * redirect: a changed URL discards every inbound link and every ranking signal
 * accumulated against it.
 */

/**
 * Locales served to travellers.
 *
 * Spanish joins in Phase 20 (EF-323). It is not a translation exercise: Spain
 * is the second source market after France, it arrives overwhelmingly through
 * the north — Tanger, Tétouan, Chefchaouen — and it is the market where a
 * competitor listing in Spanish outranks a better experience listed only in
 * French. Adding it here is what makes every canonical, every hreflang cluster
 * and every sitemap entry include it, because all three derive from this list.
 *
 * Arabic is deliberately absent. It is served in the operator space, where the
 * interface is right-to-left throughout; adding it to the traveller site means
 * an RTL layout for the whole public catalogue, which is scope of its own and
 * excluded.
 */
export const TRAVELLER_LOCALES = ['fr', 'en', 'es'] as const;
export type TravellerLocale = (typeof TRAVELLER_LOCALES)[number];

/** French first: it is 29 % of arrivals and the structural advantage. */
export const DEFAULT_LOCALE: TravellerLocale = 'fr';

export function isTravellerLocale(value: string): value is TravellerLocale {
  return (TRAVELLER_LOCALES as readonly string[]).includes(value);
}

export interface UrlParts {
  locale: TravellerLocale;
  /** Destination slug, e.g. "marrakech". */
  destination?: string;
  /** Theme slug, e.g. "desert-agafay". */
  theme?: string;
  /** Experience slug. */
  experience?: string;
  /** Editorial guide slug, mutually exclusive with theme and experience. */
  guide?: string;
}

/**
 * Builds a path.
 *
 *   /fr/marrakech/                                        destination
 *   /fr/marrakech/desert-agafay/                          theme
 *   /fr/marrakech/desert-agafay/diner-spectacle-quad/     experience
 *   /fr/marrakech/guide/agafay-ou-merzouga/               editorial
 *
 * A trailing slash on every path, applied consistently: with and without are
 * two URLs for one page, and the duplication splits ranking signals.
 */
export function buildPath(parts: UrlParts): string {
  const segments: string[] = [parts.locale];

  if (parts.destination) segments.push(parts.destination);

  if (parts.guide) {
    segments.push('guide', parts.guide);
  } else {
    if (parts.theme) segments.push(parts.theme);
    if (parts.experience) segments.push(parts.experience);
  }

  return `/${segments.join('/')}/`;
}

export function buildCanonical(siteUrl: string, parts: UrlParts): string {
  // Absolute, and never carrying query parameters: tracking parameters would
  // otherwise fragment one page into many canonicals.
  return new URL(buildPath(parts), siteUrl).toString();
}

export interface AlternateLink {
  hreflang: string;
  href: string;
}

/**
 * Reciprocal hreflang for every locale plus x-default.
 *
 * Reciprocity is not optional: a page declaring an alternate that does not
 * declare it back is ignored, and the whole cluster loses the signal.
 *
 * x-default points at French — the primary market, and the safest landing for
 * a visitor whose language is neither served.
 */
export function buildAlternates(siteUrl: string, parts: Omit<UrlParts, 'locale'>): AlternateLink[] {
  const alternates: AlternateLink[] = TRAVELLER_LOCALES.map((locale) => ({
    hreflang: locale,
    href: buildCanonical(siteUrl, { ...parts, locale }),
  }));

  alternates.push({
    hreflang: 'x-default',
    href: buildCanonical(siteUrl, { ...parts, locale: DEFAULT_LOCALE }),
  });

  return alternates;
}

// -----------------------------------------------------------------------------
// Sitemap
// -----------------------------------------------------------------------------

export interface SitemapEntry {
  path: string;
  lastModified?: Date;
  /** Alternates are emitted inline so the sitemap carries the language cluster. */
  alternates?: AlternateLink[];
}

/**
 * Only pages with real content belong here.
 *
 * A sitemap listing thin or duplicate pages tells a search engine the site is
 * padded — the opposite of the intended signal.
 */
export function buildSitemapXml(siteUrl: string, entries: SitemapEntry[]): string {
  const urls = entries
    .map((entry) => {
      const loc = new URL(entry.path, siteUrl).toString();
      const lastmod = entry.lastModified
        ? `\n    <lastmod>${entry.lastModified.toISOString().slice(0, 10)}</lastmod>`
        : '';
      const alternates = (entry.alternates ?? [])
        .map(
          (alternate) =>
            `\n    <xhtml:link rel="alternate" hreflang="${alternate.hreflang}" href="${alternate.href}"/>`,
        )
        .join('');

      return `  <url>\n    <loc>${loc}</loc>${lastmod}${alternates}\n  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>`;
}

// -----------------------------------------------------------------------------
// robots.txt
// -----------------------------------------------------------------------------

export interface RobotsOptions {
  siteUrl: string;
  /** Staging and preview environments must never be indexed. */
  allowIndexing: boolean;
}

export function buildRobotsTxt(options: RobotsOptions): string {
  if (!options.allowIndexing) {
    // A non-production deployment indexed alongside production competes with
    // it for the same queries and can outrank it.
    return 'User-agent: *\nDisallow: /\n';
  }

  return [
    'User-agent: *',
    'Allow: /',
    // Internal result pages are thin and near-duplicate; indexing them dilutes
    // the pages that actually deserve to rank.
    'Disallow: /api/',
    'Disallow: /*?',
    '',
    `Sitemap: ${new URL('/sitemap.xml', options.siteUrl).toString()}`,
    '',
  ].join('\n');
}
