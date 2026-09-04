'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import type { TravellerLocale } from '@aslivo/seo';
import { cityCenter } from '@/lib/site';

/**
 * "Find activities near where you are staying" (EF-146).
 *
 * A band on the city page, and the panel behind it. The band is what the page
 * costs: a heading and a button. The panel is mounted only once the button is
 * pressed, and Leaflet — which is the weight, not the panel — is imported
 * inside the effect that builds the map, so a page whose reason for existing
 * is search traffic never carries a map library into its critical path.
 *
 * The band sits above the catalogue rather than replacing it. A reader who has
 * not booked a hotel yet is the majority case, and for them the list below is
 * still the answer; this offers a second way through it, not a detour.
 *
 * Both halves of the weight are deferred, and by different means. Leaflet is
 * imported inside the effect that builds the map; the panel around it comes
 * through `next/dynamic` below. Together they keep this page's first load at
 * a heading and a button.
 */

/**
 * The panel, fetched when it is first opened.
 *
 * Written as `import(...).then(...)` rather than as an `async` function with
 * an `await` inside: the two are the same promise, but only the first is a
 * shape Next's compiler recognises as a dynamic import it must emit a chunk
 * for. `ssr: false` because the panel is Leaflet all the way down and there is
 * no server render of it worth having.
 *
 * `loading` is not decoration. Without it the region is empty until the chunk
 * lands, so a slow first open looks exactly like a button that does nothing.
 */
const NearbyMap = dynamic(() => import('@/components/nearby-map').then((m) => m.NearbyMap), {
  ssr: false,
  loading: () => <div className="nearby-placeholder" />,
});

const COPY: Record<TravellerLocale, { title: string; open: string; close: string }> = {
  fr: {
    title: 'Trouvez des activités à proximité de votre hébergement',
    open: 'Ouvrir la carte',
    close: 'Fermer la carte',
  },
  en: {
    title: 'Find activities near where you are staying',
    open: 'Open the map',
    close: 'Close the map',
  },
  es: {
    title: 'Encuentre actividades cerca de su alojamiento',
    open: 'Abrir el mapa',
    close: 'Cerrar el mapa',
  },
};

export function NearbyBand({
  apiUrl,
  lang,
  city,
}: {
  apiUrl: string;
  lang: TravellerLocale;
  /** The page's own city, which centres the map before any address is typed. */
  city: string;
}) {
  const [open, setOpen] = useState(false);
  const copy = COPY[lang];
  const [centerLng, centerLat] = cityCenter(city);

  return (
    <section className="nearby" aria-labelledby="nearby-heading">
      <div className="nearby-band">
        <span className="nearby-band-mark" aria-hidden="true" />

        <h3 id="nearby-heading">{copy.title}</h3>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="nearby-region"
        >
          {open ? copy.close : copy.open}
        </button>
      </div>

      {/*
        Unmounted rather than hidden when closed. Leaflet measures its container
        on creation, and a map built inside a `display: none` box lays its panes
        into a zero-height frame and stays blank until something forces a
        resize — so the map is built the moment it becomes visible, never
        before.
      */}
      <div id="nearby-region">
        {open ? (
          <NearbyMap
            apiUrl={apiUrl}
            lang={lang}
            city={city}
            centerLng={centerLng}
            centerLat={centerLat}
          />
        ) : null}
      </div>
    </section>
  );
}
