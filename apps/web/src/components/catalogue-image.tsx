import type { ImageSource } from '@/lib/api';

/**
 * A catalogue photograph, at a weight the device can actually use.
 *
 * Acceptance criterion 4. The photographic charter enforces a *minimum* of
 * 1600 px on the long edge; `main` is capped at 42 rem and the grids lay those
 * files into tracks of roughly 200 to 330 CSS pixels. Serving the original is
 * therefore tens of times the pixels a phone can show, and it is the Largest
 * Contentful Paint — the one number a 42 ms API response cannot improve.
 *
 * A server component. There is no state and no interaction here, and shipping
 * JavaScript to render an `<img>` would trade the metric this exists to fix for
 * a slightly tidier import.
 *
 * **Not** `next/image`. The photographs already sit on object storage behind a
 * public origin, and routing each one through the Next server to resize it
 * would put the whole catalogue's image traffic on the application — the exact
 * cost that generating renditions once, in the worker, exists to avoid.
 */

interface CatalogueImageProps {
  /** The original. Always set as `src`, so a browser with no AVIF or WebP still gets a picture. */
  src: string;
  alt: string;
  /** Empty until the worker has encoded the renditions; the original is then served alone. */
  sources: ImageSource[];
  /**
   * Intrinsic ratio, not display size.
   *
   * The CSS sets `width: 100%`, so these two numbers never decide how large the
   * image appears — they reserve the right amount of vertical space before the
   * file arrives. Omitting them is what makes a grid jump as photographs load,
   * which is Cumulative Layout Shift, the second of the three thresholds.
   */
  width: number;
  height: number;
  /**
   * How wide the image will actually be laid out, per breakpoint.
   *
   * The one attribute with no sensible default: a wrong `sizes` makes a correct
   * `srcset` useless, because the browser picks its rendition from this before
   * any stylesheet has been applied. Each caller states its own grid.
   */
  sizes: string;
  /**
   * `eager` for the one image above the fold, `lazy` for the rest.
   *
   * Deliberately explicit rather than defaulted. Lazy-loading the LCP element
   * delays the very measurement being optimised, and eager-loading a gallery
   * downloads twelve photographs nobody has scrolled to.
   */
  loading: 'eager' | 'lazy';
  /**
   * Raises the LCP candidate's priority. Only ever true for one image on a page.
   *
   * `loading="eager"` says "do not defer"; this says "fetch before the other
   * things that are also not deferred". On a fiche the first gallery image is
   * the largest element, and without it the browser discovers that only after
   * the stylesheet has resolved.
   */
  priority?: boolean;
  /** For a caller whose layout needs the `<img>` positioned or sized by CSS, e.g. the hero. */
  className?: string;
}

export function CatalogueImage({
  src,
  alt,
  sources,
  width,
  height,
  sizes,
  loading,
  priority = false,
  className,
}: CatalogueImageProps) {
  const img = (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      sizes={sizes}
      loading={loading}
      className={className}
      // `async` lets the browser paint text without waiting on image decoding.
      // Except for the LCP candidate, where decoding *is* the paint being
      // measured and deferring it would only move the wait.
      decoding={priority ? 'sync' : 'async'}
      {...(priority ? { fetchPriority: 'high' as const } : {})}
    />
  );

  // No renditions yet. A `<picture>` wrapping a single `<img>` would be
  // markup that decides nothing, so the plain element is returned instead.
  if (sources.length === 0) return img;

  return (
    <picture>
      {sources.map((source) => (
        <source key={source.format} type={source.format} srcSet={source.srcset} sizes={sizes} />
      ))}
      {img}
    </picture>
  );
}
