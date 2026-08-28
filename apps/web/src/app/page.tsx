import { permanentRedirect } from 'next/navigation';
import { site } from '@/lib/site';

/**
 * The bare root has no content of its own.
 *
 * It redirects to the default locale rather than rendering a copy of it: two
 * URLs serving the same page split the ranking signals between them.
 * Permanent, so the redirect is cached and the equity consolidates.
 */
export default function RootPage() {
  permanentRedirect(`/${site.defaultLocale}/`);
}
