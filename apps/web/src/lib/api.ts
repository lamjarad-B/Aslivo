import type { TravellerLocale } from '@aslivo/seo';

/**
 * Reading the catalogue from the server.
 *
 * Every call here runs in a server component, never in the browser. That is not
 * a preference: search is the first acquisition channel, and a catalogue that
 * needs JavaScript to show its content is a catalogue with no organic traffic.
 * The browser receives rendered HTML, and the API is never reached from it.
 *
 * Which also means the URL used here is the **internal** one. Inside Docker the
 * web container reaches the API at `http://api:3001`; the browser would reach
 * it at a published port it has no reason to know about.
 */

const INTERNAL_API =
  process.env['INTERNAL_API_URL'] ?? process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101';

export interface CatalogCard {
  slug: string;
  title: string;
  summary: string;
  city: string;
  durationMinutes: number;
  difficulty: string | null;
  wheelchairAccess: boolean;
  hotelPickup: boolean;
  imageUrl: string | null;
  imageAlt: string | null;
  fromPriceCents: number;
  priceBasis: 'PER_PERSON' | 'PER_GROUP';
  currency: string;
  ratingAverage: number | null;
  ratingCount: number;
  nextDepartureAt: string | null;
}

export interface CatalogPage {
  items: CatalogCard[];
  page: number;
  perPage: number;
  total: number;
}

export interface CatalogDetail extends Omit<CatalogCard, 'nextDepartureAt'> {
  experienceId: string;
  description: string;
  highlights: string[];
  included: string[];
  notIncluded: string[];
  toBring: string[];
  meetingInstructions: string | null;
  minPax: number;
  maxPax: number;
  minAge: number | null;
  languages: string[];
  cancellationHours: number;
  operatorName: string;
  images: { url: string; alt: string | null }[];
}

export interface Departure {
  slotId: string;
  startsAt: string;
  seatsRemaining: number;
  totalCents: number;
  currency: string;
}

/**
 * One fetch, with a revalidation window rather than a cache-busting default.
 *
 * Next caches server fetches by default; being explicit here means the window
 * is a decision somebody made per resource, not an accident of framework
 * defaults that changes on an upgrade.
 */
async function get<T>(path: string, revalidateSeconds: number): Promise<T | null> {
  try {
    const response = await fetch(`${INTERNAL_API}/api/v1${path}`, {
      next: { revalidate: revalidateSeconds },
      headers: { accept: 'application/json' },
    });

    // A 404 is a real answer — a slug that does not exist, or an experience
    // that was delisted — and the caller renders a not-found page for it. Only
    // an unexpected status is worth distinguishing.
    if (!response.ok) return null;

    return (await response.json()) as T;
  } catch {
    // The catalogue must degrade rather than 500. An API that is briefly
    // unreachable should show an empty section on a page that still renders its
    // navigation and its language cluster, not a stack trace.
    return null;
  }
}

export interface CatalogQuery {
  city?: string;
  query?: string;
  page?: number;
  lang: TravellerLocale;
  pax?: number;
}

export async function searchCatalog(input: CatalogQuery): Promise<CatalogPage> {
  const params = new URLSearchParams({
    lang: input.lang,
    page: String(input.page ?? 1),
    pax: String(input.pax ?? 2),
  });

  if (input.city) params.set('city', input.city);
  if (input.query) params.set('query', input.query);

  // Sixty seconds. A listing going out of stock within the minute is acceptable
  // on a search page; a blank page while the cache refills is not.
  return (await get<CatalogPage>(`/catalog/experiences?${params}`, 60)) ?? emptyPage(input);
}

export async function fetchExperience(
  slug: string,
  lang: TravellerLocale,
): Promise<CatalogDetail | null> {
  return get<CatalogDetail>(`/catalog/experiences/${encodeURIComponent(slug)}?lang=${lang}`, 300);
}

export async function fetchDepartures(slug: string, pax = 2): Promise<Departure[]> {
  // Never cached. Seat counts move under concurrency, and a stale count shown
  // to fifty readers at once is fifty people told a departure is available that
  // filled a minute ago.
  return (
    (await get<Departure[]>(
      `/catalog/experiences/${encodeURIComponent(slug)}/departures?pax=${pax}`,
      0,
    )) ?? []
  );
}

export async function fetchRelated(slug: string, lang: TravellerLocale): Promise<CatalogCard[]> {
  return (
    (await get<CatalogCard[]>(
      `/catalog/experiences/${encodeURIComponent(slug)}/related?lang=${lang}`,
      300,
    )) ?? []
  );
}

function emptyPage(input: CatalogQuery): CatalogPage {
  return { items: [], page: input.page ?? 1, perPage: 24, total: 0 };
}

/** Money, in the reader's own conventions. Always dirhams: the price is final. */
export function formatMoney(cents: number, locale: TravellerLocale): string {
  return new Intl.NumberFormat(localeTag(locale), {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

export function formatDuration(minutes: number, locale: TravellerLocale): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  const unit = { fr: ['h', 'min'], en: ['h', 'min'], es: ['h', 'min'] }[locale];

  if (hours === 0) return `${rest} ${unit[1]}`;
  return rest === 0 ? `${hours} ${unit[0]}` : `${hours} ${unit[0]} ${rest}`;
}

export function formatDeparture(iso: string, locale: TravellerLocale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    // Departures are Moroccan local time wherever the reader is. Showing one in
    // the browser's zone would tell a traveller in Madrid the wrong hour for a
    // sunrise balloon flight.
    timeZone: 'Africa/Casablanca',
  }).format(new Date(iso));
}

function localeTag(locale: TravellerLocale): string {
  return { fr: 'fr-FR', en: 'en-GB', es: 'es-ES' }[locale];
}

export interface VoucherView {
  reference: string;
  shortCode: string;
  status: string;
  startsAt: string;
  title: string | null;
  city: string;
  durationMinutes: number;
  pax: { adults: number; children: number; infants: number };
  customerName: string;
  meetingInstructions: string | null;
  operatorName: string;
  operatorPhone: string;
  scannedAt: string | null;
}

/**
 * A voucher, by its reference and short code.
 *
 * Both, because neither alone authorises the read: the reference comes from a
 * sequence so a support agent can take it over the phone, and the six-digit
 * code is what turns a guessable identifier into a credential.
 *
 * Never cached, at any layer. This carries a name, a meeting point and a
 * headcount, and it is exactly the kind of page a shared cache should not hold.
 */
export async function fetchVoucher(reference: string, code: string): Promise<VoucherView | null> {
  try {
    const response = await fetch(
      `${INTERNAL_API}/api/v1/voucher/${encodeURIComponent(reference)}?code=${encodeURIComponent(code)}`,
      { cache: 'no-store', headers: { accept: 'application/json' } },
    );

    if (!response.ok) return null;
    return (await response.json()) as VoucherView;
  } catch {
    return null;
  }
}
