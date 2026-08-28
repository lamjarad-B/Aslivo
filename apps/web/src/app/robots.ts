import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';

/**
 * Evaluated per request, never baked into the build.
 *
 * A static robots.txt is decided when the image is built, so every environment
 * running that image inherits the same answer. A staging deployment would then
 * be indexable, compete with production for the same queries, and can outrank
 * it — the site becomes its own competitor.
 */
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  // An explicit flag rather than NODE_ENV: production builds run in staging
  // too, and "is this the public site" is a different question from "is this a
  // production build".
  const allowIndexing = process.env['ALLOW_INDEXING'] === 'true';

  if (!allowIndexing) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // Internal result pages are thin and near-duplicate; indexing them
      // dilutes the pages that actually deserve to rank.
      disallow: ['/api/', '/*?'],
    },
    sitemap: new URL('/sitemap.xml', site.url).toString(),
  };
}
