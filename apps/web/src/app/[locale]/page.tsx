import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import type { TravellerLocale } from '@aslivo/seo';
import { CITIES, messages, site } from '@/lib/site';
import { searchCatalog } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { ExperienceCard } from '@/components/experience-card';

/** One written title per served locale. */
const TITLES: Record<TravellerLocale, string> = {
  fr: 'Expériences et activités au Maroc',
  en: 'Experiences and activities in Morocco',
  es: 'Experiencias y actividades en Marruecos',
};

/**
 * Home page.
 *
 * A server component with no client JavaScript. Search is the first
 * acquisition channel, and a page that needs JavaScript to show its content is
 * a page with no organic traffic.
 *
 * The search control is a plain `<form method="get">` pointing at the
 * catalogue. That is not a limitation to work around later: it means the
 * results have a real URL that can be linked, shared and indexed, and that the
 * form works before — and without — any script.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = messages[locale];

  return {
    // Written per locale, never generated from a template. A title assembled by
    // machine reads like one, and it is the first thing a searcher sees. Held
    // in a total record so a new locale cannot silently inherit another's.
    title: TITLES[locale],
    description: copy['tagline'],
    // `alternates` is replaced wholesale by the deepest segment that declares
    // it, not merged — so the language cluster must be restated here or the
    // hreflang tags silently disappear from the rendered page.
    alternates: {
      canonical: buildCanonical(site.url, { locale }),
      languages: Object.fromEntries(
        buildAlternates(site.url, {}).map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
    openGraph: {
      title: site.name,
      description: copy['tagline'],
      url: buildCanonical(site.url, { locale }),
      siteName: site.name,
      locale,
      type: 'website',
    },
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = messages[locale];

  const featured = await searchCatalog({ lang: locale, page: 1, visitorIp: await visitorIp() });
  const cards = featured.items.slice(0, 8);

  // The first listing *that has a photograph*, not simply the first listing.
  //
  // Taking cards[0] blindly leaves the hero blank whenever the alphabetically
  // first experience happens to have no image — a page that looks broken
  // because of an ordering coincidence. Nothing is invented either way: with no
  // photograph anywhere, the hero is the petrol ground, which is the honest
  // picture of an empty catalogue.
  const heroCard = cards.find((card) => card.imageUrl) ?? null;
  const heroPhoto = heroCard?.imageUrl ?? null;
  const heroSources = heroCard?.imageSources ?? [];

  return (
    <>
      <section className="hero">
        {heroPhoto ? (
          <>
            <picture>
              {heroSources.map((source) => (
                <source
                  key={source.format}
                  type={source.format}
                  srcSet={source.srcset}
                  sizes="100vw"
                />
              ))}
              {/*
                Decorative: the headline beside it already says what the page
                is. Describing a photograph that changes with the catalogue
                would put a caption on the page that stops being true.
              */}
              <img src={heroPhoto} alt="" className="hero-photo" fetchPriority="high" />
            </picture>
            <div className="hero-scrim" />
          </>
        ) : null}

        <div className="hero-inner">
          <div className="hero-copy">
            <h1>{copy['heroTitle']}</h1>
            <p>{copy['heroLead']}</p>
          </div>

          {/*
            GET, not POST: the result is a page, and a page must have an
            address. A POST search returns something nobody can bookmark, share
            or index — on the one channel the plan depends on most.
          */}
          <form className="search-card" action={`/${locale}/experiences/`} method="get">
            <p className="field">
              <label htmlFor="city">{copy['searchWhere']}</label>
              <select id="city" name="city" defaultValue="">
                <option value="">{copy['searchWhereAny']}</option>
                {CITIES.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </p>

            <p className="field">
              <label htmlFor="pax">{copy['searchWho']}</label>
              <select id="pax" name="pax" defaultValue="2">
                {[1, 2, 3, 4, 5, 6, 8, 10].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </p>

            <p className="field" style={{ flex: '0 0 auto' }}>
              <button type="submit" className="btn">
                {copy['searchSubmit']}
              </button>
            </p>
          </form>
        </div>
      </section>

      <main id="contenu" className="wide">
        {cards.length > 0 ? (
          <section className="section" aria-labelledby="featured">
            <div className="section-head">
              <div>
                <h2 id="featured">{copy['featuredTitle']}</h2>
                <p className="muted">{copy['featuredLead']}</p>
              </div>
              <Link href={`/${locale}/experiences/`}>{copy['seeAll']} →</Link>
            </div>

            <ul className="cards">
              {cards.map((card, index) => (
                <ExperienceCard
                  key={card.slug}
                  card={card}
                  locale={locale}
                  // Only the first. Eager-loading the whole grid downloads
                  // eight photographs nobody has scrolled to yet.
                  priority={index === 0}
                />
              ))}
            </ul>
          </section>
        ) : null}

        <section className="section" id="villes" aria-labelledby="cities">
          <div className="section-head">
            <div>
              <h2 id="cities">{copy['citiesTitle']}</h2>
              <p className="muted">{copy['citiesLead']}</p>
            </div>
          </div>

          {/*
            Real links with real query strings, not a script-driven filter.
            These are the pages the SEO plan publishes in month four for a
            month-six opening, and a filter that only exists after hydration is
            a page no crawler ever reaches.
          */}
          <nav className="filters" aria-label={copy['citiesTitle']}>
            <ul>
              {CITIES.map((city) => (
                <li key={city}>
                  <Link href={`/${locale}/experiences/?city=${encodeURIComponent(city)}`}>
                    {city}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </section>

        <section className="section" aria-labelledby="why">
          <h2 id="why">{copy['whyTitle']}</h2>

          <ul className="cards">
            {(
              [
                ['why1Title', 'why1Body'],
                ['why2Title', 'why2Body'],
                ['why3Title', 'why3Body'],
              ] as const
            ).map(([title, body]) => (
              <li key={title} className="card">
                <article>
                  <div className="card-body">
                    <h3>{copy[title]}</h3>
                    <p className="meta">{copy[body]}</p>
                  </div>
                </article>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
