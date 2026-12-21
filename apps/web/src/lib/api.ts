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

/**
 * Headers that say who this render is acting for.
 *
 * Every call from here arrives at the API from one address — this container.
 * Without naming the visitor, a per-address budget meant for one person would
 * be shared by everyone browsing at once, and the site would rate-limit itself.
 *
 * The secret is what makes the claim believable. Sent only to the internal
 * API and never to anything a visitor can reach.
 */
function callerHeaders(visitorIp?: string): Record<string, string> {
  const token = process.env['INTERNAL_API_TOKEN'];
  if (!token) return {};

  return { 'x-internal-token': token, ...(visitorIp ? { 'x-visitor-ip': visitorIp } : {}) };
}

const INTERNAL_API =
  process.env['INTERNAL_API_URL'] ?? process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101';

/**
 * One `<source>` of a `<picture>`: a MIME type and a ready-made `srcset`.
 *
 * Assembled by the API so the format preference has a single definition. An
 * empty list means the renditions have not been encoded yet, and the page
 * serves the original — which is why every consumer must treat it as optional
 * rather than assuming it is populated.
 */
export interface ImageSource {
  format: string;
  srcset: string;
}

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
  imageSources: ImageSource[];
  fromPriceCents: number;
  priceBasis: 'PER_PERSON' | 'PER_GROUP';
  currency: string;
  ratingAverage: number | null;
  ratingCount: number;
  nextDepartureAt: string | null;
  availability?: { seatsRemaining: number; capacity: number };
}

export interface CatalogPage {
  items: CatalogCard[];
  unavailable?: boolean;
  page: number;
  perPage: number;
  total: number;
}

/**
 * One step of the day, as the operator will describe it.
 *
 * The contract the fiche's «déroulé» is written against, ahead of the field
 * existing: the catalogue API does not serve `itinerary` yet and the operator
 * form has nowhere to type one, so this arrives `undefined` today and the page
 * falls back to the two hours it can prove — the departure and the departure
 * plus the listed duration.
 *
 * `offsetMinutes` counts from the departure rather than naming a clock time,
 * because the same experience runs at 09:00 and at 15:00 and a step written as
 * "16:45" would be wrong on one of them.
 */
export interface ItineraryStep {
  label: string;
  description?: string | null;
  offsetMinutes?: number | null;
  durationMinutes?: number | null;
}

export interface CatalogDetail extends Omit<CatalogCard, 'nextDepartureAt' | 'availability'> {
  experienceId: string;
  description: string;
  highlights: string[];
  included: string[];
  notIncluded: string[];
  toBring: string[];
  /** Absent until the API and the operator form carry one. See `ItineraryStep`. */
  itinerary?: ItineraryStep[];
  meetingInstructions: string | null;
  /** Meeting point, WGS 84 (EF-107). Null until the operator has placed one. */
  latitude: number | null;
  longitude: number | null;
  /** What one party pays to take the whole departure (EF-110), or null. */
  privatePriceCents: number | null;
  minPax: number;
  maxPax: number;
  minAge: number | null;
  languages: string[];
  cancellationHours: number;
  operatorName: string;
  images: { url: string; alt: string | null; sources: ImageSource[]; credit: string | null }[];
}

