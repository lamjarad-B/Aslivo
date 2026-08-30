import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  VARIANT_WIDTHS,
  buildImageSources,
  generateVariants,
  variantKey,
} from './image-variants';

/**
 * The encoder, against real pixels.
 *
 * Every image here is produced by sharp rather than read from a fixture, so the
 * suite needs no binary files and the assertions are about dimensions that
 * genuinely exist. A stub of the right byte length would pass a header check
 * and prove nothing — the same reason the publish acceptance draws its own PNG.
 */

/** A photograph-shaped image of given dimensions, with actual content. */
async function image(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 120, b: 60 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('generateVariants', () => {
  it('produces every width below the original, in both delivery formats', async () => {
    const variants = await generateVariants(await image(2000, 1333));

    const avif = variants.filter((variant) => variant.format === 'avif');
    const webp = variants.filter((variant) => variant.format === 'webp');

    expect(avif.map((variant) => variant.width)).toEqual([...VARIANT_WIDTHS]);
    expect(webp.map((variant) => variant.width)).toEqual([...VARIANT_WIDTHS]);
  });

  it('never upscales', async () => {
    // Between two of the configured widths, so the boundary is exercised rather
    // than the easy case of an original below all of them.
    const variants = await generateVariants(await image(700, 500));

    expect(variants.every((variant) => variant.width <= 700)).toBe(true);
    expect(variants.some((variant) => variant.width === 640)).toBe(true);
    expect(variants.some((variant) => variant.width === 960)).toBe(false);
  });

  it('still produces a rendition when the original is smaller than every width', async () => {
    // The charter's floor makes this unreachable through the upload path, but a
    // rule that silently returns nothing is worse than one that returns the
    // original size — an empty result would read as "not generated yet" and
    // leave the row in the backlog for ever.
    const variants = await generateVariants(await image(200, 150));

    expect(variants.length).toBeGreaterThan(0);
    expect(variants.every((variant) => variant.width === 200)).toBe(true);
  });

  it('preserves the aspect ratio', async () => {
    const variants = await generateVariants(await image(1600, 900), { widths: [800] });

    for (const variant of variants) {
      expect(variant.height).toBe(450);
    }
  });

  it('produces a genuinely smaller file than the original', async () => {
    // The entire point of the exercise. A test that only checked dimensions
    // would pass on an encoder that resized and then wrote back a larger file.
    const original = await image(2000, 1333);
    const variants = await generateVariants(original, { widths: [640] });

    for (const variant of variants) {
      expect(variant.body.byteLength).toBeLessThan(original.byteLength);
    }
  });

  it('honours EXIF orientation instead of publishing the photograph sideways', async () => {
    // A portrait photograph from a phone: stored landscape with an EXIF tag
    // saying to rotate it. Dropping the tag without acting on it first is what
    // turns a whole catalogue sideways.
    const rotated = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: { r: 10, g: 90, b: 140 } },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const [variant] = await generateVariants(rotated, { widths: [400], formats: ['webp'] });

    // 6 means "rotate 90° clockwise", so the delivered image is portrait.
    expect(variant!.height).toBeGreaterThan(variant!.width);
  });

  it('refuses a file that is not a decodable image', async () => {
    await expect(generateVariants(Buffer.from('not an image at all'))).rejects.toThrow();
  });
});

describe('variantKey', () => {
  it('keeps the original key untouched and replaces only the extension', () => {
    expect(variantKey('experiences/abc/def.jpg', 'avif', 640)).toBe('experiences/abc/def.640.avif');
  });

  it('handles a key with dots in its path', () => {
    expect(variantKey('experiences/a.b/c.d.png', 'webp', 320)).toBe('experiences/a.b/c.d.320.webp');
  });
});

describe('buildImageSources', () => {
  it('orders formats by preference, not by database order', () => {
    const sources = buildImageSources([
      { format: 'webp', width: 320, url: 'w320' },
      { format: 'avif', width: 320, url: 'a320' },
    ]);

    // A browser takes the first source it supports, so the order is the
    // preference — AVIF before WebP, whatever order the rows came back in.
    expect(sources.map((source) => source.format)).toEqual(['image/avif', 'image/webp']);
  });

  it('sorts each srcset by width and appends the w descriptor', () => {
    const [source] = buildImageSources([
      { format: 'avif', width: 960, url: 'big' },
      { format: 'avif', width: 320, url: 'small' },
    ]);

    expect(source!.srcset).toBe('small 320w, big 960w');
  });

  it('returns nothing when there are no variants, so the page serves the original', () => {
    expect(buildImageSources([])).toEqual([]);
  });

  it('ignores a format outside the delivery set', () => {
    // A stale row from an earlier configuration must not become a <source> the
    // browser might prefer over one that is actually supported.
    expect(buildImageSources([{ format: 'jxl', width: 640, url: 'x' }])).toEqual([]);
  });
});
