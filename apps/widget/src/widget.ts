/**
 * The embeddable widget (EF-239).
 *
 * Loaded with one `<script>` tag on a domain the platform does not control:
 *
 *   <script src="https://widget.aslivo.ma/widget.js" data-slug="riad-atlas"></script>
 *
 * Everything here follows from that. No dependency on any library already on
 * the host page — this ships its own, small, dependency-free runtime. Markup
 * renders inside a Shadow DOM, so neither the host page's styles nor this
 * widget's can leak across that boundary in either direction. And a failed
 * fetch degrades to a plain sentence instead of a half-built widget, because
 * the person looking at it is a hotel's guest, not this platform's developer.
 *
 * The origin the browser sends with every request is the widget's actual
 * credential (`WidgetService.resolve`); nothing here needs to prove who it is
 * beyond running on the domain the establishment registered.
 */

import {
  availabilityTokens,
  BLANC,
  COMPLET,
  contrast,
  ENCRE,
  FILET,
  GRIS,
  LIBRE,
  markSvg,
  RADIUS,
  SIENNE,
  TENSION_TEXTE,
} from '@aslivo/brand';

const API_ORIGIN = (
  (import.meta.env['VITE_API_URL'] as string | undefined) ?? 'http://localhost:3101'
).replace(/\/+$/, '');
const WEB_ORIGIN = (
  (import.meta.env['VITE_WEB_URL'] as string | undefined) ?? 'http://localhost:3100'
).replace(/\/+$/, '');

type Locale = 'fr' | 'en' | 'es';

interface WidgetConfig {
  hotelName: string;
  theme: { primaryColour?: string; logoUrl?: string; locale?: Locale };
}

interface OfferRow {
  slot_id: string;
  title: string;
  starts_at: string;
  seats_remaining: number;
  /** Lets the gauge apply the charter's real threshold instead of falling
      back to an absolute count — see the matching field on the API side. */
  capacity: number;
  unit_price_cents: string;
}

interface Copy {
  title: string;
  loading: string;
  empty: string;
  error: string;
  from: string;
  book: string;
  poweredBy: string;
  /* The gauge is written as well as coloured — never the colour alone. */
  seatsLeft: string;
  lastSeats: string;
  full: string;
}

const COPY: Record<Locale, Copy> = {
  fr: {
    title: 'Réservez une expérience',
    loading: 'Chargement…',
    empty: 'Rien de disponible pour le moment.',
    error: 'Le widget n’a pas pu se charger.',
    from: 'Pour 2 personnes',
    book: 'Réserver',
    poweredBy: 'Réservation via Aslivo',
    seatsLeft: 'places',
    lastSeats: 'dernières places',
    full: 'complet',
  },
  en: {
    title: 'Book an experience',
    loading: 'Loading…',
    empty: 'Nothing available right now.',
    error: 'The widget could not load.',
    from: 'For 2 people',
    book: 'Book',
    poweredBy: 'Booking by Aslivo',
    seatsLeft: 'seats',
    lastSeats: 'last seats',
    full: 'full',
  },
  es: {
    title: 'Reserve una experiencia',
    loading: 'Cargando…',
    empty: 'Nada disponible por ahora.',
    error: 'El widget no se pudo cargar.',
    from: 'Para 2 personas',
    book: 'Reservar',
    poweredBy: 'Reserva con Aslivo',
    seatsLeft: 'plazas',
    lastSeats: 'últimas plazas',
    full: 'completo',
  },
};

const LOCALE_TAG: Record<Locale, string> = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES' };

function money(cents: number, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAG[locale], {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  }).format(new Date(iso));
}

