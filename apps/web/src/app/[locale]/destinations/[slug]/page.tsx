import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import {
  breadcrumbJsonLd,
  buildAlternates,
  buildCanonical,
  isTravellerLocale,
  serialiseJsonLd,
} from '@aslivo/seo';
import { site } from '@/lib/site';
import { fetchCategories, fetchEditorialPage, searchCatalog } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { ExperienceCard } from '@/components/experience-card';
import { EDITORIAL_COPY, EditorialBody } from '@/components/editorial-body';
import { NearbyBand } from '@/components/nearby-band';
import {
  CatalogueFilters,
  filterParams,
  hasActiveFilters,
  readFilters,
} from '@/components/catalogue-filters';

/**
 * One destination (EF-143).
 *
 * Editorial copy above, and the live catalogue for that city below. The page
 * filters the catalogue itself rather than holding a chosen list of
 * experiences: a fixed selection goes stale the moment an operator pauses a
 * listing, and nobody would notice until a reader clicked through to a 404.
 *
 * The filter value is the city, held on the editorial record. So renaming a
 * page's title never breaks what it shows, and pointing a page at a different
 * city is an edit in the back office rather than a deployment.
 */

interface Params {
  locale: string;
  slug: string;
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isTravellerLocale(locale)) return {};

  const page = await fetchEditorialPage('destinations', slug, locale, await visitorIp());
  if (!page) return {};

  const parts = { destination: 'destinations', theme: slug } as const;
  const filters = readFilters(await searchParams);

  return {
    title: page.title,
    description: page.summary,
    // As on the catalogue: a filtered view of this page is one of thousands of
    // combinations, and only the clean URL belongs in an index.
    ...(hasActiveFilters(filters) ? { robots: { index: false, follow: true } } : {}),
    alternates: {
      canonical: buildCanonical(site.url, { locale, ...parts }),
      languages: Object.fromEntries(
        buildAlternates(site.url, parts).map((a) => [a.hreflang, a.href]),
      ),
    },
    openGraph: {
      title: page.title,
      description: page.summary,
      url: buildCanonical(site.url, { locale, ...parts }),
      type: 'article',
    },
  };
}

export default async function DestinationPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, slug } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const forFor = await visitorIp();
  const page = await fetchEditorialPage('destinations', slug, locale, forFor);

  // A draft and a slug that never existed are both a 404 here, exactly as the
  // API answers them: distinguishing the two would let anybody enumerate the
  // pages the company has written but not published.
  if (!page) notFound();

  const copy = EDITORIAL_COPY[locale];
  const query = await searchParams;

  // The city comes from the editorial record, never from the URL. A reader who
  // edits `?city=` in the address bar is asking a different question, and this
  // page answers only its own.
  const filters = { ...readFilters(query), city: page.filterValue };
  const pageNumber = Number(typeof query['page'] === 'string' ? query['page'] : '1') || 1;
  const base = `/${locale}/destinations/${slug}/`;

  const [results, categories] = await Promise.all([
    searchCatalog({
      lang: locale,
      page: pageNumber,
      ...filters,
      ...(forFor ? { visitorIp: forFor } : {}),
    }),
    fetchCategories(locale, forFor),
  ]);

  const lastPage = Math.max(1, Math.ceil(results.total / results.perPage));

  const pageHref = (target: number): string => {
    const search = filterParams(filters, false);
    search.set('page', String(target));
    return `${base}?${search}`;
  };

  const breadcrumb = breadcrumbJsonLd([
    { name: site.name, url: buildCanonical(site.url, { locale }) },
    {
      name: copy['destinationsTitle'] as string,
      url: buildCanonical(site.url, { locale, destination: 'destinations' }),
    },
    {
      name: page.title,
      url: buildCanonical(site.url, { locale, destination: 'destinations', theme: slug }),
    },
  ]);

  return (
    <main id="contenu" className="wide">
      <script
        type="application/ld+json"
        // Serialised from an object this page built, never from anything a
        // reader supplied.
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd(breadcrumb) }}
      />

      <nav aria-label={copy['backToIndex']} className="breadcrumb">
        <Link href={`/${locale}/destinations/`}>← {copy['backToIndex']}</Link>
      </nav>

      <article className="editorial">
        <h1>{page.title}</h1>
        <EditorialBody body={page.body} />
      </article>

      <section aria-labelledby="experiences-heading">
        <h2 id="experiences-heading">
          {copy['experiencesHere']} · {page.filterValue}
        </h2>

        <CatalogueFilters
          locale={locale}
          action={base}
          values={filters}
          categories={categories}
          cityLocked
        />

        <p aria-live="polite" className="results-count">
          {results.total} {copy['results']}
        </p>

        {/*
          Between the count and the grid, which is where the question arises: a
          reader who has just seen "512 results" is looking for a way to cut
          them down, and "near my hotel" is the cut they already have in mind.

          The public URL, not the internal one. This is the only call on the
          page a browser makes for itself, so it needs the host a browser can
          actually reach.
        */}
        <NearbyBand
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          lang={locale}
          city={page.filterValue}
        />

        {results.items.length === 0 ? (
          <div className="notice">
            <p>{copy['experiencesHereNone']}</p>
            <p>
              <Link href={`/${locale}/experiences/`} className="btn btn-secondary">
                {copy['seeAll']}
              </Link>
            </p>
          </div>
        ) : (
          <ul className="cards">
            {results.items.map((card, index) => (
              <ExperienceCard key={card.slug} card={card} locale={locale} priority={index === 0} />
            ))}
          </ul>
        )}

        {lastPage > 1 ? (
          <nav aria-label={copy['results']} className="pager">
            {pageNumber > 1 ? <Link href={pageHref(pageNumber - 1)}>←</Link> : null}
            {pageNumber < lastPage ? <Link href={pageHref(pageNumber + 1)}>→</Link> : null}
          </nav>
        ) : null}
      </section>
    </main>
  );
}
