import type { TravellerLocale } from '@aslivo/seo';
import type { CatalogCategory, CatalogSort } from '@/lib/api';
import { CITIES } from '@/lib/site';

/**
 * The catalogue's search, sort and filters (EF-140, EF-141, EF-142).
 *
 * A plain `<form method="get">`, rendered on the server, with no client
 * JavaScript at all. Three consequences follow, and each is the reason:
 *
 * - Every result set is a URL. A reader can share it, a crawler can follow it,
 *   and the back button works — none of which is true of filters that mutate
 *   state in the browser and never touch the address bar.
 * - It works before, during and without JavaScript. On a phone on a Moroccan
 *   3G cell that is not an edge case, it is the median visit.
 * - The submit button is real. A form that filters on change strands anybody
 *   using a keyboard or a screen reader, who has no way to set three fields
 *   before the page reloads under them.
 *
 * The city is a hidden field when the page is already scoped to one — the
 * destination pages — so a filter submitted from Marrakech stays in Marrakech
 * rather than silently widening to the whole country.
 */

export interface FilterValues {
  city?: string;
  categorySlug?: string;
  query?: string;
  /**
   * The day and the party size, both arriving from the home page's search bar.
   *
   * They are read here rather than ignored: the bar asks four questions, and a
   * field that narrows nothing is a promise the results page breaks. Neither
   * has a control in this panel — they are carried through as hidden fields so
   * that applying a price filter does not silently widen the day back to all
   * of them.
   */
  date?: string;
  pax?: number;
  maxPriceCents?: number;
  maxDurationMinutes?: number;
  minRating?: number;
  wheelchairAccess?: boolean;
  sort: CatalogSort;
}

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    legend: 'Affiner la recherche',
    search: 'Rechercher',
    searchHint: 'Un mot du titre : cuisine, désert, surf…',
    city: 'Ville',
    anyCity: 'Partout au Maroc',
    category: 'Catégorie',
    anyCategory: 'Toutes',
    maxPrice: 'Prix maximum (MAD)',
    maxDuration: 'Durée maximum',
    anyDuration: 'Peu importe',
    minRating: 'Note minimale',
    anyRating: 'Toutes les notes',
    access: 'Accessible en fauteuil roulant',
    sort: 'Trier par',
    submit: 'Appliquer',
    reset: 'Effacer les filtres',
    halfDay: 'Une demi-journée (4 h)',
    day: 'Une journée (8 h)',
    hours2: '2 heures',
    stars4: '4 étoiles et plus',
    stars45: '4,5 étoiles et plus',
  },
  en: {
    legend: 'Narrow the search',
    search: 'Search',
    searchHint: 'A word from the title: cooking, desert, surf…',
    city: 'City',
    anyCity: 'Anywhere in Morocco',
    category: 'Category',
    anyCategory: 'All',
    maxPrice: 'Maximum price (MAD)',
    maxDuration: 'Maximum length',
    anyDuration: 'Any',
    minRating: 'Minimum rating',
    anyRating: 'Any rating',
    access: 'Wheelchair accessible',
    sort: 'Sort by',
    submit: 'Apply',
    reset: 'Clear filters',
    halfDay: 'Half a day (4 h)',
    day: 'A full day (8 h)',
    hours2: '2 hours',
    stars4: '4 stars and up',
    stars45: '4.5 stars and up',
  },
  es: {
    legend: 'Afinar la búsqueda',
    search: 'Buscar',
    searchHint: 'Una palabra del título: cocina, desierto, surf…',
    city: 'Ciudad',
    anyCity: 'Todo Marruecos',
    category: 'Categoría',
    anyCategory: 'Todas',
    maxPrice: 'Precio máximo (MAD)',
    maxDuration: 'Duración máxima',
    anyDuration: 'Cualquiera',
    minRating: 'Valoración mínima',
    anyRating: 'Cualquier valoración',
    access: 'Accesible en silla de ruedas',
    sort: 'Ordenar por',
    submit: 'Aplicar',
    reset: 'Borrar filtros',
    halfDay: 'Media jornada (4 h)',
    day: 'Un día (8 h)',
    hours2: '2 horas',
    stars4: '4 estrellas o más',
    stars45: '4,5 estrellas o más',
  },
};

