import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import {
  buildAlternates,
  buildCanonical,
  faqJsonLd,
  isTravellerLocale,
  serialiseJsonLd,
} from '@aslivo/seo';
import type { TravellerLocale } from '@aslivo/seo';
import { CITIES, messages, site } from '@/lib/site';
import type { CatalogCard } from '@/lib/api';
import {
  fetchActivity,
  fetchCategories,
  fetchCities,
  fetchEditorialIndex,
  searchCatalog,
} from '@/lib/api';
import { CatalogueImage } from '@/components/catalogue-image';
import { visitorIp } from '@/lib/visitor';
import { ExperienceCard } from '@/components/experience-card';
import { ShelfArrows } from '@/components/shelf-arrows';
import { Guarantees } from '@/components/guarantees';
import { NearbyBand } from '@/components/nearby-band';

/** One written title per served locale. */
const TITLES: Record<TravellerLocale, string> = {
  fr: 'Expériences et activités au Maroc',
  en: 'Experiences and activities in Morocco',
  es: 'Experiencias y actividades en Marruecos',
};

/** The three shelves, in the order the day runs. */
const SHELF_TITLE = {
  morning: 'shelfMorning',
  afternoon: 'shelfAfternoon',
  tomorrow: 'shelfTomorrow',
} as const;

/** What each window actually covers, said beside its heading. */
const SHELF_WINDOW = {
  morning: 'whenMorning',
  afternoon: 'whenAfternoon',
  tomorrow: 'whenTomorrow',
} as const;

/**
 * The calendar day and the hour of an instant, in Moroccan local time.
 *
 * Every comparison below is made in that clock rather than the server's:
 * "this afternoon" for a reader in Madrid still has to mean this afternoon in
 * Agafay, and a container running in UTC would put a 23:30 departure on
 * tomorrow's shelf.
 */
function casablanca(date: Date): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';

  return {
    day: `${value('year')}-${value('month')}-${value('day')}`,
    hour: Number(value('hour')),
  };
}

/**
 * Which shelf a departure belongs on, or none.
 *
 * A traveller already in Marrakech is not browsing a theme, they are asking
 * what leaves before they get hungry — which is why the home page groups by
 * hour. Anything further out than tomorrow falls through to the grid below,
 * and so does a slot that has already gone: the API sorts by departure, but
 * an 08:00 slot read at five in the afternoon is not "this morning", it is
 * over.
 */