const BASE_CSS = `
  :host, .aw-root { all: initial; }
  .aw-root {
    display: block;
    /*
     * A system stack, not the charter's Archivo, and not by oversight: a
     * font face declared inside a shadow root is ignored by every engine —
     * faces resolve against the outer document, which this widget does not
     * own. Loading one would mean writing a rule into a host page the platform
     * has no business touching. The charter's colour, spacing and radius all
     * survive the shadow boundary; its faces cannot.
     */
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    font-size: 16px;
    line-height: 1.5;
    color: ${ENCRE};
    background: ${BLANC};
    border: 1px solid ${FILET};
    border-radius: ${RADIUS};
    padding: 16px;
    max-width: 26rem;
    --aw-primary: ${SIENNE};
    /* Recomputed against the establishment's own colour — see labelOn. */
    --aw-on-primary: ${BLANC};
  }
  .aw-header { display: flex; align-items: center; gap: 8px; margin-block-end: 12px; }
  .aw-logo { max-height: 2rem; max-width: 6rem; object-fit: contain; }
  .aw-header h2 { margin: 0; font-size: 1.05rem; font-weight: 600; }
  .aw-status { margin: 8px 0; font-size: 0.95rem; color: ${GRIS}; }
  .aw-status.aw-error { color: ${COMPLET}; }
  .aw-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .aw-item {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 12px; border: 1px solid ${FILET}; border-radius: ${RADIUS};
  }
  .aw-item strong { display: block; font-size: 0.95rem; font-weight: 600; }
  .aw-meta { font-size: 0.8rem; color: ${GRIS}; }
  /*
   * The gauge, and the rule that travels with it: the colour never carries the
   * state alone, so the seat count is always written beside the dot. Around
   * 8 % of men distinguish red from green poorly, and this runs on a hotel's
   * page in a hall that is sometimes very brightly lit.
   */
  .aw-seats { font-size: 0.8rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .aw-seats::before {
    content: ''; display: inline-block; width: 0.5em; height: 0.5em;
    border-radius: 50%; margin-inline-end: 0.4em; background: currentcolor;
  }
  .aw-seats-libre { color: ${LIBRE}; }
  .aw-seats-tension { color: ${TENSION_TEXTE}; }
  .aw-seats-complet { color: ${COMPLET}; }
  .aw-action { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  .aw-price { font-size: 0.8rem; color: ${GRIS}; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .aw-book {
    display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px;
    background: var(--aw-primary); color: var(--aw-on-primary); text-decoration: none;
    border-radius: ${RADIUS}; font-weight: 500; font-size: 0.9rem; white-space: nowrap;
  }
  .aw-book:focus-visible { outline: 3px solid ${ENCRE}; outline-offset: 2px; }
  .aw-footer {
    margin: 12px 0 0; font-size: 0.7rem; color: ${GRIS};
    display: flex; align-items: center; justify-content: flex-end; gap: 4px;
  }
  .aw-footer svg { height: 1.1em; width: auto; display: block; }
`;

/**
 * Pick the label colour for whatever the establishment set as its own.
 *
 * The widget is co-branded: it sits on a hotel's page and takes that hotel's
 * primary colour, which is the one place "une seule couleur de marque" gives
 * way to somebody else's. What cannot give way is legibility — a pale brand
 * colour with white on it is unreadable, and the person who loses by it is the
 * hotel's guest. So the label is measured rather than assumed, and the ratio
 * decides between ink and white.
 */
function labelOn(background: string): string {
  try {
    return contrast(BLANC, background) >= contrast(ENCRE, background) ? BLANC : ENCRE;
  } catch {
    // An unparseable colour is a misconfigured establishment, not a reason to
    // render a button nobody can read.
    return BLANC;
  }
}

