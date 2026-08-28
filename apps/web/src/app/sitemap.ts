import type { MetadataRoute } from 'next';
import { TRAVELLER_LOCALES, buildAlternates, buildCanonical } from '@aslivo/seo';
import { site } from '@/lib/site';

/**
 * Only pages with real content are listed.
 *
 * Padding a sitemap with thin or near-duplicate pages tells a search engine the
 * site is inflated — the opposite of the intended signal. Destination, theme
 * and experience pages join this list in the phases that create them.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const alternates = buildAlternates(site.url, {});

  return TRAVELLER_LOCALES.map((locale) => ({
    url: buildCanonical(site.url, { locale }),
    lastModified: new Date(),
    alternates: {
      languages: Object.fromEntries(
        alternates
          .filter((alternate) => alternate.hreflang !== 'x-default')
          .map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
  }));
}
