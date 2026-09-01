import type { TravellerLocale } from '@aslivo/seo';

/**
 * The meeting point, drawn (EF-107).
 *
 * Three tiles wide by two tall, fetched straight from OpenStreetMap as plain
 * `<img>` elements, with the marker placed by arithmetic. No map library, no
 * client JavaScript, no API key and no third-party script — which matters more
 * here than anywhere else on the site: the fiche is the page the SEO plan
 * spends four months earning traffic for, and a 40 KB map bundle would be paid
 * for by every visitor while the picture itself is a handful of images the
 * browser can start decoding immediately.
 *
 * The interactive map already in `experiences-map.tsx` is a different tool for
 * a different job — browsing a city, panning around. Here the reader wants one
 * answer: where is this. A static picture answers it faster.
 *
 * `img-src` already allows `*.tile.openstreetmap.org`; nothing else is needed.
 * The attribution is required by the tile usage policy and is not optional.
 */

const TILE = 256;
/** Close enough to read street names, wide enough to place the point in a quarter. */
const ZOOM = 15;
const COLUMNS = 3;
const ROWS = 2;

const COPY: Record<TravellerLocale, { label: string; open: string; attribution: string }> = {
  fr: {
    label: 'Carte du point de rendez-vous',
    open: 'Ouvrir dans une application de cartes',
    attribution: 'Fond de carte',
  },
  en: {
    label: 'Map of the meeting point',
    open: 'Open in a maps app',
    attribution: 'Map data',
  },
  es: {
    label: 'Mapa del punto de encuentro',
    open: 'Abrir en una aplicación de mapas',
    attribution: 'Cartografía',
  },
};

/** Web Mercator, in fractional tiles. The fraction is where inside a tile the point falls. */
function project(latitude: number, longitude: number, zoom: number): { x: number; y: number } {
  const scale = 2 ** zoom;
  const radians = (latitude * Math.PI) / 180;

  return {
    x: ((longitude + 180) / 360) * scale,
    y: ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * scale,
  };
}

export function MeetingMap({
  latitude,
  longitude,
  locale,
  title,
}: {
  latitude: number;
  longitude: number;
  locale: TravellerLocale;
  title: string;
}) {
  const copy = COPY[locale];
  const point = project(latitude, longitude, ZOOM);

  // The mosaic is centred on the tile containing the point, so the marker is
  // always well inside the picture rather than against an edge.
  const originX = Math.floor(point.x) - Math.floor(COLUMNS / 2);
  const originY = Math.floor(point.y) - Math.floor(ROWS / 2);

  const markerLeft = (point.x - originX) * TILE;
  const markerTop = (point.y - originY) * TILE;

  const tiles = [];
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const x = originX + column;
      const y = originY + row;
      // Only the vertical axis can run off the world; longitude wraps.
      if (y < 0 || y >= 2 ** ZOOM) continue;
      const wrapped = ((x % 2 ** ZOOM) + 2 ** ZOOM) % 2 ** ZOOM;
      tiles.push({
        key: `${x}:${y}`,
        x: column * TILE,
        y: row * TILE,
        url: `https://tile.openstreetmap.org/${ZOOM}/${wrapped}/${y}.png`,
      });
    }
  }

  // `geo:` is understood by every phone and opens whichever map app the reader
  // actually uses, rather than the one a marketplace would prefer. The OSM link
  // is the fallback a desktop browser can follow.
  const geo = `geo:${latitude},${longitude}?q=${latitude},${longitude}(${encodeURIComponent(title)})`;
  const osm = `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;

  return (
    <figure className="meeting-map">
      <div
        className="meeting-map-frame"
        style={{ width: `${COLUMNS * TILE}px`, height: `${ROWS * TILE}px` }}
        role="img"
        aria-label={copy['label']}
      >
        {tiles.map((tile) => (
          <img
            key={tile.key}
            src={tile.url}
            alt=""
            width={TILE}
            height={TILE}
            loading="lazy"
            decoding="async"
            style={{ left: `${tile.x}px`, top: `${tile.y}px` }}
          />
        ))}

        {/*
          Drawn in CSS rather than fetched. One fewer request, and it stays
          visible if a tile fails to load — which is the case where knowing
          roughly where the point sits still helps.
        */}
        <span
          className="meeting-map-pin"
          style={{ left: `${markerLeft}px`, top: `${markerTop}px` }}
          aria-hidden="true"
        />
      </div>

      <figcaption>
        <a href={geo} className="meeting-map-open">
          {copy['open']}
        </a>
        <small>
          {copy['attribution']} ©{' '}
          <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">
            OpenStreetMap
          </a>{' '}
          · <a href={osm}>osm.org</a>
        </small>
      </figcaption>
    </figure>
  );
}