export interface Departure {
  slotId: string;
  startsAt: string;
  seatsRemaining: number;
  /** The slot's total seats — lets the charter's gauge apply its real rule
      (a quarter of capacity) instead of the absolute-count fallback. */
  capacity: number;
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
async function get<T>(
  path: string,
  revalidateSeconds: number,
  visitorIp?: string,
  strict = false,
): Promise<T | null> {
  try {
    const response = await fetch(`${INTERNAL_API}/api/v1${path}`, {
      next: { revalidate: revalidateSeconds },
      headers: { accept: 'application/json', ...callerHeaders(visitorIp) },
    });

    // A 404 is a real answer — a slug that does not exist, or an experience
    // that was delisted — and the caller renders a not-found page for it. Only
    // an unexpected status is worth distinguishing.
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Catalogue indisponible (${response.status})`);

    return (await response.json()) as T;
  } catch (error) {
    if (strict) throw error;
    // The catalogue must degrade rather than 500. An API that is briefly
    // unreachable should show an empty section on a page that still renders its
    // navigation and its language cluster, not a stack trace.
    return null;
  }
}

export type CatalogSort =
  'RECOMMENDED' | 'PRICE_ASC' | 'PRICE_DESC' | 'RATING' | 'DEPARTURE' | 'DURATION';

export interface CatalogQuery {
  /** The reader this render is for, so budgets count people rather than servers. */
  visitorIp?: string;
  city?: string;
  categorySlug?: string;
  query?: string;
  date?: string;
  minPriceCents?: number;
  maxPriceCents?: number;
  maxDurationMinutes?: number;
  minRating?: number;
  wheelchairAccess?: boolean;
  sort?: CatalogSort;
  page?: number;
  perPage?: number;
  lang: TravellerLocale;
  pax?: number;
}

export async function searchCatalog(input: CatalogQuery): Promise<CatalogPage> {
  const params = new URLSearchParams({
    lang: input.lang,
    page: String(input.page ?? 1),
    pax: String(input.pax ?? 2),
    perPage: String(input.perPage ?? 24),
  });

  if (input.city) params.set('city', input.city);
  if (input.categorySlug) params.set('categorySlug', input.categorySlug);
  if (input.query) params.set('query', input.query);
  if (input.date) params.set('date', input.date);
  if (input.minPriceCents !== undefined) params.set('minPriceCents', String(input.minPriceCents));
  if (input.maxPriceCents !== undefined) params.set('maxPriceCents', String(input.maxPriceCents));
  if (input.maxDurationMinutes !== undefined) {
    params.set('maxDurationMinutes', String(input.maxDurationMinutes));
  }
  if (input.minRating !== undefined) params.set('minRating', String(input.minRating));
  // Only when true. `wheelchairAccess=false` and its absence mean the same
  // thing to the API, and sending it puts a parameter in the canonical URL that
  // narrows nothing — two addresses for one page, which is what splits ranking.
  if (input.wheelchairAccess) params.set('wheelchairAccess', 'true');
  if (input.sort && input.sort !== 'RECOMMENDED') params.set('sort', input.sort);

  // Date-specific results show remaining seats, so read a fresh count.
  return (
    (await get<CatalogPage>(
      `/catalog/experiences?${params}`,
      input.date ? 0 : 60,
      input.visitorIp,
    )) ?? { ...emptyPage(input), unavailable: true }
  );
}

export async function fetchExperience(
  slug: string,
  lang: TravellerLocale,
  visitorIp?: string,
): Promise<CatalogDetail | null> {
  return get<CatalogDetail>(
    `/catalog/experiences/${encodeURIComponent(slug)}?lang=${lang}`,
    300,
    visitorIp,
    true,
  );
}

export async function fetchDepartures(
  slug: string,
  pax = 2,
  visitorIp?: string,
  date?: string,
): Promise<Departure[]> {
  // Never cached. Seat counts move under concurrency, and a stale count shown
  // to fifty readers at once is fifty people told a departure is available that
  // filled a minute ago.
  return (
    (await get<Departure[]>(
      `/catalog/experiences/${encodeURIComponent(slug)}/departures?pax=${pax}${date ? '&from=' + encodeURIComponent(date) + '&days=1' : ''}`,
      0,
      visitorIp,
    )) ?? []
  );
}

export async function fetchRelated(
  slug: string,
  lang: TravellerLocale,
  visitorIp?: string,
): Promise<CatalogCard[]> {
  return (
    (await get<CatalogCard[]>(
      `/catalog/experiences/${encodeURIComponent(slug)}/related?lang=${lang}`,
      300,
      visitorIp,
    )) ?? []
  );
}

export interface ReviewItem {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  submittedAt: string;
  operatorReply: string | null;
  operatorRepliedAt: string | null;
}

/** Published reviews for one experience, most recent first. */
export async function fetchReviews(
  experienceId: string,
  visitorIp?: string,
): Promise<ReviewItem[]> {
  return (
    (await get<ReviewItem[]>(
      `/reviews/experiences/${encodeURIComponent(experienceId)}`,
      60,
      visitorIp,
    )) ?? []
  );
}

export interface CatalogCategory {
  slug: string;
  name: string;
  experiences: number;
}

/**
 * The categories with something for sale in them, named in the reader's
 * language — and, given a city, only those with something for sale *there*.
 *
 * The city is what turns a list of themes into an answer: "what can I do in
 * Chefchaouen" rather than "what does this platform sell". A theme offered on a
 * city page with nothing behind it in that city is a dead end the reader finds
 * by clicking.
 */
export async function fetchCategories(
  lang: TravellerLocale,
  visitorIp?: string,
  city?: string,
): Promise<CatalogCategory[]> {
  const params = new URLSearchParams({ lang });
  if (city) params.set('city', city);

  // An hour. These change when the platform adds a category, not when inventory
  // moves, and this list is rendered on every catalogue page.
  return (await get<CatalogCategory[]>(`/catalog/categories?${params}`, 3600, visitorIp)) ?? [];
}

export interface CatalogCity {
  city: string;
  experiences: number;
}

/**
 * The departure cities, with what is bookable in each.
 *
 * Read from the catalogue rather than from the fixed `CITIES` list in the site
 * configuration: that list is the navigation the SEO plan publishes, this is
 * what is actually for sale today. A count nobody can verify is decoration, and
 * a city offered with nothing behind it is a dead end.
 */
export async function fetchCities(visitorIp?: string): Promise<CatalogCity[]> {
  return (await get<CatalogCity[]>('/catalog/cities', 3600, visitorIp)) ?? [];
}

export interface CatalogActivity {
  bookings: number;
  windowDays: number;
}

/**
 * What was actually booked over the last week, as one number.
 *
 * The proof the international catalogues print as a ticker of other people's
 * purchases. This is deliberately only a count: no experience, no city, no
 * hour, and the API returns zero rather than a figure small enough to point at
 * a single booking — in which case the line that reads this is not rendered at
 * all.
 */
export async function fetchActivity(visitorIp?: string): Promise<CatalogActivity> {
  return (
    (await get<CatalogActivity>('/catalog/activity', 900, visitorIp)) ?? {
      bookings: 0,
      windowDays: 7,
    }
  );
}

export interface DisplayCurrency {
  currency: string;
  referenceRate: number;
  marginBps: number;
  updatedAt: string;
}

/**
 * Currencies the site may show prices in (EF-165).
 *
 * Cached for an hour. Rates are entered by hand and move on the scale of a
 * week; a request per page view for four numbers would be paid for by every
 * visitor. An empty list is the correct answer when every rate has gone stale,
 * and the site then quotes dirhams — which is what it charges.
 */
export async function fetchCurrencies(visitorIp?: string): Promise<DisplayCurrency[]> {
  return (await get<DisplayCurrency[]>('/catalog/currencies', 3600, visitorIp)) ?? [];
}

export interface EditorialSummary {
  slug: string;
  filterValue: string;
  title: string;
  summary: string;
}

export interface EditorialPage extends EditorialSummary {
  kind: string;
  lang: string;
  body: string;
}

export type EditorialKind = 'destinations' | 'themes';

/**
 * Editorial pages, published from the back office (EF-143, EF-298).
 *
 * The marketing calendar puts these online two months before the booking funnel
 * opens, on the argument that a page published in month 4 starts earning
 * traffic in month 7. That makes them the pages with the longest lead time in
 * the product, and the ones that must render from HTML alone.
 */
export async function fetchEditorialIndex(
  kind: EditorialKind,
  lang: TravellerLocale,
  visitorIp?: string,
): Promise<EditorialSummary[]> {
  return (await get<EditorialSummary[]>(`/editorial/${kind}?lang=${lang}`, 900, visitorIp)) ?? [];
}

export async function fetchEditorialPage(
  kind: EditorialKind,
  slug: string,
  lang: TravellerLocale,
  visitorIp?: string,
): Promise<EditorialPage | null> {
  return get<EditorialPage>(
    `/editorial/${kind}/${encodeURIComponent(slug)}?lang=${lang}`,
    900,
    visitorIp,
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
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatDuration(minutes: number, locale: TravellerLocale): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  const unit = { fr: ['h', 'min'], en: ['h', 'min'], es: ['h', 'min'] }[locale];

  if (hours === 0) return `${rest} ${unit[1]}`;
  return rest === 0 ? `${hours} ${unit[0]}` : `${hours} ${unit[0]} ${rest}`;
}

/**
 * How far away something is, at the precision the figure deserves.
 *
 * Rounded to the hundred metres below a kilometre and to one decimal above it,
 * because the number is a straight line between two points and the reader will
 * walk a street plan. "1,2 km" is honest about being approximate; "1 187 m"
 * claims a precision the measurement does not have.
 */
export function formatDistance(meters: number, locale: TravellerLocale): string {
  if (meters < 1000) {
    return `${new Intl.NumberFormat(localeTag(locale)).format(Math.round(meters / 100) * 100)} m`;
  }

  const km = new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 1 }).format(
    meters / 1000,
  );

  return `${km} km`;
}

/**
 * The hour a departure leaves, and nothing else.
 *
 * The stamp on a catalogue tile has room for a time and no more; the full
 * sentence — weekday, date, hour — belongs on the detail page. Moroccan local
 * time for the same reason as `formatDeparture` below.
 */
export function formatDepartureTime(iso: string, locale: TravellerLocale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  }).format(new Date(iso));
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
  /** The listing, so the page can ask for its other departures (EF-167). */
  experienceSlug: string;
  /** Whether a self-service date change is still on the table, and why not. */
  change: { offered: true } | { offered: false; reason: string };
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
export async function fetchVoucher(
  reference: string,
  code: string,
  visitorIp?: string,
): Promise<VoucherView | null> {
  try {
    const response = await fetch(
      `${INTERNAL_API}/api/v1/voucher/${encodeURIComponent(reference)}?code=${encodeURIComponent(code)}`,
      { cache: 'no-store', headers: { accept: 'application/json', ...callerHeaders(visitorIp) } },
    );

    if (!response.ok) return null;
    return (await response.json()) as VoucherView;
  } catch {
    return null;
  }
}

export interface SlotQuote {
  title: string;
  startsAt: string;
  totalCents: number;
}

/**
 * What one departure costs for the chosen party.
 *
 * Priced on the server so the checkout page shows a real number before any
 * script runs — and so a reader with no JavaScript still sees what they would
 * be buying rather than an empty frame.
 *
 * The quote route reserves nothing, which is what makes it safe to call on
 * every page render: pricing and holding seats are deliberately separate steps.
 */
export async function quoteSlot(
  slotId: string,
  visitorIp?: string,
  adults = 2,
  locale: TravellerLocale = 'fr',
  privately = false,
): Promise<SlotQuote | null> {
  try {
    const response = await fetch(`${INTERNAL_API}/api/v1/checkout/quote`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...callerHeaders(visitorIp),
      },
      body: JSON.stringify({
        lines: [{ slotId, adults, children: 0, infants: 0, private: privately }],
        language: locale,
        isResident: false,
      }),
    });

    if (!response.ok) return null;

    const quote = (await response.json()) as {
      totalCents: number;
      lines: { title: string; startsAt: string }[];
    };

    const line = quote.lines[0];
    if (!line) return null;

    return { title: line.title, startsAt: line.startsAt, totalCents: quote.totalCents };
  } catch {
    return null;
  }
}

export interface OrderLine {
  bookingId: string;
  reference: string;
  title: string;
  startsAt: string;
  grossAmountCents: number;
  discountCents: number;
  status: string;
}

export interface OrderView {
  orderId: string;
  reference: string;
  status: string;
  totalCents: number;
  lines: OrderLine[];
}

/**
 * An order, by its id.
 *
 * The id, never the reference. `ASL-2026-0001235` is sequential because a
 * support agent has to be able to take it over the phone, so anyone holding one
 * can count to the next; the id is a random uuid, which makes this URL a
 * capability rather than a guess.
 */
export async function fetchOrder(orderId: string, visitorIp?: string): Promise<OrderView | null> {
  try {
    const response = await fetch(
      `${INTERNAL_API}/api/v1/checkout/orders/${encodeURIComponent(orderId)}`,
      { cache: 'no-store', headers: { accept: 'application/json', ...callerHeaders(visitorIp) } },
    );

    if (!response.ok) return null;
    return (await response.json()) as OrderView;
  } catch {
    return null;
  }
}
