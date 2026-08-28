import type { MetadataRoute } from 'next';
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
    background_color: '#ffffff',
    theme_color: '#8a4b2a',
    // The voucher must be reachable in one tap at a meeting point.
    orientation: 'portrait',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
