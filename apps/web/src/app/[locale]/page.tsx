import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import {
  buildAlternates,
  buildCanonical,
  faqJsonLd,
  isTravellerLocale,
  serialiseJsonLd,
  type TravellerLocale,
} from '@aslivo/seo';
import { CITIES, messages, site } from '@/lib/site';
import { fetchCities, searchCatalog } from '@/lib/api';
import { homeCopy } from '@/lib/home-copy';
import { localDays, partySize, validDate } from '@/lib/home-search';
import { visitorIp } from '@/lib/visitor';
import { ExperienceCard } from '@/components/experience-card';
import { HomeSearch } from '@/components/home-search';
import { Guarantees } from '@/components/guarantees';
import { Icon } from '@/components/icon';

interface HomeProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const TITLES: Record<TravellerLocale, string> = {
  fr: 'Expériences et activités au Maroc',
  en: 'Experiences and activities in Morocco',
  es: 'Experiencias y actividades en Marruecos',
};

export async function generateMetadata({ params, searchParams }: HomeProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};
  const description = messages[locale]['tagline'];
  const canonical = buildCanonical(site.url, { locale });
  return {
    ...(Object.keys(await searchParams).length ? { robots: { index: false, follow: true } } : {}),
    title: TITLES[locale],
    description,
    alternates: {
      canonical,
      languages: Object.fromEntries(buildAlternates(site.url, {}).map((a) => [a.hreflang, a.href])),
    },
    openGraph: {
      title: site.name,
      description,
      url: canonical,
      siteName: site.name,
      locale,
      type: 'website',
      images: ['/photos/atlas.webp'],
    },
  };
}

const destinations = [
  ['Fès', 'fes'],
  ['Essaouira', 'port'],
  ['Rabat', 'cuisine'],
  ['Agafay', 'agafay'],
] as const;

const ideas = [
  ['Marrakech', 'ballon'],
  ['Taghazout', 'surf'],
  ['Safi', 'poterie'],
  ['Merzouga', 'erg'],
] as const;

export default async function HomePage({ params, searchParams }: HomeProps) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();
  const copy = homeCopy[locale];
  const query = await searchParams;
  const { today, tomorrow } = localDays(new Date());
  const requested = validDate(query['date']);
  const date = requested && requested >= today ? requested : tomorrow;
  const pax = partySize(query['pax']);
  const city = typeof query['city'] === 'string' ? query['city'].trim().slice(0, 80) : '';
  const ip = await visitorIp();
  const [results, places] = await Promise.all([
    searchCatalog({ lang: locale, city, date, pax, sort: 'DEPARTURE', perPage: 4, visitorIp: ip }),
    fetchCities(ip),
  ]);
  const cities = [
    ...new Set(
      [...CITIES, ...places.map((p) => p.city), ...destinations.map(([name]) => name), city].filter(
        Boolean,
      ),
    ),
  ].sort((a, b) => a.localeCompare(b, locale));
  const root = `/${locale}/`;
  const filters = new URLSearchParams({ date, pax: String(pax), sort: 'DEPARTURE' });
  if (city) filters.set('city', city);
  const title =
    date === tomorrow ? copy.available : date === today ? copy.upcoming : copy.activities;
  const cityName = (name: string) => (name === 'Fès' && locale !== 'fr' ? 'Fez' : name);
  const showIdeas = results.unavailable && !city && !requested;

  return (
    <>
      <main id="contenu" className="home">
        <section className="hero">
          <img className="heroimg" src="/photos/atlas.webp" alt="" fetchPriority="high" />
          <div className="wrap heroInner">
            <div className="headline">
              <div className="kicker">
                <i />
                {copy.kicker}
              </div>
              <h1>
                {copy.title[0]} <span>{copy.title[1]}</span>
              </h1>
              <p>{copy.lead}</p>
            </div>
            <HomeSearch
              key={JSON.stringify([city, date, pax])}
              {...{ locale, cities, city, date, pax, today, tomorrow }}
            />
            <Link className="caption" href={root + 'experiences/?query=Imlil'}>
              <Icon name="pin" size={16} /> Imlil, {copy.atlas}
              <Icon name="up" size={15} />
            </Link>
          </div>
        </section>
        <Guarantees locale={locale} />
        <section className="wrap shelf" id="results" aria-labelledby="results-title">
          <div className="sectionline">
            <div>
              <h2 id="results-title">
                {showIdeas ? copy.ideas : results.items.length ? title : copy.results}
                {city && ' · ' + cityName(city)}
              </h2>
              {requested && (
                <p className="search-summary">
                  {new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
                    new Date(date),
                  )}{' '}
                  · {pax} {pax === 1 ? copy.person : copy.people}
                </p>
              )}
            </div>
            <Link className="textlink" href={root + 'experiences/?' + filters}>
              {copy.allResults}
              <Icon name="right" size={19} />
            </Link>
          </div>
          {showIdeas ? (
            <>
              <ul className="cards">
                {ideas.map(([name, photo], index) => (
                  <li className="card" key={name}>
                    <div className="picture">
                      <img src={'/photos/' + photo + '.webp'} loading="lazy" alt="" />
                    </div>
                    <div className="card-meta">{name}</div>
                    <h3>{copy.ideasTitles[index]}</h3>
                  </li>
                ))}
              </ul>
              <p className="search-summary">{copy.unavailable}</p>
            </>
          ) : results.items.length ? (
            <ul className="cards">
              {results.items.map((card) => (
                <ExperienceCard key={card.slug} {...{ card, locale, date, pax }} compact />
              ))}
            </ul>
          ) : (
            <div className="empty">
              <h3>{results.unavailable ? copy.unavailable : copy.empty}</h3>
              {!results.unavailable && <p>{copy.hint}</p>}
              <a href="#search" className="outline">
                {copy.change}
              </a>
              <Link href={root} className="primary">
                {copy.reset}
              </Link>
            </div>
          )}
        </section>
        <section id="villes" className="wrap regions">
          <div className="sectionline">
            <h2>{copy.explore}</h2>
            <Link className="textlink" href={root + 'destinations/'}>
              {copy.allDestinations}
              <Icon name="right" size={19} />
            </Link>
          </div>
          <div className="grid">
            {destinations.map(([name, photo]) => (
              <Link
                className="tile"
                href={root + '?city=' + encodeURIComponent(name) + '#results'}
                key={name}
              >
                <div className="picture">
                  <img src={'/photos/' + photo + '.webp'} loading="lazy" alt="" />
                </div>
                <div className="destination">
                  {cityName(name)}
                  <Icon name="up" size={19} />
                </div>
              </Link>
            ))}
          </div>
        </section>
        <section className="how" id="how">
          <div className="wrap split">
            <img src="/photos/medina.webp" loading="lazy" alt="" />
            <div>
              <div className="kicker">
                <i />
                {copy.how}
              </div>
              <h2>
                {copy.stepsTitle[0]}
                <br />
                {copy.stepsTitle[1]}
              </h2>
              <ol>
                <li>{copy.choose}</li>
                <li>{copy.verify}</li>
                <li>{copy.show}</li>
              </ol>
              <Link className="textlink" href={root + 'retrouver/'}>
                {copy.bookings}
                <Icon name="right" size={19} />
              </Link>
            </div>
          </div>
        </section>
        <section className="wrap faq" id="faq">
          <h2>{copy.faqTitle}</h2>
          <div>
            {copy.faq.map(({ question, answer }) => (
              <details key={question}>
                <summary>
                  {question}
                  <Icon name="plus" />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd(faqJsonLd(copy.faq)) }}
      />
    </>
  );
}
