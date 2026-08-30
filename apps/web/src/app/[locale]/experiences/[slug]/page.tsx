import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import {
  assertNoFabricatedRating,
  breadcrumbJsonLd,
  buildAlternates,
  buildCanonical,
  experienceJsonLd,
  isTravellerLocale,
} from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import {
  fetchDepartures,
  fetchExperience,
  fetchRelated,
  formatDeparture,
  formatDuration,
  formatMoney,
} from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { CatalogueImage } from '@/components/catalogue-image';

/**
 * One experience.
 *
 * The page acceptance criterion 4 measures, and the one search lands on. Server
 * rendered end to end: the title, the description, the price, the departures
 * and the structured data are all in the HTML, and nothing here needs
 * JavaScript to be read.
 */

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    from: 'À partir de',
    perPerson: 'par personne',
    forGroup: 'pour le groupe',
    highlights: 'Points forts',
    included: 'Compris',
    notIncluded: 'Non compris',
    toBring: 'À prévoir',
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
    accessible: 'Accessible en fauteuil roulant',
    pickup: 'Prise en charge à l’hôtel',
    gallery: 'Photographies',
  },
  en: {
    from: 'From',
    perPerson: 'per person',
    forGroup: 'for the group',
    highlights: 'Highlights',
    included: 'Included',
    notIncluded: 'Not included',
    toBring: 'What to bring',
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
    accessible: 'Wheelchair accessible',
    pickup: 'Hotel pickup',
    gallery: 'Photographs',
  },
  es: {
    from: 'Desde',
    perPerson: 'por persona',
    forGroup: 'por grupo',
    highlights: 'Lo mejor',
    included: 'Incluido',
    notIncluded: 'No incluido',
    toBring: 'Qué llevar',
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
    accessible: 'Accesible en silla de ruedas',
    pickup: 'Recogida en el hotel',
    gallery: 'Fotografías',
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
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const forFor = await visitorIp();
  const experience = await fetchExperience(slug, locale, forFor);

  // A delisted or unknown listing is a 404, never a page saying it exists.
  // Distinguishing them would tell an anonymous reader about an operator's
  // compliance state.
  if (!experience) notFound();

  const [departures, related] = await Promise.all([
    fetchDepartures(slug, 2, forFor),
    fetchRelated(slug, locale, forFor),
  ]);

  const copy = COPY[locale];
  const ui = messages[locale];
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

  return (
    <>
      <a href="#contenu" className="skip-link">
        {ui['skipToContent']}
      </a>

      <main id="contenu">
        <p className="breadcrumb">
          <Link href={`/${locale}/experiences/`}>{experience.city}</Link>
        </p>

        <h1>{experience.title}</h1>

        <p className="meta">
          {experience.city} · {formatDuration(experience.durationMinutes, locale)} ·{' '}
          {copy['party']!.replace('{min}', String(experience.minPax)).replace(
            '{max}',
            String(experience.maxPax),
          )}
        </p>

        {experience.ratingCount > 0 ? (
          <p className="rating">
            {experience.ratingAverage?.toFixed(1)} / 5 — {experience.ratingCount} {copy['reviews']}
          </p>
        ) : (
          <p className="rating muted">{copy['noReviews']}</p>
        )}

        {experience.images.length > 0 ? (
          <ul className="gallery" aria-label={copy['gallery']}>
            {experience.images.map((image, index) => (
              <li key={image.url}>
                <CatalogueImage
                  src={image.url}
                  // Empty alt on the decorative ones: a screen reader announcing
                  // twelve near-identical descriptions is worse than silence.
                  // The first carries the description that matters.
                  alt={index === 0 ? (image.alt ?? experience.title) : ''}
                  sources={image.sources}
                  width={960}
                  height={640}
                  // The gallery is `minmax(12rem, 1fr)` inside a 42 rem column,
                  // so three tracks of about 12 rem above that width and one
                  // full-width track below it.
                  sizes="(min-width: 43rem) 12rem, calc(100vw - 3rem)"
                  loading={index === 0 ? 'eager' : 'lazy'}
                  // The first image is the Largest Contentful Paint on this
                  // page — the element criterion 4 is actually measuring.
                  priority={index === 0}
                />
              </li>
            ))}
          </ul>
        ) : null}

        <p className="price">
          {copy['from']} <strong>{formatMoney(experience.fromPriceCents, locale)}</strong>{' '}
          {experience.priceBasis === 'PER_GROUP' ? copy['forGroup'] : copy['perPerson']}
        </p>

        <p>{experience.description}</p>

        <Section title={copy['highlights']!} items={experience.highlights} />
        <Section title={copy['included']!} items={experience.included} />
        <Section title={copy['notIncluded']!} items={experience.notIncluded} />
        <Section title={copy['toBring']!} items={experience.toBring} />

        {experience.meetingInstructions ? (
          <>
            <h2>{copy['meeting']}</h2>
            <p>{experience.meetingInstructions}</p>
          </>
        ) : null}

        <ul className="badges">
          {experience.wheelchairAccess ? <li>{copy['accessible']}</li> : null}
          {experience.hotelPickup ? <li>{copy['pickup']}</li> : null}
          <li>
            {copy['cancellation']} {experience.cancellationHours} {copy['hoursBefore']}
          </li>
        </ul>

        <h2 id="departs">{copy['departures']}</h2>

        {departures.length === 0 ? (
          <p>{copy['noDepartures']}</p>
        ) : (
          <ul className="departures">
            {departures.slice(0, 12).map((departure) => (
              <li key={departure.slotId}>
                <span>{formatDeparture(departure.startsAt, locale)}</span>
                <span>{formatMoney(departure.totalCents, locale)}</span>
                <span className="muted">
                  {departure.seatsRemaining} {copy['seats']}
                </span>
                <Link
                  href={`/${locale}/reserver/?slot=${departure.slotId}`}
                  className="book"
                  // Names what is being booked, so a screen-reader user hearing
                  // a list of twelve "Book" links knows which is which
                  // (WCAG 2.4.4).
                  aria-label={`${copy['book']} — ${formatDeparture(departure.startsAt, locale)}`}
                >
                  {copy['book']}
                </Link>
              </li>
            ))}
          </ul>
        )}

        <p className="operator">
          {copy['operator']} <strong>{experience.operatorName}</strong>
        </p>

        {related.length > 0 ? (
          <>
            <h2>{copy['related']}</h2>
            <ul className="cards">
              {related.map((card) => (
                <li key={card.slug} className="card">
                  <Link href={`/${locale}/experiences/${card.slug}/`}>
                    <h3>{card.title}</h3>
                  </Link>
                  <p className="meta">
                    {card.city} · {formatMoney(card.fromPriceCents, locale)}
                  </p>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </main>

      <script
        type="application/ld+json"
        // Serialised server-side from values the API returned; nothing a
        // visitor supplies reaches this.
        dangerouslySetInnerHTML={{ __html: JSON.stringify([jsonLd, breadcrumb]) }}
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