function shelfFor(iso: string, now: Date): 'morning' | 'afternoon' | 'tomorrow' | null {
  const today = casablanca(now);
  const departure = casablanca(new Date(iso));

  if (departure.day === today.day) {
    if (departure.hour < today.hour) return null;
    return departure.hour < 12 ? 'morning' : 'afternoon';
  }

  const tomorrow = casablanca(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  return departure.day === tomorrow.day ? 'tomorrow' : null;
}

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
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = messages[locale];

  /*
   * The city-scoped home page is followable but not indexable.
   *
   * Nine variants of one page, each a subset of it, is exactly the duplication
   * that makes a search engine conclude a site is padded — and the city pages
   * meant for the index are the destination pages, which are written rather
   * than filtered. The canonical below already points every variant back at the
   * plain home page.
   */
  const scoped = typeof (await searchParams)['city'] === 'string';

  return {
    ...(scoped ? { robots: { index: false, follow: true } } : {}),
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

export default async function HomePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = messages[locale];

  /*
   * The chosen city, matched against the fixed list rather than trusted.
   *
   * Everything below turns on it: the headline, the shelves, the grid and
   * whether there is a theme rail at all. Anything that is not one of the nine
   * departure cities is treated as no city, so a hand-typed parameter widens
   * the page rather than emptying it.
   */
  const query = await searchParams;
  const asked = typeof query['city'] === 'string' ? query['city'] : undefined;
  const city = CITIES.find((known) => known.toLowerCase() === asked?.toLowerCase());

  const forFor = await visitorIp();

  /*
   * Five reads at once.
   *
   * The themes, the cities, the guides and the week's booking count are separate resources
   * cached for the hour, and awaiting them in sequence would stack their
   * latency onto every home render. The themes are only asked for once a city
   * is chosen — that rail does not exist before then, so neither does the call.
   */
  const [featured, categories, cities, guides, activity] = await Promise.all([
    searchCatalog({
      lang: locale,
      page: 1,
      perPage: 24,
      // Sorted by departure, because the shelves below are cut by hour. A
      // recommendation order would scatter this morning's departures across
      // three screens and leave the shelves half empty.
      sort: 'DEPARTURE',
      ...(city ? { city } : {}),
      visitorIp: forFor,
    }),
    city ? fetchCategories(locale, forFor, city) : Promise.resolve([]),
    fetchCities(forFor),
    fetchEditorialIndex('destinations', locale, forFor),
    fetchActivity(forFor),
  ]);

  const now = new Date();

  const shelves = (['morning', 'afternoon', 'tomorrow'] as const).map((key) => ({
    key,
    title: SHELF_TITLE[key],
    cards: featured.items
      .filter(
        (card) => card.nextDepartureAt !== null && shelfFor(card.nextDepartureAt, now) === key,
      )
      // Twelve is roughly two and a half screens of shelf. Past that a reader
      // is scrolling sideways through stock they will never reach.
      .slice(0, 12),
  }));

  const shelved = new Set(shelves.flatMap((shelf) => shelf.cards.map((card) => card.slug)));
  const cards = featured.items.filter((card) => !shelved.has(card.slug)).slice(0, 8);
  const anyShelf = shelves.some((shelf) => shelf.cards.length > 0);

  // Today in Moroccan local time, as the floor of the date field: a reader in
  // Madrid at half past midnight is still looking at yesterday in Agafay, and
  // offering them a day that has already departed is offering an empty page.
  const today = casablanca(now).day;

  /*
   * One photograph per city, taken from the catalogue this render already read.
   *
   * There is no library of city photographs, and inventing one would mean
   * showing a picture that belongs to no listing on the page. This uses a real
   * photograph from a real experience in that city, and a city with none falls
   * back to a typographic tile — which is what an empty city honestly looks
   * like.
   */
  const photoByCity = new Map<string, CatalogCard>();
  for (const item of featured.items) {
    if (item.imageUrl && !photoByCity.has(item.city)) photoByCity.set(item.city, item);
  }

  /*
   * The six questions, in one array.
   *
   * Rendered and marked up from the same source, so the structured data cannot
   * drift away from what the page shows. Every answer is drawn from the
   * specification — no account (module 4), the three payment methods the
   * checkout actually offers, the cancellation window (module 4), the offline
   * voucher and its six-digit code (module 5), the operator vetting (modules 1
   * and 10) and the final price (module 4).
   */
  /*
   * The photograph beside the three steps.
   *
   * Taken from a listing rather than from a stock library, for the same reason
   * the destination tiles are: there is no library here, and a picture of
   * somewhere nobody can book is a picture of nowhere. The last item with a
   * photograph, so it is not the same one the first shelf already opened with.
   */
  const howPhoto = [...featured.items].reverse().find((item) => item.imageUrl) ?? null;

  const faq = [1, 2, 3, 4, 5, 6].map((n) => ({
    question: copy[`faq${n}Q`] ?? '',
    answer: copy[`faq${n}A`] ?? '',
  }));

  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div className="hero-copy">
            {/*
              With a city chosen the headline says so, which is D's own: "Tout
              ce qui part aujourd'hui à Marrakech." Without one it stays the
              platform's promise, because there is nothing yet to be specific
              about.
            */}
            <h1>
              {city ? (
                <>
                  {copy['heroCity']!.split('{city}')[0]}
                  <em>{city}</em>
                  {copy['heroCity']!.split('{city}')[1]}
                </>
              ) : (
                copy['heroTitle']
              )}
            </h1>

            {/*
              D's one grey line under the headline, not a block of counters.

              Both figures are real: the size of the catalogue as this render
              read it — narrowed to the city when there is one — and the number
              of departure cities the API says have something bookable in them.
              D's own line also counts operators met on site; no route publishes
              an operator count, so that clause is not written and the price
              promise, which the checkout enforces, takes its place.
            */}
            <p>
              {copy['proofLine']!.replace('{n}', String(featured.total)).replace(
                '{c}',
                String(cities.length || CITIES.length),
              )}
            </p>

            {/*
              What was actually booked this week, counted rather than asserted.

              The API returns zero when the figure is small enough to point at a
              single booking, and this line then does not exist — which is the
              difference between proof and decoration.
            */}
            {activity.bookings > 0 ? (
              <p className="activity">
                {copy['activityLine']!.replace('{n}', String(activity.bookings))}
              </p>
            ) : null}
          </div>

          {/*
            GET, not POST: the result is a page, and a page must have an
            address. A POST search returns something nobody can bookmark, share
            or index — on the one channel the plan depends on most.

            Three cells, and all three filter. `city` was already read by the
            catalogue; `date` and `pax` are read as of this pass, because a
            field that narrows nothing is a promise the results page breaks —
            and `pax` had been submitted and quietly ignored.
          */}
          <form className="searchbar" action={`/${locale}/experiences/`} method="get">
            <p className="sb-cell">
              <label htmlFor="city">{copy['searchWhere']}</label>
              <select id="city" name="city" defaultValue={city ?? ''}>
                <option value="">{copy['searchWhereAny']}</option>
                {CITIES.map((known) => (
                  <option key={known} value={known}>
                    {known}
                  </option>
                ))}
              </select>
            </p>

            <p className="sb-cell">
              <label htmlFor="date">{copy['searchWhen']}</label>
              <input id="date" name="date" type="date" min={today} />
            </p>

            <p className="sb-cell">
              <label htmlFor="pax">{copy['searchWho']}</label>
              <select id="pax" name="pax" defaultValue="2">
                {[1, 2, 3, 4, 5, 6, 8, 10].map((count) => (
                  <option key={count} value={count}>
                    {(count === 1 ? copy['paxOne']! : copy['paxMany']!).replace(
                      '{n}',
                      String(count),
                    )}
                  </option>
                ))}
              </select>
            </p>

            <button type="submit" className="sb-go">
              {copy['searchSubmit']}
            </button>
          </form>
        </div>
      </section>

      {/*
        The theme rail, and only once a city has been chosen.

        Before that it would be a list of everything the platform sells, which
        answers no question anybody asked; scoped to a city it answers the one
        they did ask — what can I do in Chefchaouen. The API returns only the
        categories with something bookable in that city, so no chip here leads
        to an empty page.

        Every chip is a catalogue URL with a real query string, the same reason
        the search above it is a GET form. "Tout" carries `aria-current`
        legitimately now: it is the unfiltered view of the city this page is
        already showing.
      */}
      {city && categories.length > 0 ? (
        <nav className="themebar" aria-label={copy['categoriesTitle']}>
          <ul>
            <li className="all">
              <Link href={`/${locale}/?city=${encodeURIComponent(city)}`} aria-current="page">
                {copy['chipAll']}
              </Link>
            </li>
            {categories.map((category) => (
              <li key={category.slug}>
                <Link
                  href={`/${locale}/experiences/?city=${encodeURIComponent(city)}&categorySlug=${encodeURIComponent(category.slug)}`}
                >
                  {category.name}
                  <span className="n"> {category.experiences}</span>
                </Link>
              </li>
            ))}
            {/* The way back out. Without it the only escape from a city is the
                browser's back button. */}
            <li className="reset">
              <Link href={`/${locale}/`}>{copy['allCities']}</Link>
            </li>
          </ul>
        </nav>
      ) : null}

      {/*
        The four promises, once, before anything is browsed. Every one of them
        is written from the specification — see the component for which module
        each comes from, and for the two the reference carries that this site
        cannot honestly claim yet.
      */}
      <Guarantees locale={locale} />

      <main id="contenu" className="wide">
        {/*
          Only when the page is scoped to a city, which is the same condition
          the theme rail above uses: "near your accommodation" needs somewhere
          to open the map, and the unscoped home page is nine cities at once.
        */}
        {city ? (
          <NearbyBand
            // The public URL, not the internal one. This is the only call on
            // the page a browser makes for itself.
            apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
            lang={locale}
            city={city}
          />
        ) : null}

        {/*
          Each shelf is a section of its own, at the top level of the page.

          Direction D has no umbrella heading over the three: the window *is*
          the heading, and wrapping them in "À faire en ce moment" pushed every
          real title down a level and made the page's outline claim a hierarchy
          it does not have.
        */}
        {shelves
          .filter((shelf) => shelf.cards.length > 0)
          .map((shelf, shelfIndex) => (
            <section className="shelf" key={shelf.key} aria-labelledby={`shelf-${shelf.key}`}>
              <div className="shelf-head">
                <h2 id={`shelf-${shelf.key}`}>{copy[shelf.title]}</h2>

                {/*
                  The window, then the count — direction D's own line. The
                  tomorrow shelf is the "disponible demain" block the
                  specification asks for (module 3), and it earns a sentence
                  rather than a bare number: it is the one shelf a reader acts
                  on the evening before.
                */}
                <span className="when">
                  {copy[SHELF_WINDOW[shelf.key]]} · {shelf.cards.length} {copy['departuresCount']}
                </span>

                <ShelfArrows
                  targetId={`track-${shelf.key}`}
                  previousLabel={`${copy['shelfPrev']} — ${copy[shelf.title]}`}
                  nextLabel={`${copy['shelfNext']} — ${copy[shelf.title]}`}
                />
              </div>

              {/*
                A horizontally scrolling region is reachable by keyboard
                only if it can take focus: without tabIndex, a reader
                using arrow keys can never scroll past the first card
                (WCAG 2.1.1). The arrows above are an addition to that, not
                a replacement for it.
              */}
              <ul
                id={`track-${shelf.key}`}
                className="shelf-track"
                tabIndex={0}
                role="group"
                aria-label={copy[shelf.title]}
              >
                {shelf.cards.map((card, index) => (
                  <ExperienceCard
                    key={card.slug}
                    card={card}
                    locale={locale}
                    // Only the very first card of the very first shelf.
                    // Eager-loading a shelf downloads twelve photographs
                    // nobody has scrolled to yet.
                    priority={shelfIndex === 0 && index === 0}
                  />
                ))}
              </ul>
            </section>
          ))}

        {cards.length > 0 ? (
          <section className="section" aria-labelledby="featured">
            <div className="section-head">
              <h2 id="featured">{anyShelf ? copy['moreTitle'] : copy['featuredTitle']}</h2>
              {/* D's count beside the block title: how much of the catalogue
                  this grid is showing, against how much there is. */}
              <span className="count">
                {copy['countOf']!.replace('{n}', String(cards.length)).replace(
                  '{total}',
                  String(featured.total),
                )}
              </span>
              <Link href={`/${locale}/experiences/`}>{copy['seeAll']} →</Link>
            </div>

            <ul className="cards">
              {cards.map((card, index) => (
                <ExperienceCard
                  key={card.slug}
                  card={card}
                  locale={locale}
                  // Only the first, and only when no shelf claimed the hero
                  // slot above it.
                  priority={!anyShelf && index === 0}
                />
              ))}
            </ul>
          </section>
        ) : null}

        {/*
          Where to. The block every large catalogue opens with, and the one this
          page needed: without a city chosen there is no theme rail and no
          reason for one, so this is what a reader does first.

          Each tile carries the number of experiences actually bookable in that
          city — counted by the API, not by this render — and a photograph
          borrowed from one of them. A city the catalogue has nothing in never
          appears, because the list comes from what is for sale rather than from
          the fixed navigation.
        */}
        {cities.length > 0 ? (
          <section className="section" id="villes" aria-labelledby="cities">
            <div className="section-head">
              <h2 id="cities">{copy['citiesTitle']}</h2>
              <span className="count">
                {cities.length} {copy['proofCities']}
              </span>
            </div>

            <ul className="places">
              {cities.map((place) => {
                const photo = photoByCity.get(place.city);

                return (
                  <li key={place.city}>
                    <Link href={`/${locale}/?city=${encodeURIComponent(place.city)}`}>
                      <span className="place-shot">
                        {photo?.imageUrl ? (
                          <CatalogueImage
                            src={photo.imageUrl}
                            // Decorative: the city name sits on top of it, so
                            // describing the photograph would make a screen
                            // reader announce the tile twice.
                            alt=""
                            sources={photo.imageSources}
                            width={480}
                            height={360}
                            sizes="(min-width: 60rem) 190px, (min-width: 40rem) 22vw, 45vw"
                            loading="lazy"
                          />
                        ) : null}
                      </span>
                      <span className="place-name">{place.city}</span>
                      <span className="place-count">
                        {place.experiences} {copy['proofExperiences']}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {/*
          The guides, published from the back office two months before the
          funnel opens. They are the longest-lead content in the product and
          they were reachable only from their own index; a home page that never
          links them wastes the head start.
        */}
        {guides.length > 0 ? (
          <section className="section" aria-labelledby="guides">
            <div className="section-head">
              <h2 id="guides">{copy['guidesTitle']}</h2>
              <Link href={`/${locale}/destinations/`}>{copy['seeAll']} →</Link>
            </div>

            <ul className="guides">
              {guides.slice(0, 4).map((guide) => (
                <li key={guide.slug}>
                  <h3>
                    <Link href={`/${locale}/destinations/${guide.slug}/`}>{guide.title}</Link>
                  </h3>
                  <p>{guide.summary}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/*
          Panels, not the catalogue card.

          `.card` in direction D carries no border on purpose — right under a
          photograph, wrong here, where three bare paragraphs side by side read
          as one wall of prose cut in three.
        */}
        <section className="section" aria-labelledby="why">
          <div className="section-head">
            <h2 id="why">{copy['whyTitle']}</h2>
          </div>

          <ul className="reasons">
            {(
              [
                ['why1Title', 'why1Body'],
                ['why2Title', 'why2Body'],
                ['why3Title', 'why3Body'],
              ] as const
            ).map(([title, body]) => (
              <li key={title}>
                <h3>{copy[title]}</h3>
                <p>{copy[body]}</p>
              </li>
            ))}
          </ul>
        </section>

        {/*
          How it works — the flow, said once.

          Three steps and a photograph, in the shape the reference uses, but
          describing what this platform actually does. The reference promises
          "no online payment, you settle in cash on arrival"; the checkout here
          takes two cards and a Moroccan wallet, so step two says what it does:
          no account, the seat held while you pay, and the displayed price the
          one you settle. Steps one and three are modules 1 and 5 — the
          departure hour on the tile, and the voucher that survives no signal.

          The photograph is a real listing's, chosen the way the destination
          tiles are, because there is no library of stock imagery here and
          nothing on this page should be a picture of somewhere else.
        */}
        <section className="section howto" aria-labelledby="how">
          {howPhoto?.imageUrl ? (
            <div className="howto-shot">
              <CatalogueImage
                src={howPhoto.imageUrl}
                // Decorative: the three steps beside it carry the meaning, and
                // the photograph changes with the catalogue.
                alt=""
                sources={howPhoto.imageSources}
                width={720}
                height={900}
                sizes="(min-width: 60rem) 30rem, calc(100vw - 3rem)"
                loading="lazy"
              />
            </div>
          ) : null}

          <div className="howto-copy">
            <p className="howto-eyebrow">{copy['howEyebrow']}</p>
            <h2 id="how">{copy['howTitle']}</h2>
            <p className="lead">{copy['howLead']}</p>

            <ol className="steps">
              {(
                [
                  ['how1Title', 'how1Body'],
                  ['how2Title', 'how2Body'],
                  ['how3Title', 'how3Body'],
                ] as const
              ).map(([title, body], index) => (
                <li key={title}>
                  {/* The rank is in the list itself; this is the same number
                      drawn, so a screen reader is not told it twice. */}
                  <span className="step-n" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div>
                    <h3>{copy[title]}</h3>
                    <p>{copy[body]}</p>
                  </div>
                </li>
              ))}
            </ol>

            <p className="howto-cta">
              <Link href={`/${locale}/experiences/`} className="btn">
                {copy['howCta']}
              </Link>
            </p>
          </div>
        </section>

        {/*
          The counter, addressed.

          A majority of activities in Morocco are decided at a reception desk on
          arrival — the marketing plan calls it the point of sale the
          international platforms cannot reach — and the traveller site said
          nothing about it to the people who own that desk.
        */}
        <aside className="hotel-band">
          <div>
            <h2>{copy['hotelBandTitle']}</h2>
            <p>{copy['hotelBandBody']}</p>
          </div>
          <Link href={`/${locale}/hebergements/`} className="btn btn-secondary">
            {copy['hotelBandCta']}
          </Link>
        </aside>

        {/*
          The questions, answered on the page rather than in a support inbox.

          Marked up as a `FAQPage` from the same array that renders it: markup
          describing answers a reader cannot see is treated as deceptive, not as
          an oversight. Worth knowing that Google has shown FAQ rich results
          only for a narrow set of authoritative sites since 2023, so this is
          correct markup that will probably not win a rich result on a new
          domain — it costs nothing and it describes the page truthfully.
        */}
        <section className="section" aria-labelledby="faq">
          <div className="section-head">
            <h2 id="faq">{copy['faqTitle']}</h2>
          </div>

          <ul className="faq">
            {faq.map((entry) => (
              <li key={entry.question}>
                <h3>{entry.question}</h3>
                <p>{entry.answer}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <script
        type="application/ld+json"
        // Serialised from copy held in this repository; nothing a visitor
        // supplies reaches it.
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd(faqJsonLd(faq)) }}
      />
    </>
  );
}