const SORT_LABELS: Record<TravellerLocale, Record<CatalogSort, string>> = {
  fr: {
    RECOMMENDED: 'Recommandé',
    PRICE_ASC: 'Prix croissant',
    PRICE_DESC: 'Prix décroissant',
    RATING: 'Les mieux notés',
    DEPARTURE: 'Prochain départ',
    DURATION: 'Les plus courts',
  },
  en: {
    RECOMMENDED: 'Recommended',
    PRICE_ASC: 'Price, low to high',
    PRICE_DESC: 'Price, high to low',
    RATING: 'Best rated',
    DEPARTURE: 'Departing soonest',
    DURATION: 'Shortest first',
  },
  es: {
    RECOMMENDED: 'Recomendado',
    PRICE_ASC: 'Precio de menor a mayor',
    PRICE_DESC: 'Precio de mayor a menor',
    RATING: 'Mejor valorados',
    DEPARTURE: 'Salida más próxima',
    DURATION: 'Más cortos primero',
  },
};

const SORTS: CatalogSort[] = [
  'RECOMMENDED',
  'PRICE_ASC',
  'PRICE_DESC',
  'RATING',
  'DEPARTURE',
  'DURATION',
];

export function CatalogueFilters({
  locale,
  action,
  values,
  categories,
  cityLocked = false,
}: {
  locale: TravellerLocale;
  /** Where the form submits — the same page, so its own URL carries the state. */
  action: string;
  values: FilterValues;
  categories: CatalogCategory[];
  /** True on a destination page, where the city is the page rather than a filter. */
  cityLocked?: boolean;
}) {
  const copy = COPY[locale];
  const sortLabels = SORT_LABELS[locale];

  return (
    <form className="catalogue-filters" method="get" action={action}>
      <fieldset>
        <legend>{copy['legend']}</legend>

        {/*
          The day and the party size, carried rather than shown. They come from
          the search bar on the home page and this panel has no control for
          either; without these two lines, narrowing by price would throw away
          the date the reader asked for.
        */}
        {values.date ? <input type="hidden" name="date" value={values.date} /> : null}
        {values.pax !== undefined ? (
          <input type="hidden" name="pax" value={String(values.pax)} />
        ) : null}

        <div className="field grow">
          <label htmlFor="filter-query">{copy['search']}</label>
          <input
            id="filter-query"
            name="query"
            type="search"
            defaultValue={values.query ?? ''}
            placeholder={copy['searchHint']}
            maxLength={120}
          />
        </div>

        {cityLocked ? (
          values.city ? (
            <input type="hidden" name="city" value={values.city} />
          ) : null
        ) : (
          <div className="field">
            <label htmlFor="filter-city">{copy['city']}</label>
            <select id="filter-city" name="city" defaultValue={values.city ?? ''}>
              <option value="">{copy['anyCity']}</option>
              {CITIES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        )}

        {categories.length > 0 ? (
          <div className="field">
            <label htmlFor="filter-category">{copy['category']}</label>
            <select
              id="filter-category"
              name="categorySlug"
              defaultValue={values.categorySlug ?? ''}
            >
              <option value="">{copy['anyCategory']}</option>
              {categories.map((category) => (
                <option key={category.slug} value={category.slug}>
                  {category.name} ({category.experiences})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {/*
          Entered in dirhams and converted on the way out, because the label
          says MAD. A field labelled in dirhams whose value is centimes works
          until somebody types 400 and is shown everything under four dirhams.
        */}
        <div className="field">
          <label htmlFor="filter-price">{copy['maxPrice']}</label>
          <input
            id="filter-price"
            name="maxPrice"
            type="number"
            min={0}
            step={50}
            inputMode="numeric"
            defaultValue={
              values.maxPriceCents === undefined
                ? ''
                : String(Math.round(values.maxPriceCents / 100))
            }
          />
        </div>

        <div className="field">
          <label htmlFor="filter-duration">{copy['maxDuration']}</label>
          <select
            id="filter-duration"
            name="maxDurationMinutes"
            defaultValue={
              values.maxDurationMinutes === undefined ? '' : String(values.maxDurationMinutes)
            }
          >
            <option value="">{copy['anyDuration']}</option>
            <option value="120">{copy['hours2']}</option>
            <option value="240">{copy['halfDay']}</option>
            <option value="480">{copy['day']}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-rating">{copy['minRating']}</label>
          <select
            id="filter-rating"
            name="minRating"
            defaultValue={values.minRating === undefined ? '' : String(values.minRating)}
          >
            <option value="">{copy['anyRating']}</option>
            <option value="4">{copy['stars4']}</option>
            <option value="4.5">{copy['stars45']}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-sort">{copy['sort']}</label>
          <select id="filter-sort" name="sort" defaultValue={values.sort}>
            {SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {sortLabels[sort]}
              </option>
            ))}
          </select>
        </div>

        <div className="field checkbox">
          <input
            id="filter-access"
            name="wheelchairAccess"
            type="checkbox"
            value="true"
            defaultChecked={values.wheelchairAccess === true}
          />
          <label htmlFor="filter-access">{copy['access']}</label>
        </div>

        <div className="field actions">
          <button type="submit" className="btn btn-primary">
            {copy['submit']}
          </button>
          {/*
            A link rather than a reset button. `type="reset"` restores the
            fields the server rendered — which are the filters currently
            applied — so it appears to do nothing at all.
          */}
          <a className="btn btn-secondary" href={action}>
            {copy['reset']}
          </a>
        </div>
      </fieldset>
    </form>
  );
}

/**
 * Reads the filter state back out of a URL.
 *
 * Every value is bounded here rather than trusted onward: the API validates its
 * own input, but a page that forwards `maxPrice=1e9` makes a round trip to
 * learn what it could have refused itself.
 */
export function readFilters(query: Record<string, string | string[] | undefined>): FilterValues {
  const one = (key: string): string | undefined => {
    const value = query[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };

  const positive = (key: string, max: number): number | undefined => {
    const raw = one(key);
    if (raw === undefined) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : undefined;
  };

  const city = one('city');
  const categorySlug = one('categorySlug');
  const text = one('query');
  // ISO calendar day, validated by shape rather than parsed: `new Date` accepts
  // enough near-misses that a typed URL could reach the API as something it has
  // to guess at.
  const rawDate = one('date');
  const date = rawDate !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;
  const pax = positive('pax', 40);
  const maxPriceMad = positive('maxPrice', 100_000);
  const maxDurationMinutes = positive('maxDurationMinutes', 10_080);
  const minRating = positive('minRating', 5);
  const sort = one('sort');

  return {
    ...(city ? { city } : {}),
    ...(categorySlug ? { categorySlug } : {}),
    ...(text ? { query: text.slice(0, 120) } : {}),
    ...(date ? { date } : {}),
    ...(pax !== undefined ? { pax: Math.round(pax) } : {}),
    ...(maxPriceMad !== undefined ? { maxPriceCents: Math.round(maxPriceMad * 100) } : {}),
    ...(maxDurationMinutes !== undefined ? { maxDurationMinutes } : {}),
    ...(minRating !== undefined ? { minRating } : {}),
    ...(one('wheelchairAccess') === 'true' ? { wheelchairAccess: true } : {}),
    sort: SORTS.includes(sort as CatalogSort) ? (sort as CatalogSort) : 'RECOMMENDED',
  };
}

/**
 * The filter state as query parameters, for a pager link or a canonical URL.
 *
 * Rebuilt from the parsed values rather than passed through from the incoming
 * URL, so an unknown parameter somebody appended does not travel with every
 * link on the page.
 */
export function filterParams(values: FilterValues, includeCity: boolean): URLSearchParams {
  const params = new URLSearchParams();

  if (includeCity && values.city) params.set('city', values.city);
  if (values.categorySlug) params.set('categorySlug', values.categorySlug);
  if (values.query) params.set('query', values.query);
  if (values.date) params.set('date', values.date);
  if (values.pax !== undefined) params.set('pax', String(values.pax));
  if (values.maxPriceCents !== undefined) {
    params.set('maxPrice', String(Math.round(values.maxPriceCents / 100)));
  }
  if (values.maxDurationMinutes !== undefined) {
    params.set('maxDurationMinutes', String(values.maxDurationMinutes));
  }
  if (values.minRating !== undefined) params.set('minRating', String(values.minRating));
  if (values.wheelchairAccess) params.set('wheelchairAccess', 'true');
  if (values.sort !== 'RECOMMENDED') params.set('sort', values.sort);

  return params;
}

/** Whether anything at all is narrowing the catalogue — for the results count. */
export function hasActiveFilters(values: FilterValues): boolean {
  return (
    values.query !== undefined ||
    values.categorySlug !== undefined ||
    values.date !== undefined ||
    values.pax !== undefined ||
    values.maxPriceCents !== undefined ||
    values.maxDurationMinutes !== undefined ||
    values.minRating !== undefined ||
    values.wheelchairAccess === true
  );
}
