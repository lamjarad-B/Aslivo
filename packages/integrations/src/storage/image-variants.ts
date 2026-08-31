import type Sharp from 'sharp';

/**
 * Responsive renditions of a catalogue photograph.
 *
 * The charter enforces a *minimum* of 1600 px on the long edge, and the
 * catalogue lays those files into a grid track about 200 CSS pixels wide. Left
 * alone that is roughly sixty times the pixels a phone shows, five times over
 * on a listing page — the Largest Contentful Paint, and the one thing a fast
 * server cannot offset.
 *
 * Generated once, in the worker, and stored beside the original. Resizing per
 * request would move the whole catalogue's image traffic onto the process that
 * has to answer inside ENF-04's budget.
 *
 * **`sharp` and not a hand-written parser.** Reading four file headers to learn
 * two numbers is a bounded problem worth owning — which is why `measureImage`
 * exists here after `image-size` proved unpatchable. Re-encoding JPEG, WebP and
 * AVIF is not that problem, and a hand-rolled encoder would be a far larger
 * attack surface than the library.
 */

/**
 * The widths worth generating, derived from what the pages actually render.
 *
 * `main` is capped at 42 rem and padded by 1.5 rem, so the content column never
 * exceeds 624 px. Cards sit in a `minmax(16rem, 1fr)` grid — two tracks of
 * ~300 CSS px on desktop, one full-width track on a phone. The gallery uses
 * `minmax(12rem, 1fr)` — three tracks of ~197 px on desktop.
 *
 * So the largest anything is ever *displayed* at is about 330 CSS px, which is
 * 990 device pixels on a three-times display. 1280 is the ceiling with headroom;
 * anything above it exists only to be thrown away by the browser.
 */
export const VARIANT_WIDTHS = [320, 480, 640, 960, 1280] as const;

/**
 * Delivery formats, in the order a browser should prefer them.
 *
 * A browser takes the first `<source>` whose type it supports, so this order is
 * the preference. AVIF first, WebP for the browsers that lack it, and the
 * original as the `<img src>` fallback so a browser that understands neither
 * still gets a picture.
 *
 * **The ordering is not yet settled by measurement.** AVIF usually wins on real
 * photographic content, which is why it leads — but on the synthetic image used
 * to check the pipeline it lost to WebP, and that image is blurred noise rather
 * than a photograph. Whether AVIF actually wins on Moroccan operators' files,
 * and whether the two quality constants below are perceptually matched, needs
 * real photographs to answer. If it turns out WebP wins, the fix is to swap
 * this array — the rest of the pipeline is indifferent.
 *
 * Either way the resize is where the gain is: roughly 95 % at the width a
 * catalogue card actually renders, before any format choice.
 */
export const VARIANT_FORMATS = ['avif', 'webp'] as const;

export type VariantFormat = (typeof VARIANT_FORMATS)[number];

export interface GeneratedVariant {
  format: VariantFormat;
  width: number;
  height: number;
  body: Buffer;
  contentType: string;
}

/**
 * Quality settings.
 *
 * 62 for AVIF and 76 for WebP are not the same number expressed twice: the two
 * scales are unrelated, and matched *perceptually* rather than numerically.
 * Both sit at the point where a further drop starts showing on skin and sky,
 * which is most of what a Moroccan experience photograph contains.
 */
const AVIF_QUALITY = 62;
const WEBP_QUALITY = 76;

/**
 * AVIF encoding effort, 0–9 — kept at the library's default of 4.
 *
 * Raising it buys a few percent of compression for several times the CPU, and
 * this runs five times per photograph. That cost is not free even in a
 * background job: it is paid on a queue shared with voucher delivery, and a
 * traveller waiting on a voucher should not sit behind a photograph being
 * squeezed for its last few kilobytes.
 */
const AVIF_EFFORT = 4;

const CONTENT_TYPES: Record<VariantFormat, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
};

/**
 * Loads sharp on first use, never at import.
 *
 * This module is re-exported from the package index, and the API imports the
 * package for its storage adapter — so a top-level import would pull libvips
 * and its native bindings into every API process, none of which will ever
 * encode an image. Only the worker reaches this line.
 *
 * Compiled to CommonJS, so the dynamic import becomes a deferred `require`
 * rather than a genuine ESM load. That is exactly the behaviour wanted here.
 */
let sharpModule: typeof Sharp | undefined;

async function loadSharp(): Promise<typeof Sharp> {
  sharpModule ??= (await import('sharp')).default;
  return sharpModule;
}

/**
 * Produces every rendition worth storing for one photograph.
 *
 * **Never upscales.** A width above the original's is skipped rather than
 * interpolated: an enlarged file is bigger than the original and no sharper, so
 * generating it would make the page slower in the name of making it faster. A
 * 1700 px original therefore yields widths up to 1280; a 1600 px one, the same.
 *
 * Returns them ordered by format then width, which is the order the `srcset`
 * wants and saves the caller a sort.
 */
