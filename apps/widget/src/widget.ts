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
}

const COPY: Record<Locale, Copy> = {
  fr: {
    title: 'Réservez une expérience',
    loading: 'Chargement…',
    empty: 'Rien de disponible pour le moment.',
    error: 'Le widget n’a pas pu se charger.',
    from: 'à partir de',
    book: 'Réserver',
    poweredBy: 'Réservation via Aslivo',
  },
  en: {
    title: 'Book an experience',
    loading: 'Loading…',
    empty: 'Nothing available right now.',
    error: 'The widget could not load.',
    from: 'from',
    book: 'Book',
    poweredBy: 'Booking by Aslivo',
  },
  es: {
    title: 'Reserve una experiencia',
    loading: 'Cargando…',
    empty: 'Nada disponible por ahora.',
    error: 'El widget no se pudo cargar.',
    from: 'desde',
    book: 'Reservar',
    poweredBy: 'Reserva con Aslivo',
  },
};

const LOCALE_TAG: Record<Locale, string> = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES' };

function money(cents: number, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAG[locale], {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 0,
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
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    color: #181410;
    background: #ffffff;
    border: 1px solid #e2d9cc;
    border-radius: 0.75rem;
    padding: 1rem;
    max-width: 26rem;
    --aw-primary: #a63a20;
  }
  .aw-header { display: flex; align-items: center; gap: 0.6rem; margin-block-end: 0.75rem; }
  .aw-logo { max-height: 2rem; max-width: 6rem; object-fit: contain; }
  .aw-header h2 { margin: 0; font-size: 1.05rem; }
  .aw-status { margin: 0.5rem 0; font-size: 0.95rem; color: #5b5148; }
  .aw-status.aw-error { color: #a31c1c; }
  .aw-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.6rem; }
  .aw-item {
    display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
    padding: 0.6rem 0.75rem; border: 1px solid #e2d9cc; border-radius: 0.5rem;
  }
  .aw-item strong { display: block; font-size: 0.95rem; }
  .aw-meta { font-size: 0.8rem; color: #5b5148; }
  .aw-action { display: flex; flex-direction: column; align-items: flex-end; gap: 0.35rem; }
  .aw-price { font-size: 0.8rem; color: #5b5148; white-space: nowrap; }
  .aw-book {
    display: inline-flex; align-items: center; min-height: 36px; padding: 0 0.9rem;
    background: var(--aw-primary); color: #ffffff; text-decoration: none;
    border-radius: 0.4rem; font-weight: 600; font-size: 0.9rem; white-space: nowrap;
  }
  .aw-footer { margin: 0.75rem 0 0; font-size: 0.7rem; color: #a39a8c; text-align: right; }
`;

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
    if (config.theme.primaryColour)
      root.style.setProperty('--aw-primary', config.theme.primaryColour);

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

  const footer = document.createElement('p');
  footer.className = 'aw-footer';
  footer.textContent = copy.poweredBy;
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
  meta.textContent = `${formatDate(offer.starts_at, locale)} · ${offer.seats_remaining}`;
  info.appendChild(titleEl);
  info.appendChild(meta);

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
