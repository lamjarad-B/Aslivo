'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
// Type-only: erased at compile time, so the runtime module — and the `window`
// it touches on import — never reaches the server render.
import type { Circle, LayerGroup, Map as LeafletMap, Marker } from 'leaflet';
// The module itself, for the handle kept between the two effects: the one that
// builds the map loads Leaflet, and the one that redraws the pins needs it.
import type * as Leaflet from 'leaflet';
import { formatDistance, formatDuration, formatMoney, type ImageSource } from '@/lib/api';
import { CatalogueImage } from '@/components/catalogue-image';

/**
 * Activities around where the traveller is sleeping (EF-146).
 *
 * The catalogue's own map answers "what is on this screen". This answers a
 * question a reader arrives with already formed — *I am staying at this riad,
 * what can I do from there* — and the two need different tools. That one is a
 * viewport; this one is a point, a radius, and a list ordered by distance.
 *
 * Two ways in, because neither covers everybody. Typing an address is what a
 * reader reaches for, and it fails exactly when the accommodation is a riad
 * down an unnamed derb — which in a medina is not the edge case. Dragging the
 * marker always works, needs no upstream, and is the answer to "close, but it
 * is the next street".
 *
 * A client island, mounted only once the reader opens it. Leaflet needs a real
 * DOM, and the city page around it stays server-rendered: nothing here is in
 * the HTML a crawler reads, and nothing here is downloaded by a reader who
 * never taps the band.
 */

interface NearbyCard {
  slug: string;
  title: string;
  city: string;
  durationMinutes: number;
  wheelchairAccess: boolean;
  hotelPickup: boolean;
  imageUrl: string | null;
  imageAlt: string | null;
  imageSources: ImageSource[];
  fromPriceCents: number;
  ratingAverage: number | null;
  ratingCount: number;
  latitude: number;
  longitude: number;
  distanceMeters: number;
}

interface Place {
  name: string;
  latitude: number;
  longitude: number;
}

/** Where the traveller says they are, and what to call it on screen. */
interface Point {
  lat: number;
  lng: number;
  label: string | null;
}

const RADII = [1000, 3000, 10_000, 30_000] as const;
const DEFAULT_RADIUS = 3000;

/** The list beside the map; the whole radius would not fit on a phone screen. */
const LIMIT = 24;

/** Each row's photograph, at the two widths the panel actually lays out. */
const THUMB_SIZES = '(min-width: 64rem) 96px, 88px';

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    searchLabel: 'Adresse de votre hébergement',
    searchPlaceholder: 'Cherchez un lieu ou une adresse',
    searchSubmit: 'Chercher',
    radius: 'Rayon',
    dragHint: 'Vous pouvez aussi déplacer le repère sur la carte.',
    here: 'Votre hébergement',
    loading: 'Chargement…',
    mapLabel: 'Carte des activités à proximité',
    none: 'Aucune activité réservable dans ce rayon. Élargissez-le, ou déplacez le repère.',
    noPlace: 'Adresse introuvable. Essayez le nom de l’hôtel, ou déplacez le repère sur la carte.',
    placeError: 'La recherche d’adresse est momentanément indisponible. Déplacez le repère.',
    error: 'Les activités n’ont pas pu être chargées.',
    otherPlaces: 'Autres résultats',
    counted: '{n} activités à moins de {r}',
    countedOne: '{n} activité à moins de {r}',
    locate: 'Situer',
    from: 'À partir de',
    reviews: 'avis',
    away: 'à {d}',
  },
  en: {
    searchLabel: 'Your accommodation’s address',
    searchPlaceholder: 'Search for a place or an address',
    searchSubmit: 'Search',
    radius: 'Radius',
    dragHint: 'You can also drag the marker on the map.',
    here: 'Your accommodation',
    loading: 'Loading…',
    mapLabel: 'Map of nearby activities',
    none: 'Nothing bookable within this radius. Widen it, or move the marker.',
    noPlace: 'No such address. Try the hotel’s name, or drag the marker on the map.',
    placeError: 'Address lookup is unavailable right now. Drag the marker instead.',
    error: 'The activities could not be loaded.',
    otherPlaces: 'Other matches',
    counted: '{n} activities within {r}',
    countedOne: '{n} activity within {r}',
    locate: 'Show',
    from: 'From',
    reviews: 'reviews',
    away: '{d} away',
  },
  es: {
    searchLabel: 'Dirección de su alojamiento',
    searchPlaceholder: 'Busque un lugar o una dirección',
    searchSubmit: 'Buscar',
    radius: 'Radio',
    dragHint: 'También puede arrastrar el marcador en el mapa.',
    here: 'Su alojamiento',
    loading: 'Cargando…',
    mapLabel: 'Mapa de actividades cercanas',
    none: 'Nada reservable en este radio. Amplíelo o mueva el marcador.',
    noPlace: 'No se encuentra la dirección. Pruebe el nombre del hotel o arrastre el marcador.',
    placeError: 'La búsqueda de direcciones no está disponible. Arrastre el marcador.',
    error: 'No se pudieron cargar las actividades.',
    otherPlaces: 'Otros resultados',
    counted: '{n} actividades a menos de {r}',
    countedOne: '{n} actividad a menos de {r}',
    locate: 'Ubicar',
    from: 'Desde',
    reviews: 'opiniones',
    away: 'a {d}',
  },
};