export async function generateVariants(
  original: Buffer,
  options: { widths?: readonly number[]; formats?: readonly VariantFormat[] } = {},
): Promise<GeneratedVariant[]> {
  const widths = options.widths ?? VARIANT_WIDTHS;
  const formats = options.formats ?? VARIANT_FORMATS;

  const sharp = await loadSharp();

  // `failOn: 'error'` rather than the default: a truncated or malformed file
  // should fail the job loudly, not yield a half-decoded image that gets
  // published as though it were the operator's photograph.
  const source = sharp(original, { failOn: 'error' });
  const metadata = await source.metadata();

  const sourceWidth = metadata.width;
  if (!sourceWidth || !metadata.height) {
    throw new Error('Could not read the image dimensions');
  }

  const applicable = widths.filter((width) => width <= sourceWidth);

  // Every requested width is above the original's. Rare — the charter's floor
  // is 1600 — but a rule that returns nothing silently is worse than one that
  // returns the original size, so the largest useful rendition is still made.
  if (applicable.length === 0) applicable.push(sourceWidth);

  // Applies the EXIF orientation before it is discarded. sharp drops metadata
  // by default — which is wanted, since a phone writes GPS coordinates into it
  // and an operator shooting at a desert camp should not publish its location
  // as a side effect — but dropping the orientation without acting on it first
  // is what turns every portrait photograph taken on a phone sideways.
  //
  // Applied once, here, rather than once per rendition below: every clone
  // shares this decode instead of each re-parsing `original` from scratch.
  const rotated = source.rotate();

  const combinations = formats.flatMap((format) =>
    applicable.map((width) => ({ format, width })),
  );

  // In parallel, not one encode awaited before the next starts: up to ten
  // CPU-bound encodes (two formats × five widths) otherwise run strictly in
  // sequence, on a worker that has libvips' own thread pool to spread them
  // across instead.
  const variants = await Promise.all(
    combinations.map(async ({ format, width }) => {
      // `.clone()`, not a fresh pipeline built from scratch: a sharp instance
      // is consumed by its first output operation, so two outputs can never
      // share one instance directly — reusing one silently produces the
      // previous resize at the new format, a bug that looks like a caching
      // problem. Cloning is what lets every rendition below still share the
      // decode and the rotation above while staying independent of the others.
      const pipeline = rotated
        .clone()
        // `withoutEnlargement` is belt and braces beside the filter above; the
        // two guard different mistakes, and this one survives a caller passing
        // its own widths.
        .resize({ width, withoutEnlargement: true });

      const encoded =
        format === 'avif'
          ? pipeline.avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT })
          : pipeline.webp({ quality: WEBP_QUALITY });

      const { data, info } = await encoded.toBuffer({ resolveWithObject: true });

      return {
        format,
        width: info.width,
        height: info.height,
        body: data,
        contentType: CONTENT_TYPES[format],
      };
    }),
  );

  // `combinations` is already ordered by format then width, and `Promise.all`
  // preserves that order in its result — the order the `srcset` this feeds
  // wants, with no separate sort needed.
  return variants;
}

/**
 * Builds the `srcset` a `<picture>` needs, one entry per delivery format.
 *
 * Assembled here rather than in the page, so the format ordering and the width
 * descriptors have one definition. The `sizes` attribute is deliberately *not*
 * produced here: it describes the layout the image sits in, which this module
 * knows nothing about, and a wrong `sizes` makes a correct `srcset` useless.
 *
 * No sharp, so this is safe to call on the request path.
 */
export function buildImageSources(
  variants: readonly { format: string; width: number; url: string }[],
): { format: string; srcset: string }[] {
  const byFormat = new Map<string, { width: number; url: string }[]>();

  for (const variant of variants) {
    const bucket = byFormat.get(variant.format) ?? [];
    bucket.push({ width: variant.width, url: variant.url });
    byFormat.set(variant.format, bucket);
  }

  // Ordered by the preference list rather than by whatever came out of the
  // database: a browser takes the first `<source>` whose type it supports, so
  // the order *is* the preference.
  return VARIANT_FORMATS.filter((format) => byFormat.has(format)).map((format) => ({
    format: CONTENT_TYPES[format],
    srcset: byFormat
      .get(format)!
      .sort((left, right) => left.width - right.width)
      .map((variant) => `${variant.url} ${variant.width}w`)
      .join(', '),
  }));
}

/**
 * The storage key for one rendition, derived from the original's.
 *
 * `experiences/<id>/<uuid>.jpg` becomes `experiences/<id>/<uuid>.640.avif`. The
 * original keeps its key untouched, so nothing that already points at it breaks
 * — including a page rendered before the variants existed.
 */
export function variantKey(originalKey: string, format: VariantFormat, width: number): string {
  const base = originalKey.replace(/\.[^./]+$/, '');
  return `${base}.${width}.${format}`;
}
