'use client';

import { useState, type ReactNode } from 'react';
import type { TravellerLocale } from '@aslivo/seo';
import { ExperiencesMap } from '@/components/experiences-map';
import { CITY_COORDS } from '@/lib/site';

/**
 * List / map toggle for the catalogue (EF-146).
 *
 * The list is what the server already rendered — `children` — so a reader or
 * a crawler with no JavaScript sees it exactly as before; this only adds a
 * second view on top; nothing about the first-load HTML depends on it.
 */

const COPY: Record<TravellerLocale, { list: string; map: string }> = {
  fr: { list: 'Voir la liste', map: 'Voir sur la carte' },
  en: { list: 'Show list', map: 'Show on map' },
  es: { list: 'Ver la lista', map: 'Ver en el mapa' },
};

export function CatalogueViewToggle({
  apiUrl,
  lang,
  city,
  children,
}: {
  apiUrl: string;
  lang: TravellerLocale;
  city?: string;
  children: ReactNode;
}) {
  const [view, setView] = useState<'list' | 'map'>('list');
  const copy = COPY[lang];
  const [centerLng, centerLat] = cityCoords(city);

  return (
    <div>
      <p className="view-toggle">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setView(view === 'list' ? 'map' : 'list')}
        >
          {view === 'list' ? copy.map : copy.list}
        </button>
      </p>

      {view === 'list' ? (
        children
      ) : (
        <ExperiencesMap apiUrl={apiUrl} lang={lang} centerLng={centerLng} centerLat={centerLat} />
      )}
    </div>
  );
}

function cityCoords(city: string | undefined): [number, number] {
  if (city && Object.prototype.hasOwnProperty.call(CITY_COORDS, city)) {
    return CITY_COORDS[city as keyof typeof CITY_COORDS];
  }

  return CITY_COORDS.Marrakech;
}
