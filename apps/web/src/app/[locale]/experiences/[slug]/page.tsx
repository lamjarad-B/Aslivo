import { partySize, validDate } from '@/lib/home-search';
import { notFound, permanentRedirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { availabilityState, availabilityTokens } from '@aslivo/brand';
import type { TravellerLocale } from '@aslivo/seo';
import {
  assertNoFabricatedRating,
  breadcrumbJsonLd,
  buildAlternates,
  buildCanonical,
  buildPath,
  experienceJsonLd,
  isTravellerLocale,
  serialiseJsonLd,
} from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import {
  fetchDepartures,
  fetchExperience,
  fetchRelated,
  fetchReviews,
  formatDeparture,
  formatDepartureTime,
  formatDuration,
  formatMoney,
} from '@/lib/api';
import type { ItineraryStep } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { CatalogueImage } from '@/components/catalogue-image';
import { ExperienceCard } from '@/components/experience-card';
import { MeetingMap } from '@/components/meeting-map';
import { AddToCart } from '@/components/add-to-cart';

/**
 * One experience.
 *
 * The page acceptance criterion 4 measures, and the one search lands on. Server
 * rendered end to end: the title, the description, the price, the departures
 * and the structured data are all in the HTML, and nothing here needs
 * JavaScript to be read.
 */

/**
 * The three levels, in words a reader can act on.
 *
 * Never the raw enum. "MODERATE" tells a traveller nothing about whether they
 * can do this with a bad knee, and it is the same word in all three languages
 * only because nobody translated it.
 */
const DIFFICULTY: Record<TravellerLocale, Record<string, string>> = {
  fr: { EASY: 'Facile', MODERATE: 'Modéré', HARD: 'Sportif' },
  en: { EASY: 'Easy', MODERATE: 'Moderate', HARD: 'Demanding' },
  es: { EASY: 'Fácil', MODERATE: 'Moderado', HARD: 'Exigente' },
};

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    from: 'À partir de',
    perPerson: 'par personne',
    forGroup: 'pour le groupe',
    serviceFee: 'Frais de service Aslivo',
    finalPrice: 'Le prix affiché est le prix payé',
    verifiedTitle: 'Opérateur vérifié avant la mise en vente',
    verifiedBody:
      'Registre du commerce, assurance responsabilité civile professionnelle et carte de guide quand elle est exigée. Un document qui expire retire l’expérience de la vente le jour même.',
    highlights: 'Points forts',
    included: 'Compris',
    notIncluded: 'Non compris',
    toBring: 'À prévoir',
    priceCovers: 'Ce que le prix comprend',
    itinerary: 'Le déroulé',
    stepMeet: 'Rendez-vous',
    stepProgramme: 'Au programme',
    stepEnd: 'Fin de l’expérience',
    stepEndBody: 'Durée annoncée : {duration}.',
    stepMeetFallback: 'Le point de rendez-vous est confirmé sur votre bon.',
    reviewsOf5: 'sur 5',
    reviewsSpread: 'Répartition des {n} avis publiés sur cette page.',
    stars: 'étoiles',
    meeting: 'Point de rendez-vous',
    departures: 'Prochains départs',
    noDepartures: 'Aucun départ ouvert pour le moment.',
    seats: 'places restantes',
    book: 'Réserver',
    operator: 'Opéré par',
    cancellation: 'Annulation gratuite jusqu’à',
    hoursBefore: 'h avant le départ',
    party: 'De {min} à {max} participants',
    related: 'Vous aimerez aussi',
    reviews: 'avis',
    noReviews: 'Pas encore d’avis',
    reviewsTitle: 'Avis des voyageurs',
    operatorReply: 'Réponse de l’opérateur',
    accessible: 'Accessible en fauteuil roulant',
    pickup: 'Prise en charge à l’hôtel',
    gallery: 'Photographies',
    minAge: 'Âge minimum',
    minAgeValue: '{age} ans',
    noMinAge: 'Tous âges',
    difficulty: 'Niveau',
    privatise: 'Privatiser ce départ',
    privateFrom: 'pour le groupe entier, rien que vous',
  },
  en: {
    from: 'From',
    perPerson: 'per person',
    forGroup: 'for the group',
    serviceFee: 'Aslivo service fee',
    finalPrice: 'The displayed price is the price paid',
    verifiedTitle: 'Operator verified before listing',
    verifiedBody:
      'Trade register, professional civil liability cover and a guide licence where one is required. A document that expires takes the experience off sale the same day.',
    highlights: 'Highlights',
    included: 'Included',
    notIncluded: 'Not included',
    toBring: 'What to bring',
    priceCovers: 'What the price covers',
    itinerary: 'How the day runs',
    stepMeet: 'Meeting point',
    stepProgramme: 'What happens',
    stepEnd: 'End of the experience',
    stepEndBody: 'Stated duration: {duration}.',
    stepMeetFallback: 'The meeting point is confirmed on your voucher.',
    reviewsOf5: 'out of 5',
    reviewsSpread: 'Spread of the {n} reviews published on this page.',
    stars: 'stars',
    meeting: 'Meeting point',
    departures: 'Next departures',
    noDepartures: 'No departures open at the moment.',
    seats: 'seats left',
    book: 'Book',
    operator: 'Operated by',
    cancellation: 'Free cancellation until',
    hoursBefore: 'h before departure',
    party: 'From {min} to {max} travellers',
    related: 'You may also like',
    reviews: 'reviews',
    noReviews: 'No reviews yet',
    reviewsTitle: 'Traveller reviews',
    operatorReply: 'Operator’s reply',
    accessible: 'Wheelchair accessible',
    pickup: 'Hotel pickup',
    gallery: 'Photographs',
    minAge: 'Minimum age',
    minAgeValue: '{age} years',
    noMinAge: 'All ages',
    difficulty: 'Level',
    privatise: 'Book it privately',
    privateFrom: 'for the whole departure, just your party',
  },
  es: {
    from: 'Desde',
    perPerson: 'por persona',
    forGroup: 'por grupo',
    serviceFee: 'Comisión de servicio Aslivo',
    finalPrice: 'El precio mostrado es el precio pagado',
    verifiedTitle: 'Operador verificado antes de publicarse',
    verifiedBody:
      'Registro mercantil, seguro de responsabilidad civil profesional y licencia de guía cuando se exige. Un documento que caduca retira la experiencia de la venta el mismo día.',
    highlights: 'Lo mejor',
    included: 'Incluido',
    notIncluded: 'No incluido',
    toBring: 'Qué llevar',
    priceCovers: 'Qué incluye el precio',
    itinerary: 'El desarrollo',
    stepMeet: 'Punto de encuentro',
    stepProgramme: 'El programa',
    stepEnd: 'Fin de la experiencia',
    stepEndBody: 'Duración indicada: {duration}.',
    stepMeetFallback: 'El punto de encuentro se confirma en su bono.',
    reviewsOf5: 'sobre 5',
    reviewsSpread: 'Distribución de las {n} opiniones publicadas en esta página.',
    stars: 'estrellas',
    meeting: 'Punto de encuentro',
    departures: 'Próximas salidas',
    noDepartures: 'No hay salidas abiertas por ahora.',
    seats: 'plazas disponibles',
    book: 'Reservar',
    operator: 'Operado por',
    cancellation: 'Cancelación gratuita hasta',
    hoursBefore: 'h antes de la salida',
    party: 'De {min} a {max} participantes',
    related: 'También te puede gustar',
    reviews: 'opiniones',
    noReviews: 'Aún sin opiniones',
    reviewsTitle: 'Opiniones de los viajeros',
    operatorReply: 'Respuesta del operador',
    accessible: 'Accesible en silla de ruedas',
    pickup: 'Recogida en el hotel',
    gallery: 'Fotografías',
    minAge: 'Edad mínima',
    minAgeValue: '{age} años',
    noMinAge: 'Todas las edades',
    difficulty: 'Nivel',
    privatise: 'Privatizar esta salida',
    privateFrom: 'para la salida entera, solo ustedes',
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isTravellerLocale(locale)) return {};

  const experience = await fetchExperience(slug, locale);
  if (!experience) return { robots: { index: false } };

  const parts = { destination: 'experiences', experience: slug };

  return {
    title: experience.title,
    // The summary doubles as the meta description, which is why it is capped
    // tightly in the contract rather than truncated here.
    description: experience.summary,
    alternates: {
      canonical: buildCanonical(site.url, { locale, ...parts }),
      languages: Object.fromEntries(
        buildAlternates(site.url, parts).map((a) => [a.hreflang, a.href]),
      ),
    },
    openGraph: {
      title: experience.title,
      description: experience.summary,
      url: buildCanonical(site.url, { locale, ...parts }),
      type: 'website',
      locale,
      ...(experience.imageUrl ? { images: [experience.imageUrl] } : {}),
    },
  };
}

