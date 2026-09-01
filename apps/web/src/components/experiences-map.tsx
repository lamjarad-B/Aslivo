'use client';

import { useEffect, useRef, useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';
// Type-only: erased at compile time, so it never pulls the runtime module
// (and the `window` reference inside it) into the server render.
import type { Map as LeafletMap } from 'leaflet';
import { formatMoney } from '@/lib/api';

/**
 * The interactive map (EF-146).
 *
 * A client island, deliberately: Leaflet needs a real DOM and re-queries the
 * API as the reader pans, neither of which a server component can do. The
 * catalogue page around it stays server-rendered — this mounts only once a
 * reader asks to see the map, never on the page's own load.
 *
 * `/catalog/map` refuses a viewport wider than ten degrees (Morocco itself
 * spans about thirteen), so this never asks for the whole country in one
 * call. It starts on the city being browsed, or Marrakech, and follows the
 * reader from there.
 */

interface Pin {
  slug: string;
  title: string;
  longitude: number;
  latitude: number;
  fromPriceCents: number;
}

const COPY: Record<TravellerLocale, { loading: string; error: string; from: string }> = {
  fr: {
    loading: 'Chargement de la carte…',
    error: 'La carte n’a pas pu être chargée.',
    from: 'À partir de',
  },
  en: { loading: 'Loading the map…', error: 'The map could not be loaded.', from: 'From' },
  es: { loading: 'Cargando el mapa…', error: 'No se pudo cargar el mapa.', from: 'Desde' },
};

export function ExperiencesMap({
  apiUrl,
  lang,
  centerLng,
  centerLat,
}: {
  apiUrl: string;
  lang: TravellerLocale;
  centerLng: number;
  centerLat: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const copy = COPY[lang];

  useEffect(() => {
    let cancelled = false;
    let map: LeafletMap | undefined;

    void (async () => {
      const container = containerRef.current;
      if (!container) return;

      const L = (await import('leaflet')).default;
      if (cancelled) return;

      map = L.map(container, { center: [centerLat, centerLng], zoom: 7 });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        // Required by OpenStreetMap's tile usage policy, not decoration.
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 18,
      }).addTo(map);

      const markers = L.layerGroup().addTo(map);

      const load = async () => {
        if (!map) return;
        const bounds = map.getBounds();

        // Clamped to the API's own ten-degree ceiling around the viewport's
        // centre, rather than sent as-is and refused: a reader who zooms out
        // gets the widest window the map can actually show, not an error.
        const box = shrinkToMax(
          bounds.getWest(),
          bounds.getSouth(),
          bounds.getEast(),
          bounds.getNorth(),
          9.5,
        );

        try {
          const params = new URLSearchParams({
            west: String(box.west),
            south: String(box.south),
            east: String(box.east),
            north: String(box.north),
            lang,
          });

          const response = await fetch(`${apiUrl}/api/v1/catalog/map?${params.toString()}`);
          if (!response.ok) throw new Error('bad status');

          const pins = (await response.json()) as Pin[];
          if (cancelled) return;

          markers.clearLayers();
          for (const pin of pins) {
            const icon = L.divIcon({ className: 'map-pin', iconSize: [16, 16] });
            const marker = L.marker([pin.latitude, pin.longitude], { icon });
            // Built as DOM nodes, not an HTML string: `pin.title` is an
            // operator's own text, and Leaflet's `bindPopup` will happily
            // render whatever markup a string carries.
            marker.bindPopup(popupContent(pin, lang, copy.from));
            marker.addTo(markers);
          }

          setStatus('ready');
        } catch {
          if (!cancelled) setStatus('error');
        }
      };

      map.on('moveend', () => void load());
      await load();
    })();

    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [apiUrl, lang, centerLng, centerLat]);

  return (
    <div>
      {status === 'error' ? <p className="feedback error">{copy.error}</p> : null}
      <div ref={containerRef} className="experiences-map" aria-label={copy.loading} />
    </div>
  );
}

function popupContent(pin: Pin, lang: TravellerLocale, fromLabel: string): HTMLElement {
  const wrapper = document.createElement('div');

  const link = document.createElement('a');
  link.href = `/${lang}/experiences/${encodeURIComponent(pin.slug)}/`;
  link.textContent = pin.title;
  wrapper.appendChild(link);

  wrapper.appendChild(document.createElement('br'));
  wrapper.appendChild(
    document.createTextNode(`${fromLabel} ${formatMoney(pin.fromPriceCents, lang)}`),
  );

  return wrapper;
}

function shrinkToMax(
  west: number,
  south: number,
  east: number,
  north: number,
  maxSpan: number,
): { west: number; south: number; east: number; north: number } {
  const lngSpan = Math.min(east - west, maxSpan);
  const latSpan = Math.min(north - south, maxSpan);
  const lngCenter = (east + west) / 2;
  const latCenter = (north + south) / 2;

  return {
    west: Math.max(-180, lngCenter - lngSpan / 2),
    east: Math.min(180, lngCenter + lngSpan / 2),
    south: Math.max(-90, latCenter - latSpan / 2),
    north: Math.min(90, latCenter + latSpan / 2),
  };
}