async function mount(script: HTMLScriptElement): Promise<void> {
  const slug = script.dataset['slug'];

  if (!slug) {
    console.error('[aslivo-widget] data-slug is required on the embed script tag.');
    return;
  }

  const targetId = script.dataset['target'];
  const host = (targetId && document.getElementById(targetId)) || createHostElement(script);

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = BASE_CSS;
  shadow.appendChild(style);

  const root = document.createElement('div');
  root.className = 'aw-root';
  shadow.appendChild(root);

  setStatus(root, COPY.fr.loading, false);

  let locale: Locale = 'fr';

  try {
    const config = await fetchJson<WidgetConfig>(
      `${API_ORIGIN}/api/v1/widget/${encodeURIComponent(slug)}/config`,
    );
    locale = config.theme.locale ?? 'fr';
    if (config.theme.primaryColour) {
      root.style.setProperty('--aw-primary', config.theme.primaryColour);
      root.style.setProperty('--aw-on-primary', labelOn(config.theme.primaryColour));
    }

    const offers = await fetchJson<OfferRow[]>(
      `${API_ORIGIN}/api/v1/widget/${encodeURIComponent(slug)}/offer?horizonDays=21&pax=2`,
    );

    render(root, config, offers, locale, slug);
  } catch {
    setStatus(root, COPY[locale].error, true);
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Widget request failed: ${url}`);
  return (await response.json()) as T;
}

function setStatus(root: HTMLElement, message: string, isError: boolean): void {
  root.innerHTML = '';
  const status = document.createElement('p');
  status.className = isError ? 'aw-status aw-error' : 'aw-status';
  status.setAttribute('role', isError ? 'alert' : 'status');
  status.textContent = message;
  root.appendChild(status);
}

function render(
  root: HTMLElement,
  config: WidgetConfig,
  offers: OfferRow[],
  locale: Locale,
  slug: string,
): void {
  const copy = COPY[locale];
  root.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'aw-header';

  if (config.theme.logoUrl) {
    const logo = document.createElement('img');
    logo.className = 'aw-logo';
    logo.src = config.theme.logoUrl;
    logo.alt = config.hotelName;
    header.appendChild(logo);
  }

  const title = document.createElement('h2');
  title.textContent = copy.title;
  header.appendChild(title);
  root.appendChild(header);

  if (offers.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'aw-status';
    empty.textContent = copy.empty;
    root.appendChild(empty);
  } else {
    const list = document.createElement('ul');
    list.className = 'aw-list';

    for (const offer of offers) {
      list.appendChild(renderItem(offer, locale, copy, slug));
    }

    root.appendChild(list);
  }

  /*
   * The attribution line carries the sign.
   *
   * This is the charter's Connect surface: the widget is the platform's only
   * appearance on a page it does not own, and the arch is what makes that
   * appearance the brand rather than a line of small grey text. Ink, not
   * sienne — the establishment's colour owns the button, and two brand colours
   * in one 26rem card is one too many.
   */
  const footer = document.createElement('p');
  footer.className = 'aw-footer';
  footer.innerHTML = markSvg(ENCRE);
  const credit = document.createElement('span');
  credit.textContent = copy.poweredBy;
  footer.appendChild(credit);
  root.appendChild(footer);
}

function renderItem(offer: OfferRow, locale: Locale, copy: Copy, slug: string): HTMLLIElement {
  const item = document.createElement('li');
  item.className = 'aw-item';

  const info = document.createElement('div');
  const titleEl = document.createElement('strong');
  titleEl.textContent = offer.title;
  const meta = document.createElement('span');
  meta.className = 'aw-meta';
  meta.textContent = formatDate(offer.starts_at, locale);

  /*
   * The seat count was a bare number after a middle dot, which told a guest
   * nothing: "· 2" reads as a quantity of something unnamed. The gauge names
   * it and colours it, applies the charter's real threshold now that capacity
   * travels with the payload, and the number stays written either way.
   */
  const gauge = availabilityTokens(offer.seats_remaining, offer.capacity);
  const seats = document.createElement('span');
  seats.className = `aw-seats aw-${gauge.className}`;
  seats.textContent =
    gauge.state === 'complet'
      ? copy.full
      : `${offer.seats_remaining} ${gauge.state === 'tension' ? copy.lastSeats : copy.seatsLeft}`;

  info.appendChild(titleEl);
  info.appendChild(meta);
  info.appendChild(seats);

  const action = document.createElement('div');
  action.className = 'aw-action';

  const price = document.createElement('span');
  price.className = 'aw-price';
  price.textContent = `${copy.from} ${money(Number(offer.unit_price_cents), locale)}`;

  const link = document.createElement('a');
  link.className = 'aw-book';
  // The slug travels with the link, because the booking completes on the
  // traveller site rather than here — by then the origin this widget
  // authenticates with is gone, and this is all that says the booking came
  // from an establishment's own page rather than an organic search.
  link.href =
    `${WEB_ORIGIN}/${locale}/reserver/?slot=${encodeURIComponent(offer.slot_id)}` +
    `&w=${encodeURIComponent(slug)}`;
  // A new tab, not the same one: the guest is reading the hotel's own page,
  // and completing a booking should not navigate them away from it.
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = copy.book;

  action.appendChild(price);
  action.appendChild(link);

  item.appendChild(info);
  item.appendChild(action);

  return item;
}

function createHostElement(script: HTMLScriptElement): HTMLElement {
  const div = document.createElement('div');
  script.insertAdjacentElement('afterend', div);
  return div;
}

// `document.currentScript` is only valid synchronously while this file is
// first parsed — reading it from inside any callback or after an `await`
// returns null, which is why it is captured here, at the top level, before
// anything asynchronous runs.
const currentScript = document.currentScript as HTMLScriptElement | null;

if (currentScript) {
  void mount(currentScript);
} else {
  console.error('[aslivo-widget] could not resolve its own <script> tag.');
}
