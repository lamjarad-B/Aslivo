import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { CITIES, messages, site } from '@/lib/site';
import { fetchCategories, searchCatalog } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { ExperienceCard } from '@/components/experience-card';
import { CatalogueViewToggle } from '@/components/catalogue-view-toggle';
import { NearbyBand } from '@/components/nearby-band';
import {
  CatalogueFilters,
  filterParams,
  hasActiveFilters,
  readFilters,
} from '@/components/catalogue-filters';

/**
 * The catalogue.
 *
 * A server component with no client JavaScript. Search is the first acquisition
 * channel and this is the page it lands on: everything a crawler needs is in
 * the HTML, and the filters are a GET form, so every result set is a URL
 * somebody can share and a crawler can follow.
 */

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    title: 'Expériences au Maroc',
    intro: 'Des expériences vérifiées, au prix affiché, chez des opérateurs agréés.',
    empty: 'Aucune expérience ne correspond pour l’instant.',
    from: 'À partir de',
    perPerson: 'par personne',
    forGroup: 'pour le groupe',
    reviews: 'avis',
    noReviews: 'Pas encore d’avis',
    results: 'résultats',
    previous: 'Page précédente',
    next: 'Page suivante',
    filters: 'Villes',
    all: 'Toutes',
  },
  en: {
    title: 'Experiences in Morocco',
    intro: 'Vetted experiences, at the price shown, from licensed operators.',
    empty: 'Nothing matches yet.',
    from: 'From',
    perPerson: 'per person',
    forGroup: 'for the group',
    reviews: 'reviews',
    noReviews: 'No reviews yet',
    results: 'results',
    previous: 'Previous page',
    next: 'Next page',
    filters: 'Cities',
    all: 'All',
  },
  es: {
    title: 'Experiencias en Marruecos',
    intro: 'Experiencias verificadas, al precio indicado, con operadores autorizados.',
    empty: 'Todavía no hay resultados.',
    from: 'Desde',
    perPerson: 'por persona',
    forGroup: 'por grupo',
    reviews: 'opiniones',
    noReviews: 'Aún sin opiniones',
    results: 'resultados',
    previous: 'Página anterior',
    next: 'Página siguiente',
    filters: 'Ciudades',
    all: 'Todas',
  },
};

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const filters = readFilters(await searchParams);

  return {
    title: COPY[locale]['title'],
    description: COPY[locale]['intro'],
    /*
      A filtered result set is deliberately kept out of the index while its
      links stay followable. Six filters combine into thousands of near-identical
      pages, and a search engine shown all of them concludes the site is padded
      — the exact opposite of the signal these pages exist to send. The
      canonical points every one of them back at the unfiltered catalogue.
    */
    ...(hasActiveFilters(filters) ? { robots: { index: false, follow: true } } : {}),
    alternates: {
      canonical: buildCanonical(site.url, { locale, destination: 'experiences' }),
      languages: Object.fromEntries(
        buildAlternates(site.url, { destination: 'experiences' }).map((a) => [a.hreflang, a.href]),
      ),
    },
  };
}

export default async function CatalogPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const query = await searchParams;
  const copy = COPY[locale];
  const ui = messages[locale];

  const filters = readFilters(query);
  const city = filters.city;
  const page = Number(typeof query['page'] === 'string' ? query['page'] : '1') || 1;

  // The reader's address travels with the call, so the API budgets people
  // rather than budgeting this container once for everyone.
  const forFor = await visitorIp();

  // Both reads at once. The categories are a separate resource cached for an
  // hour, and awaiting them in sequence would add its latency to every
  // catalogue render for no reason.
  const [results, categories] = await Promise.all([
    searchCatalog({
      lang: locale,
      page,
      ...filters,
      ...(forFor ? { visitorIp: forFor } : {}),
    }),
    fetchCategories(locale, forFor),
  ]);

  const lastPage = Math.max(1, Math.ceil(results.total / results.perPage));
  const base = `/${locale}/experiences/`;

  const pageHref = (target: number): string => {
    const params = filterParams(filters, true);
    params.set('page', String(target));
    return `${base}?${params}`;
  };

  const cityHref = (name?: string): string => {
    const params = filterParams({ ...filters, ...(name ? { city: name } : {}) }, Boolean(name));
    const suffix = params.toString();
    return suffix ? `${base}?${suffix}` : base;
  };

  return (
    <>
      <main id="contenu" className="wide">
        <div className="section-head">
          <div>
            <h1>{copy['title']}</h1>
            <p className="muted">{copy['intro']}</p>
          </div>
        </div>

        {/*
          Cities stay links rather than joining the form. Each is a page the SEO
          plan publishes and expects a crawler to follow; a city buried in a
          form control is a page that only exists once somebody submits.
        */}
        <nav aria-label={copy['filters']} className="filters">
          <ul>
            <li>
              <Link href={cityHref()} {...(!city ? { 'aria-current': 'page' as const } : {})}>
                {copy['all']}
              </Link>
            </li>
            {CITIES.map((name) => (
              <li key={name}>
                <Link
                  href={cityHref(name)}
                  {...(city === name ? { 'aria-current': 'page' as const } : {})}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <CatalogueFilters locale={locale} action={base} values={filters} categories={categories} />

        {/*
          Announced politely, so a screen-reader user who changes the filter
          hears how many results came back rather than having to hunt for the
          count (WCAG 4.1.3).
        */}
        <p aria-live="polite" className="results-count">
          {results.total} {copy['results']}
        </p>

        {/*
          Only once a city is chosen, and that is the whole condition: "near
          your accommodation" needs somewhere to open the map, and a reader
          browsing the whole country has not said where they are staying. The
          band on an unfiltered catalogue would centre on a city picked by a
          fallback, which is a guess dressed as an answer.
        */}
        {city ? (
          <NearbyBand
            // The public URL, not the internal one: this is the only call on
            // the page a browser makes for itself.
            apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
            lang={locale}
            city={city}
          />
        ) : null}

        {results.items.length === 0 ? (
          <div className="notice">
            <h2>{ui['emptyTitle']}</h2>
            <p>{ui['emptyBody']}</p>
            <p>
              <Link href={base} className="btn btn-secondary">
                {copy['all']}
              </Link>
            </p>
          </div>
        ) : (
          <CatalogueViewToggle
            apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
            lang={locale}
            city={city}
          >
            <ul className="cards">
              {results.items.map((card, index) => (
                <ExperienceCard
                  key={card.slug}
                  card={card}
                  pax={filters.pax ?? 2}
                  date={filters.date ?? ''}
                  locale={locale}
                  // Only the first card is above the fold. Eager-loading the grid
                  // downloads a screenful of photographs nobody has reached.
                  priority={index === 0}
                />
              ))}
            </ul>
          </CatalogueViewToggle>
        )}

        {lastPage > 1 ? (
          <nav aria-label={copy['results']} className="pager">
            {page > 1 ? <Link href={pageHref(page - 1)}>← {copy['previous']}</Link> : null}
            {page < lastPage ? <Link href={pageHref(page + 1)}>{copy['next']} →</Link> : null}
          </nav>
        ) : null}
      </main>
    </>
  );
}