export default async function ExperiencePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, slug } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const forFor = await visitorIp();
  const experience = await fetchExperience(slug, locale, forFor);

  // A delisted or unknown listing is a 404, never a page saying it exists.
  // Distinguishing them would tell an anonymous reader about an operator's
  // compliance state.
  if (!experience) notFound();

  // The listing answered, under a slug it no longer uses (RG-141). Renaming a
  // title changes the slug, and every link into the old one — indexed, printed
  // on a flyer, pasted into a hotel welcome book — would otherwise 404. A 301
  // moves the reader and hands the ranking to the new URL rather than losing
  // it.
  if (experience.slug !== slug) {
    permanentRedirect(
      buildPath({ locale, destination: 'experiences', experience: experience.slug }),
    );
  }

  const query = await searchParams;
  const pax = partySize(query['pax']);
  const date = validDate(query['date']);
  const [departures, related, reviews] = await Promise.all([
    fetchDepartures(slug, pax, forFor, date),
    fetchRelated(slug, locale, forFor),
    fetchReviews(experience.experienceId, forFor),
  ]);

  const copy = COPY[locale];
  const ui = messages[locale];

  /*
   * The two hours the timeline is allowed to print.
   *
   * The first open departure is a row in the database; the end is that hour
   * plus the duration the listing itself states. Everything between them is
   * unclocked until the API carries an itinerary, and with no departure open
   * the timeline keeps its shape and drops its clock rather than guessing one.
   */
  const first = departures[0] ?? null;
  const atOffset = (minutes: number): string =>
    formatDepartureTime(
      new Date(new Date(first!.startsAt).getTime() + minutes * 60_000).toISOString(),
      locale,
    );

  const startsAt = first ? formatDepartureTime(first.startsAt, locale) : null;
  const endsAt = first ? atOffset(experience.durationMinutes) : null;

  const steps: ItineraryStep[] = experience.itinerary ?? [];

  /** A step's own hour — null until the step carries an offset and a departure exists. */
  const stepClock = (step: ItineraryStep): string | null =>
    first && step.offsetMinutes !== null && step.offsetMinutes !== undefined
      ? atOffset(step.offsetMinutes)
      : null;

  /*
   * The spread under the score, counted from the reviews published on this page
   * — not from `ratingCount`, which is the API's aggregate over a population
   * this page never received. The line under the bars says which of the two
   * they describe, because 4,5 out of two hundred and 4,5 out of four are not
   * the same claim.
   */
  const spread = [5, 4, 3, 2, 1].map((score) => ({
    score,
    count: reviews.filter((review) => Math.round(review.rating) === score).length,
  }));

  // An operator's own share link (EF-206), carried through to checkout so the
  // booking is priced at their zero rate. Not in the canonical, which stays the
  // clean URL — this is an attribution parameter, not a different page.
  const ref = typeof query['ref'] === 'string' ? query['ref'] : undefined;
  const bookHref = (slotId: string, privately = false): string =>
    `/${locale}/reserver/?slot=${slotId}&pax=${pax}${privately ? '&private=1' : ''}${
      ref ? `&ref=${encodeURIComponent(ref)}` : ''
    }`;
  const url = buildCanonical(site.url, { locale, destination: 'experiences', experience: slug });

  const jsonLd = experienceJsonLd({
    name: experience.title,
    description: experience.summary,
    url,
    images: experience.images.map((image) => image.url),
    operatorName: experience.operatorName,
    city: experience.city,
    durationMinutes: experience.durationMinutes,
    offer: {
      priceCents: experience.fromPriceCents,
      currency: 'MAD',
      url,
      inStock: departures.length > 0,
    },
    ...(experience.ratingCount > 0 && experience.ratingAverage !== null
      ? { rating: { value: experience.ratingAverage, count: experience.ratingCount } }
      : {}),
  });

  // A check rather than a convention: the day a default rating is wired in
  // "just to see", this throws instead of shipping a score nobody gave.
  assertNoFabricatedRating(jsonLd);

  const breadcrumb = breadcrumbJsonLd([
    { name: site.name, url: buildCanonical(site.url, { locale }) },
    {
      name: copy['gallery'] ?? 'Catalogue',
      url: buildCanonical(site.url, { locale, destination: 'experiences' }),
    },
    { name: experience.title, url },
  ]);

  // Only the photographs actually shown in the gallery below (`.slice(0, 5)`) —
  // crediting an image nobody sees on the page attributes work to a
  // photographer whose photo the visitor never looked at.
  // Deduplicated: five photographs by the same author should credit them once,
  // not five times.
  const credits = [
    ...new Set(
      experience.images
        .slice(0, 5)
        .map((image) => image.credit)
        .filter(Boolean),
    ),
  ] as string[];

  return (
    <>
      <main id="contenu" className="wide">
        <p className="muted">
          <Link href={`/${locale}/experiences/?city=${encodeURIComponent(experience.city)}`}>
            {experience.city}
          </Link>
        </p>

        <h1>{experience.title}</h1>

        <p className="meta">
          {experience.ratingCount > 0 ? (
            <span className="rating">
              <span className="star" aria-hidden="true">
                ★
              </span>
              {experience.ratingAverage?.toFixed(1)}
              <span className="muted">
                ({experience.ratingCount} {copy['reviews']})
              </span>
              {' · '}
            </span>
          ) : (
            <span className="muted">{copy['noReviews']} · </span>
          )}
          {experience.city} · {formatDuration(experience.durationMinutes, locale)} ·{' '}
          {copy['party']!.replace('{min}', String(experience.minPax)).replace(
            '{max}',
            String(experience.maxPax),
          )}
        </p>

        {experience.images.length > 0 ? (
          <>
            <ul className="gallery" aria-label={copy['gallery']}>
              {experience.images.slice(0, 5).map((image, index) => (
                <li key={image.url}>
                  <CatalogueImage
                    src={image.url}
                    // Empty alt on the decorative ones: a screen reader
                    // announcing five near-identical descriptions of the same
                    // listing is worse than silence. The first carries the one
                    // that matters.
                    alt={index === 0 ? (image.alt ?? experience.title) : ''}
                    sources={image.sources}
                    width={960}
                    height={640}
                    // The left column is about 47rem beside the booking panel;
                    // the first photograph spans two of four tracks, the rest
                    // one each.
                    sizes={
                      index === 0
                        ? '(min-width: 60rem) 23rem, (min-width: 45rem) 45vw, calc(100vw - 3rem)'
                        : '(min-width: 60rem) 11rem, (min-width: 45rem) 22vw, 45vw'
                    }
                    loading={index === 0 ? 'eager' : 'lazy'}
                    // The first image is the Largest Contentful Paint on this
                    // page — the element criterion 4 actually measures.
                    priority={index === 0}
                  />
                </li>
              ))}
            </ul>

            {/*
              Attribution, shown rather than filed away. These photographs are
              licensed CC BY or CC BY-SA, which obliges whoever publishes them
              to credit the author — and a site displaying them is publishing.
            */}
            {credits.length > 0 ? (
              <p className="credits">
                {ui['photoCredits']} {credits.join(' · ')}
              </p>
            ) : null}
          </>
        ) : null}

        <div className="detail-grid">
          <div className="prose">
            <dl className="facts">
              <div>
                <dt>{ui['duration']}</dt>
                <dd>{formatDuration(experience.durationMinutes, locale)}</dd>
              </div>
              <div>
                <dt>{ui['groupSize']}</dt>
                <dd>
                  {experience.minPax}–{experience.maxPax}
                </dd>
              </div>
              <div>
                <dt>{ui['languages']}</dt>
                <dd>{experience.languages.join(', ').toUpperCase()}</dd>
              </div>
              <div>
                <dt>{ui['cancellation']}</dt>
                <dd>
                  {experience.cancellationHours} {copy['hoursBefore']}
                </dd>
              </div>
              {/*
                Age and level, shown rather than left to the description
                (EF-103). Both are conditions of sale: a parent booking a quad
                trip for a nine-year-old and finding out at the meeting point
                that the floor is sixteen has been sold something they cannot
                use, and that refund is a dispute nobody wins.
              */}
              <div>
                <dt>{copy['minAge']}</dt>
                <dd>
                  {experience.minAge === null
                    ? copy['noMinAge']
                    : copy['minAgeValue']!.replace('{age}', String(experience.minAge))}
                </dd>
              </div>
              {experience.difficulty ? (
                <div>
                  <dt>{copy['difficulty']}</dt>
                  <dd>{DIFFICULTY[locale][experience.difficulty] ?? experience.difficulty}</dd>
                </div>
              ) : null}
            </dl>

            {/*
              Paragraph breaks survive. The description is written with them,
              and rendering it as one block collapses an operator's structure
              into a wall of text.
            */}
            {experience.description.split('\n\n').map((paragraph) => (
              <p key={paragraph.slice(0, 40)}>{paragraph}</p>
            ))}

            {/*
              Le déroulé.

              Two hours are printed and both are real: the first open departure,
              and that hour plus the duration the listing states. What happens
              between them is listed in the operator's own order and left
              unclocked — nothing on the listing says when each step falls, and
              a plausible 16:45 invented here is a promise a guide has to keep.

              When `itinerary` arrives (see `ItineraryStep` in lib/api), each
              step prints its own hour through this same markup and the
              highlights go back to being a list of their own.
            */}
            <h2>{copy['itinerary']}</h2>

            <ol className="timeline">
              <li className="is-edge">
                {startsAt ? <span className="at">{startsAt}</span> : null}
                <h3>{copy['stepMeet']}</h3>
                <p>{experience.meetingInstructions ?? copy['stepMeetFallback']}</p>
              </li>

              {steps.length > 0
                ? steps.map((step, index) => (
                    <li key={`${index}-${step.label}`}>
                      {stepClock(step) ? (
                        <span className="at">{stepClock(step)}</span>
                      ) : (
                        <span className="step">{index + 1}</span>
                      )}
                      <h3>{step.label}</h3>
                      {step.description ? <p>{step.description}</p> : null}
                    </li>
                  ))
                : null}

              {steps.length === 0 && experience.highlights.length > 0 ? (
                <li>
                  <h3>{copy['stepProgramme']}</h3>
                  <ul>
                    {experience.highlights.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </li>
              ) : null}

              <li className="is-edge">
                {endsAt ? <span className="at">{endsAt}</span> : null}
                <h3>{copy['stepEnd']}</h3>
                <p>
                  {copy['stepEndBody']!.replace(
                    '{duration}',
                    formatDuration(experience.durationMinutes, locale),
                  )}
                </p>
              </li>
            </ol>

            {/* Only when the timeline did not already carry them. */}
            {steps.length > 0 ? (
              <Section title={copy['highlights']!} items={experience.highlights} />
            ) : null}

            {experience.included.length > 0 || experience.notIncluded.length > 0 ? (
              <>
                <h2>{copy['priceCovers']}</h2>
                <div className="inout">
                  {experience.included.length > 0 ? (
                    <div className="in">
                      <h3>{copy['included']}</h3>
                      <ul>
                        {experience.included.map((item) => (
                          <li key={item}>
                            {/* The column is titled and the glyph is a shape,
                                so neither the meaning nor the sorting rests on
                                the colour (WCAG 1.4.1). */}
                            <span className="mark" aria-hidden="true">
                              +
                            </span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {experience.notIncluded.length > 0 ? (
                    <div className="out">
                      <h3>{copy['notIncluded']}</h3>
                      <ul>
                        {experience.notIncluded.map((item) => (
                          <li key={item}>
                            <span className="mark" aria-hidden="true">
                              −
                            </span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}

            <Section title={copy['toBring']!} items={experience.toBring} />

            {experience.meetingInstructions || experience.latitude !== null ? (
              <>
                <h2>{copy['meeting']}</h2>
                {experience.meetingInstructions ? <p>{experience.meetingInstructions}</p> : null}
                {/*
                  Written instructions and a picture answer different halves of
                  the same question. "The blue door beside the spice stall" is
                  what gets somebody the last thirty metres; the map is what
                  tells them which quarter to be in an hour earlier.
                */}
                {experience.latitude !== null && experience.longitude !== null ? (
                  <MeetingMap
                    latitude={experience.latitude}
                    longitude={experience.longitude}
                    locale={locale}
                    title={experience.title}
                  />
                ) : null}
              </>
            ) : null}

            <ul className="badges">
              {experience.wheelchairAccess ? <li className="badge">{copy['accessible']}</li> : null}
              {experience.hotelPickup ? <li className="badge">{copy['pickup']}</li> : null}
              <li className="badge">
                {copy['cancellation']} {experience.cancellationHours} {copy['hoursBefore']}
              </li>
            </ul>

            {/*
              What "verified" means, said on the page that sells rather than in
              a footer. The catalogue refuses an operator without these papers
              (module 1); that check is the product's main claim over a listing
              found on a hotel counter.
            */}
            <div className="verified">
              <p>
                {copy['operator']} <strong>{experience.operatorName}</strong> —{' '}
                {copy['verifiedTitle']}
              </p>
              <p>{copy['verifiedBody']}</p>
            </div>
          </div>

          <aside className="booking-panel" aria-labelledby="departs">
            <p className="price">
              <span className="from">{copy['from']} </span>
              <strong data-mad={experience.fromPriceCents}>
                {formatMoney(experience.fromPriceCents, locale)}
              </strong>
              <span className="from">
                {' '}
                {experience.priceBasis === 'PER_GROUP' ? copy['forGroup'] : copy['perPerson']}
              </span>
            </p>

            {/*
              The zero, written down.
              The plan's first promise is that the displayed price is the price
              paid, and the only way to make that legible is to print the
              service fee rather than to omit it. Every large catalogue reveals
              its own one screen later, at checkout.
            */}
            <ul className="quote">
              <li className="free">
                <span>{copy['serviceFee']}</span>
                <b data-mad={0}>{formatMoney(0, locale)}</b>
              </li>
              <li>
                <span>
                  {copy['cancellation']} {experience.cancellationHours} {copy['hoursBefore']}
                </span>
              </li>
              <li>
                <span>{copy['finalPrice']}</span>
              </li>
            </ul>

            <h2 id="departs">{copy['departures']}</h2>

            {departures.length === 0 ? (
              <p className="muted">{copy['noDepartures']}</p>
            ) : (
              <ul className="departures">
                {departures.slice(0, 8).map((departure) => (
                  <li key={departure.slotId}>
                    <span>
                      <span className="when">{formatDeparture(departure.startsAt, locale)}</span>
                      <br />
                      {/*
                        Said in words, not by colour: a reader who cannot
                        distinguish the hue still learns the departure is
                        nearly full (WCAG 1.4.1).

                        Capacity now travels with the payload, so this applies
                        the charter's actual rule — a quarter of capacity —
                        rather than the absolute-count fallback. A fixed "3"
                        misreads both directions a real departure can take: 5
                        of 40 seats is tight and would have read as free, 3 of
                        4 is comfortable and would have read as tight.
                      */}
                      <span
                        className={
                          availabilityTokens(departure.seatsRemaining, departure.capacity).className
                        }
                      >
                        {availabilityState(departure.seatsRemaining, departure.capacity) ===
                        'tension'
                          ? `${ui['lastSeats']} — ${departure.seatsRemaining}`
                          : `${departure.seatsRemaining} ${ui['seatsLeft']}`}
                      </span>
                    </span>

                    <span>
                      <span className="price">
                        <strong data-mad={departure.totalCents}>
                          {formatMoney(departure.totalCents, locale)}
                        </strong>
                      </span>
                      <br />
                      <Link
                        href={bookHref(departure.slotId)}
                        className="btn"
                        // Names what is being booked, so a screen-reader user
                        // hearing eight identical "Book" links knows which is
                        // which (WCAG 2.4.4).
                        aria-label={`${copy['book']} — ${formatDeparture(departure.startsAt, locale)}`}
                      >
                        {copy['book']}
                      </Link>
                      <br />
                      {/*
                        Beside the book button, never instead of it. The
                        ninety-second path — one departure, straight to
                        checkout — stays the prominent one; this is for the
                        visit that is planning four days.
                      */}
                      <AddToCart
                        adults={pax}
                        slotId={departure.slotId}
                        slug={experience.slug}
                        title={experience.title}
                        startsAt={departure.startsAt}
                        localStart={
                          new Date(departure.startsAt)
                            .toLocaleString('sv-SE', { timeZone: 'Africa/Casablanca' })
                            .replace(' ', 'T') + 'Z'
                        }
                        departureLabel={formatDeparture(departure.startsAt, locale)}
                        locale={locale}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {/*
              Privatisation (EF-110), offered only when there is a rate behind
              it. It links to the first bookable departure rather than repeating
              the whole list: a party buying exclusivity is choosing a date from
              the list above, and a second identical list under it is noise.
            */}
            {experience.privatePriceCents !== null && departures[0] ? (
              <p className="privatise">
                <strong>{formatMoney(experience.privatePriceCents, locale)}</strong>{' '}
                {copy['privateFrom']}
                <br />
                <Link href={bookHref(departures[0].slotId, true)} className="btn btn-secondary">
                  {copy['privatise']}
                </Link>
              </p>
            ) : null}
          </aside>
        </div>

        {reviews.length > 0 ? (
          <section className="section">
            <h2>{copy['reviewsTitle']}</h2>

            {experience.ratingAverage !== null && experience.ratingCount > 0 ? (
              <div className="review-summary">
                <p className="review-score">
                  <b>{experience.ratingAverage.toFixed(1)}</b>
                  {/* Decoration. The number above and the count below carry the
                      meaning, so a reader who never sees the glyphs loses
                      nothing (WCAG 1.4.1). */}
                  <span className="stars" aria-hidden="true">
                    {'★'.repeat(Math.round(experience.ratingAverage))}
                  </span>
                  <span className="count">
                    {experience.ratingAverage.toFixed(1)} {copy['reviewsOf5']} ·{' '}
                    {experience.ratingCount} {copy['reviews']}
                  </span>
                </p>

                <ul className="review-bars">
                  {spread.map((row) => (
                    <li key={row.score}>
                      <span>
                        {row.score} {copy['stars']}
                      </span>
                      <span className="track">
                        <span
                          className="fill"
                          style={{
                            width: `${reviews.length > 0 ? (row.count / reviews.length) * 100 : 0}%`,
                          }}
                        />
                      </span>
                      <span className="n">{row.count}</span>
                    </li>
                  ))}
                </ul>

                <p className="review-scope">
                  {copy['reviewsSpread']!.replace('{n}', String(reviews.length))}
                </p>
              </div>
            ) : null}

            <ul className="reviews">
              {reviews.map((review) => (
                <li key={review.id}>
                  <p className="meta">
                    <span className="rating">
                      <span className="star" aria-hidden="true">
                        ★
                      </span>
                      {review.rating}
                    </span>
                    {review.title ? <strong>{review.title}</strong> : null}
                  </p>
                  {review.body ? <p>{review.body}</p> : null}
                  {review.operatorReply ? (
                    <p className="operator-reply">
                      <strong>{copy['operatorReply']}</strong> — {review.operatorReply}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {related.length > 0 ? (
          <section className="section">
            <h2>{copy['related']}</h2>
            <ul className="cards">
              {related.map((card) => (
                <ExperienceCard key={card.slug} card={card} locale={locale} />
              ))}
            </ul>
          </section>
        ) : null}
      </main>

      <script
        type="application/ld+json"
        // No visitor writes any of this, but an operator writes most of it —
        // the title, the summary and their own legal name. `serialiseJsonLd`
        // is what keeps a listing that carries `</script>` from closing this
        // element and turning the rest into markup.
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd([jsonLd, breadcrumb]) }}
      />
    </>
  );
}

function Section({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;

  return (
    <>
      <h2>{title}</h2>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </>
  );
}
