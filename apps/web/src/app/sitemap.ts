import type { MetadataRoute } from 'next';
import { TRAVELLER_LOCALES, buildAlternates, buildCanonical, type UrlParts } from '@aslivo/seo';
import { site } from '@/lib/site';
import { fetchEditorialIndex, searchCatalog } from '@/lib/api';

/**
 * Only pages with real content are listed.
 *
 * Padding a sitemap with thin or near-duplicate pages tells a search engine the
 * site is inflated — the opposite of the intended signal. So no filtered
 * catalogue URLs appear here at all: they are `noindex, follow` on the page
 * itself, and listing them would contradict that in the one file a crawler
 * reads as a declaration of what matters.
 *
 * Every entry carries its full hreflang cluster. A cluster that is not
 * reciprocal is ignored entirely, so each language's URL must name all three.
 */

/** One entry, in every served language, with the cluster attached. */
function entry(parts: Omit<UrlParts, 'locale'>, priority: number): MetadataRoute.Sitemap {
  const cluster = buildAlternates(site.url, parts).filter(
    (alternate) => alternate.hreflang !== 'x-default',
  );

  return TRAVELLER_LOCALES.map((locale) => ({
    url: buildCanonical(site.url, { ...parts, locale }),
    lastModified: new Date(),
    priority,
    alternates: {
      languages: Object.fromEntries(
        cluster.map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
  }));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // French only for the listings themselves. The slug is the same in every
  // language — a slug that changed with the locale would be a different page
  // per language rather than one page in three — so fetching all three would
  // be three round trips for one list.
  const [destinations, themes, experiences] = await Promise.all([
    fetchEditorialIndex('destinations', 'fr'),
    fetchEditorialIndex('themes', 'fr'),
    catalogueSlugs(),
  ]);

  return [
    ...entry({}, 1),
    ...entry({ destination: 'experiences' }, 0.9),
    ...entry({ destination: 'destinations' }, 0.8),
    ...entry({ destination: 'themes' }, 0.8),
    // Listed, deliberately, unlike everything else that touches a booking. It
    // carries nothing personal — it is a form — and a right somebody cannot
    // find is a right they do not have (ENF-09).
    ...entry({ destination: 'donnees' }, 0.3),
    // The terms every traveller accepts before paying: as findable as the rights page.
    ...entry({ destination: 'conditions' }, 0.3),
    ...destinations.flatMap((page) =>
      entry({ destination: 'destinations', theme: page.slug }, 0.7),
    ),
    ...themes.flatMap((page) => entry({ destination: 'themes', theme: page.slug }, 0.7)),
    ...experiences.flatMap((slug) => entry({ destination: 'experiences', experience: slug }, 0.6)),
  ];
}

/**
 * Every bookable listing, paged through the public catalogue.
 *
 * Capped, and deliberately so. A sitemap file may hold fifty thousand URLs and
 * this multiplies each by three languages; running out of that budget silently
 * would be worse than stopping at a number somebody chose. Past it the answer
 * is a sitemap index, which is a change to make when the catalogue is that
 * size and not before.
 */
async function catalogueSlugs(): Promise<string[]> {
  const slugs: string[] = [];
  const perPage = 48;

  for (let page = 1; page <= 40; page += 1) {
    const results = await searchCatalog({ lang: 'fr', page, perPage });

    slugs.push(...results.items.map((item) => item.slug));

    if (results.items.length < perPage) break;
  }

  return slugs;
}