export function NearbyMap({
  apiUrl,
  lang,
  city,
  centerLng,
  centerLat,
}: {
  apiUrl: string;
  lang: TravellerLocale;
  /** The page's own city — a bias for the address lookup, never a filter. */
  city: string;
  centerLng: number;
  centerLat: number;
}) {
  const copy = COPY[lang];

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const circleRef = useRef<Circle | null>(null);
  const pinsRef = useRef<LayerGroup | null>(null);
  const leafletRef = useRef<typeof Leaflet | null>(null);

  // Read once, by the effect that builds the map. Held in a ref so moving the
  // marker never re-creates the map, and so that effect needs no dependency on
  // props which cannot change without the whole page navigating.
  const origin = useRef({ lng: centerLng, lat: centerLat, city });

  const [ready, setReady] = useState(false);
  const [point, setPoint] = useState<Point>({ lat: centerLat, lng: centerLng, label: city });
  const [radius, setRadius] = useState<number>(DEFAULT_RADIUS);

  const [cards, setCards] = useState<NearbyCard[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const [term, setTerm] = useState('');
  const [searching, setSearching] = useState(false);
  const [placeError, setPlaceError] = useState<'none' | 'unavailable' | null>(null);
  const [candidates, setCandidates] = useState<Place[]>([]);

  // --- The map itself, built once ------------------------------------------
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const container = containerRef.current;
      if (!container) return;

      try {
        const L = (await import('leaflet')).default;
        if (cancelled) return;

        leafletRef.current = L;

        const map = L.map(container, {
          center: [origin.current.lat, origin.current.lng],
          zoom: 13,
          // The panel scrolls inside a page, and a wheel that zooms the map
          // instead of scrolling past it traps the reader. Ctrl-wheel and the
          // buttons still zoom — Leaflet's own answer to this.
          scrollWheelZoom: false,
        });

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          // Required by OpenStreetMap's tile usage policy, not decoration.
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          maxZoom: 18,
        }).addTo(map);

        circleRef.current = L.circle([origin.current.lat, origin.current.lng], {
          radius: DEFAULT_RADIUS,
          className: 'nearby-radius',
        }).addTo(map);

        pinsRef.current = L.layerGroup().addTo(map);

        const marker = L.marker([origin.current.lat, origin.current.lng], {
          draggable: true,
          autoPan: true,
          icon: L.divIcon({ className: 'nearby-home', iconSize: [22, 22] }),
          keyboard: true,
          title: COPY[lang]['here'] as string,
        }).addTo(map);

        // Dragging is the fallback for every address a geocoder cannot place, so
        // it sets the search exactly as a found address does — including dropping
        // the label, which no longer describes where the marker is.
        marker.on('dragend', () => {
          const position = marker.getLatLng();
          setPoint({ lat: position.lat, lng: position.lng, label: null });
          setCandidates([]);
        });

        markerRef.current = marker;
        mapRef.current = map;
        setReady(true);
      } catch {
        // The map library failing to load leaves a framed grey box and no
        // explanation. Saying so is the difference between "this is broken"
        // and "this button does nothing".
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
      pinsRef.current = null;
      setReady(false);
    };
  }, [lang]);

  // --- What is around that point -------------------------------------------
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map) return;

    let cancelled = false;

    markerRef.current?.setLatLng([point.lat, point.lng]);
    circleRef.current?.setLatLng([point.lat, point.lng]);
    circleRef.current?.setRadius(radius);

    // Framed on the circle rather than on the pins: an empty radius still has
    // to show the reader *where* it found nothing.
    const bounds = circleRef.current?.getBounds();
    if (bounds) map.fitBounds(bounds, { padding: [24, 24] });

    setStatus('loading');

    void (async () => {
      try {
        const params = new URLSearchParams({
          lng: String(point.lng),
          lat: String(point.lat),
          radiusMeters: String(radius),
          limit: String(LIMIT),
          lang,
        });

        const response = await fetch(`${apiUrl}/api/v1/catalog/nearby?${params.toString()}`);
        if (!response.ok) throw new Error('bad status');

        const found = (await response.json()) as NearbyCard[];
        if (cancelled) return;

        setCards(found);
        setStatus('ready');

        const pins = pinsRef.current;
        if (!pins) return;

        pins.clearLayers();

        for (const card of found) {
          const pin = L.marker([card.latitude, card.longitude], {
            icon: L.divIcon({
              className: 'nearby-pin',
              // The only interpolated value is a price this component formatted
              // from a number, so no operator text reaches this string.
              // Everything a person wrote goes through the popup below, which
              // is assembled as DOM nodes.
              html: `<span>${formatMoney(card.fromPriceCents, lang)}</span>`,
            }),
            title: card.title,
          });

          pin.bindPopup(popupContent(card, lang, copy['from'] as string));
          pin.addTo(pins);
        }
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, point, radius, apiUrl, lang, copy]);

  // --- Resolving an address ------------------------------------------------
  const search = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const query = term.trim();
    if (query.length < 3) return;

    setSearching(true);
    setPlaceError(null);
    setCandidates([]);

    try {
      const params = new URLSearchParams({ q: query, city: origin.current.city, lang });
      const response = await fetch(`${apiUrl}/api/v1/catalog/places?${params.toString()}`);

      // 503 is the geocoder being down rather than the address being wrong, and
      // the reader is told which: one is worth retyping, the other is not.
      if (response.status === 503) {
        setPlaceError('unavailable');
        return;
      }

      if (!response.ok) throw new Error('bad status');

      const places = (await response.json()) as Place[];
      const first = places[0];

      if (!first) {
        setPlaceError('none');
        return;
      }

      setPoint({ lat: first.latitude, lng: first.longitude, label: shortName(first.name) });
      // The rest are offered rather than discarded: "Riad Yasmine" matches four
      // of them, and only the reader knows which one they booked.
      setCandidates(places.slice(1, 5));
    } catch {
      setPlaceError('unavailable');
    } finally {
      setSearching(false);
    }
  };

  const countLine = (cards.length === 1 ? copy['countedOne'] : copy['counted'])
    ?.replace('{n}', String(cards.length))
    .replace('{r}', formatDistance(radius, lang));

  return (
    <div className="nearby-panel">
      {/*
        Three regions, laid out by named grid areas rather than by source
        order: on a wide screen the controls and the list stack down the left
        of a full-height map, and on a phone the map belongs between them —
        under the address field that moves it, above the list it explains.
        Ordering by area is what lets one tree do both.
      */}
      <div className="nearby-head">
        <form className="nearby-search" onSubmit={(event) => void search(event)}>
          <label htmlFor="nearby-address">{copy['searchLabel']}</label>

          <div className="nearby-search-row">
            <input
              id="nearby-address"
              type="search"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder={copy['searchPlaceholder']}
              maxLength={120}
              autoComplete="off"
            />
            {/*
              A submit button, and the lookup runs only from it. Firing on each
              keystroke would send eight requests to resolve one address — which
              OpenStreetMap's usage policy forbids outright, and which would
              spend the per-address budget before the reader finished typing.
            */}
            <button type="submit" className="btn btn-primary" disabled={searching}>
              {searching ? copy['loading'] : copy['searchSubmit']}
            </button>
          </div>

          <p className="nearby-hint">{copy['dragHint']}</p>
        </form>

        {placeError === 'none' ? <p className="feedback">{copy['noPlace']}</p> : null}
        {placeError === 'unavailable' ? (
          <p className="feedback error">{copy['placeError']}</p>
        ) : null}

        {candidates.length > 0 ? (
          <div className="nearby-candidates">
            <p className="eyebrow">{copy['otherPlaces']}</p>
            <ul>
              {candidates.map((place) => (
                <li key={`${place.latitude}:${place.longitude}`}>
                  <button
                    type="button"
                    onClick={() =>
                      setPoint({
                        lat: place.latitude,
                        lng: place.longitude,
                        label: shortName(place.name),
                      })
                    }
                  >
                    {shortName(place.name)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="nearby-controls">
          <p className="nearby-point">
            <span className="nearby-home-dot" aria-hidden="true" />
            {point.label ?? copy['here']}
          </p>

          <div className="field">
            <label htmlFor="nearby-radius">{copy['radius']}</label>
            <select
              id="nearby-radius"
              value={String(radius)}
              onChange={(event) => setRadius(Number(event.target.value))}
            >
              {RADII.map((value) => (
                <option key={value} value={value}>
                  {formatDistance(value, lang)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p aria-live="polite" className="results-count">
          {status === 'loading' ? copy['loading'] : countLine}
        </p>

        {status === 'error' ? <p className="feedback error">{copy['error']}</p> : null}

        {status === 'ready' && cards.length === 0 ? (
          <p className="feedback">{copy['none']}</p>
        ) : null}
      </div>

      <div ref={containerRef} className="nearby-map" aria-label={copy['mapLabel']} />

      <ul className="nearby-list">
        {cards.map((card) => (
          <li key={card.slug}>
            <Link href={`/${lang}/experiences/${card.slug}/`} className="nearby-row">
              {card.imageUrl ? (
                <CatalogueImage
                  src={card.imageUrl}
                  // Empty: the row is one link already named by the title
                  // beside it, and describing the photograph would make a
                  // screen reader announce the listing twice.
                  alt=""
                  sources={card.imageSources}
                  width={320}
                  height={200}
                  sizes={THUMB_SIZES}
                  loading="lazy"
                />
              ) : (
                <span className="nearby-thumb-empty" aria-hidden="true" />
              )}

              <span className="nearby-row-body">
                <b>{card.title}</b>

                <span className="nearby-facts">
                  {(copy['away'] as string).replace(
                    '{d}',
                    formatDistance(card.distanceMeters, lang),
                  )}
                  <i>·</i>
                  {formatDuration(card.durationMinutes, lang)}
                </span>

                <span className="nearby-foot">
                  {card.ratingCount > 0 ? (
                    <span className="rating">
                      {/* Decoration; the figure and the count carry the
                            meaning, so nothing is lost without it (WCAG 1.4.1). */}
                      <span className="star" aria-hidden="true">
                        ★
                      </span>
                      <b>{card.ratingAverage?.toFixed(1)}</b>
                      <span className="muted">
                        ({card.ratingCount} {copy['reviews']})
                      </span>
                    </span>
                  ) : (
                    <span />
                  )}

                  <span className="price">
                    <span className="from">{copy['from']} </span>
                    {/* data-mad: the currency switch annotates these and reads
                          the figure from the attribute rather than parsing three
                          locales of formatted text back out of the DOM. */}
                    <strong data-mad={card.fromPriceCents}>
                      {formatMoney(card.fromPriceCents, lang)}
                    </strong>
                  </span>
                </span>
              </span>
            </Link>

            {/*
                Outside the link, deliberately: a button nested in an anchor is
                invalid markup, and a keyboard reaches neither reliably.
              */}
            <button
              type="button"
              className="nearby-locate"
              onClick={() => mapRef.current?.setView([card.latitude, card.longitude], 16)}
            >
              {copy['locate']}
              <span className="sr-only"> — {card.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The popup, built as DOM nodes rather than an HTML string.
 *
 * `bindPopup` renders whatever markup a string carries, and the title here is
 * an operator's own text.
 */
function popupContent(card: NearbyCard, lang: TravellerLocale, fromLabel: string): HTMLElement {
  const wrapper = document.createElement('div');

  const link = document.createElement('a');
  link.href = `/${lang}/experiences/${encodeURIComponent(card.slug)}/`;
  link.textContent = card.title;
  wrapper.appendChild(link);

  wrapper.appendChild(document.createElement('br'));
  wrapper.appendChild(
    document.createTextNode(
      `${fromLabel} ${formatMoney(card.fromPriceCents, lang)} · ${formatDistance(card.distanceMeters, lang)}`,
    ),
  );

  return wrapper;
}

/**
 * A geocoder's display name is a postal address with the country on the end.
 * The reader is picking between four riads, and the first two segments are what
 * tells them apart.
 */
function shortName(name: string): string {
  return name.split(',').slice(0, 2).join(', ').trim();
}
