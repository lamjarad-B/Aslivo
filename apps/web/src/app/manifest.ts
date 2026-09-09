import type { MetadataRoute } from 'next';
import { PAPIER, SIENNE } from '@aslivo/brand';
import { site } from '@/lib/site';

/**
 * PWA manifest.
 *
 * Installable from the browser, with no app store in the way. Many visitors
 * have no local SIM and use hotel wifi intermittently: a cached voucher serves
 * them better than an app they must download on an unstable connection —
 * roughly 80 % of the benefit for 15 % of the cost.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: site.name,
    short_name: site.name,
    description: 'Expériences et activités touristiques au Maroc',
    start_url: `/${site.defaultLocale}/`,
    display: 'standalone',
    // Paper and sienne, straight from the charter — not approximations of them.
    background_color: PAPIER,
    theme_color: SIENNE,
    // The voucher must be reachable in one tap at a meeting point.
    orientation: 'portrait',
    /*
     * The sign, as SVG first.
     *
     * One vector file covers every size an installer asks for, and the mark is
     * a flat silhouette with no interior detail — exactly the shape that costs
     * nothing to scale. The PNGs stay listed after it for the installers that
     * still refuse SVG; `purpose: 'maskable'` needs its own file because a
     * maskable icon is cropped to the launcher's shape and the arch cannot
     * carry the clear space the charter asks for once a circle is cut out of it.
     */
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
