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
import { fetchEditorialPage, searchCatalog } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { ExperienceCard } from '@/components/experience-card';
import { EDITORIAL_COPY, EditorialBody } from '@/components/editorial-body';
import {
  CatalogueFilters,
  filterParams,
  hasActiveFilters,
  readFilters,
} from '@/components/catalogue-filters';

/**
 * One theme (EF-143).
 *
 * The same shape as a destination page, filtering on the category rather than
 * the city — and the city stays a live filter here, because "cooking, in
 * Essaouira" is a question this page can answer while "Marrakech, in
 * Essaouira" is not one the destination page can.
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

  const page = await fetchEditorialPage('themes', slug, locale, await visitorIp());
  if (!page) return {};

  const parts = { destination: 'themes', theme: slug } as const;
  const filters = readFilters(await searchParams);

  return {
    title: page.title,
    description: page.summary,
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

export default async function ThemePage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, slug } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const forFor = await visitorIp();
  const page = await fetchEditorialPage('themes', slug, locale, forFor);
  if (!page) notFound();

  const copy = EDITORIAL_COPY[locale];
  const query = await searchParams;

  // The category is the page; the city stays the reader's to choose.
  const filters = { ...readFilters(query), categorySlug: page.filterValue };
  const pageNumber = Number(typeof query['page'] === 'string' ? query['page'] : '1') || 1;
  const base = `/${locale}/themes/${slug}/`;

  const results = await searchCatalog({
    lang: locale,
    page: pageNumber,
    ...filters,
    ...(forFor ? { visitorIp: forFor } : {}),
  });

  const lastPage = Math.max(1, Math.ceil(results.total / results.perPage));

  const pageHref = (target: number): string => {
    const search = filterParams(filters, true);
    search.set('page', String(target));
    return `${base}?${search}`;
  };

  const breadcrumb = breadcrumbJsonLd([
    { name: site.name, url: buildCanonical(site.url, { locale }) },
    {
      name: copy['themesTitle'] as string,
      url: buildCanonical(site.url, { locale, destination: 'themes' }),
    },
    {
      name: page.title,
      url: buildCanonical(site.url, { locale, destination: 'themes', theme: slug }),
    },
  ]);

  return (
    <main id="contenu" className="wide">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd(breadcrumb) }}
      />

      <nav aria-label={copy['backToThemes']} className="breadcrumb">
        <Link href={`/${locale}/themes/`}>← {copy['backToThemes']}</Link>
      </nav>

      <article className="editorial">
        <h1>{page.title}</h1>
        <EditorialBody body={page.body} />
      </article>

      <section aria-labelledby="experiences-heading">
        <h2 id="experiences-heading">{copy['experiencesHere']}</h2>

        {/*
          The category is fixed by the page, so it is not offered as a control —
          an empty list of categories renders no category field at all.
        */}
        <CatalogueFilters locale={locale} action={base} values={filters} categories={[]} />

        <p aria-live="polite" className="results-count">
          {results.total} {copy['results']}
        </p>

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
