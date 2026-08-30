import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import { formatDuration, formatMoney, searchCatalog } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { CatalogueImage } from '@/components/catalogue-image';

/**
 * The catalogue.
 *
 * A server component with no client JavaScript. Search is the first acquisition
 * channel and this is the page it lands on: everything a crawler needs is in
 * the HTML, and the filters are links rather than a form, so every result set
 * is a URL somebody can share and a crawler can follow.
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

/** The destinations the catalogue is built around. */
const CITIES = ['Marrakech', 'Agadir', 'Fès', 'Tanger', 'Essaouira', 'Chefchaouen'];

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  return {
    title: COPY[locale]['title'],
    description: COPY[locale]['intro'],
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

  const city = typeof query['city'] === 'string' ? query['city'] : undefined;
  const page = Number(typeof query['page'] === 'string' ? query['page'] : '1') || 1;

  // The reader's address travels with the call, so the API budgets people
  // rather than budgeting this container once for everyone.
  const forFor = await visitorIp();

  const results = await searchCatalog({
    lang: locale,
    page,
    ...(city ? { city } : {}),
    ...(forFor ? { visitorIp: forFor } : {}),
  });
  const lastPage = Math.max(1, Math.ceil(results.total / results.perPage));

  const pageHref = (target: number): string =>
    `/${locale}/experiences/?${new URLSearchParams({
      ...(city ? { city } : {}),
      page: String(target),
    })}`;

  return (
    <>
      <a href="#contenu" className="skip-link">
        {ui['skipToContent']}
      </a>

      <main id="contenu">
        <h1>{copy['title']}</h1>
        <p>{copy['intro']}</p>

        {/*
          Filters as links, not a form. Each city is a URL a crawler can follow
          and a reader can share, and the whole page works with no JavaScript.
        */}
        <nav aria-label={copy['filters']} className="filters">
          <ul>
            <li>
              <Link
                href={`/${locale}/experiences/`}
                {...(!city ? { 'aria-current': 'page' as const } : {})}
              >
                {copy['all']}
              </Link>
            </li>
            {CITIES.map((name) => (
              <li key={name}>
                <Link
                  href={`/${locale}/experiences/?city=${encodeURIComponent(name)}`}
                  {...(city === name ? { 'aria-current': 'page' as const } : {})}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/*
          Announced politely, so a screen-reader user who changes the filter
          hears how many results came back rather than having to hunt for the
          count (WCAG 4.1.3).
        */}
        <p aria-live="polite" className="results-count">
          {results.total} {copy['results']}
        </p>

        {results.items.length === 0 ? (
          <p>{copy['empty']}</p>
        ) : (
          <ul className="cards">
            {results.items.map((card) => (
              <li key={card.slug} className="card">
                <article>
                  <Link href={`/${locale}/experiences/${card.slug}/`}>
                    {/*
                      `sizes` describes this grid, and it has to: the browser
                      chooses its rendition from this attribute before any
                      stylesheet is applied.

                      `main` is 42 rem wide with 1.5 rem of padding, and the
                      grid is `minmax(16rem, 1fr)` — so above about 43 rem there
                      are two tracks of roughly 19 rem each, and below it one
                      track spanning the content column.
                    */}
                    {card.imageUrl ? (
                      <CatalogueImage
                        src={card.imageUrl}
                        alt={card.imageAlt ?? ''}
                        sources={card.imageSources}
                        width={640}
                        height={360}
                        sizes="(min-width: 43rem) 19rem, calc(100vw - 3rem)"
                        loading="lazy"
                      />
                    ) : null}

                    <h2>{card.title}</h2>
                  </Link>

                  <p className="meta">
                    {card.city} · {formatDuration(card.durationMinutes, locale)}
                  </p>

                  <p>{card.summary}</p>

                  <p className="price">
                    {copy['from']} <strong>{formatMoney(card.fromPriceCents, locale)}</strong>{' '}
                    {card.priceBasis === 'PER_GROUP' ? copy['forGroup'] : copy['perPerson']}
                  </p>

                  {/*
                    A rating only where reviews exist. A placeholder score is
                    markup that does not match the page, and search engines act
                    on that.
                  */}
                  {card.ratingCount > 0 ? (
                    <p className="rating">
                      {card.ratingAverage?.toFixed(1)} / 5 — {card.ratingCount} {copy['reviews']}
                    </p>
                  ) : (
                    <p className="rating muted">{copy['noReviews']}</p>
                  )}
                </article>
              </li>
            ))}
          </ul>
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
