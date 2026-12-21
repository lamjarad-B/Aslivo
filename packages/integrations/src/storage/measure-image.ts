/**
 * The real dimensions of a stored image.
 *
 * Written here rather than taken from a library, and that is a security
 * decision rather than a preference.
 *
 * A general image-size library dispatches on whatever magic bytes it is given —
 * ICNS, JXL, HEIF, a dozen formats nobody here accepts. The bytes come from an
 * upload, so the uploader chooses which parser runs: declaring `image/png` on
 * the presigned URL and putting ICNS magic in the body is enough to reach code
 * the charter never intended to allow. Two such parsers were found to loop for
 * ever on malformed input (GHSA-w3rx-r6r6-pgpr, GHSA-5p2g-fcmc-qvqq), with no
 * fixed version published, and an infinite loop on the request path stops the
 * whole event loop rather than one request.
 *
 * This reads exactly the four container headers the photographic charter
 * accepts and refuses everything else outright. Every loop below is bounded by
 * the buffer length, so unparseable input returns null rather than spinning.
 *
 * It reads a header, never a whole file: every accepted format carries its
 * dimensions in the first few kilobytes, and pulling fifteen megabytes back
 * through the API to learn two numbers is the exact cost that uploading
 * straight to storage exists to avoid.
 */

export interface ImageDimensions {
  width: number;
  height: number;
}

/**
 * Returns null rather than throwing on anything unreadable.
 *
 * A file that is not one of the four accepted images — whatever its declared
 * content type — is a normal outcome on an upload path, not an exceptional one.
 * The caller decides what to tell the operator; this only reports what it could
 * measure.
 */
export function imageContentType(header: Buffer): string | null {
  if (png(header)) return 'image/png';
  if (jpeg(header)) return 'image/jpeg';
  if (webp(header)) return 'image/webp';
  if (avif(header)) return 'image/avif';
  return null;
}
export function measureImage(header: Buffer): ImageDimensions | null {
  return png(header) ?? jpeg(header) ?? webp(header) ?? avif(header);
}

/**
 * PNG: an eight-byte signature, then IHDR carrying the dimensions at a fixed
 * offset. The simplest of the four, and the only one with no scanning at all.
 */
function png(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 24) return null;

  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((byte, index) => buffer[index] === byte)) return null;

  // IHDR must be the first chunk. Anything else is not a PNG whatever its
  // signature claims.
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;

  return valid(buffer.readUInt32BE(16), buffer.readUInt32BE(20));
}

/**
 * JPEG: a chain of length-prefixed segments, until a start-of-frame marker
 * carries the dimensions.
 *
 * The scan is bounded by the buffer and every step advances by at least two
 * bytes, so a truncated or hostile chain terminates rather than looping — which
 * is precisely the failure mode this file exists to avoid.
 */
function jpeg(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;

  let swap = false;
  let offset = 2;

  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;

    const marker = buffer[offset + 1]!;

    // Padding: a run of 0xFF bytes is legal between segments.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }

    // Start of frame, in each of its baseline and progressive flavours. The
    // arithmetic variants (0xC4, 0xC8, 0xCC) are deliberately excluded: they
    // are tables, not frames, and reading dimensions from one is nonsense.
    const isFrame =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (marker === 0xe1 && buffer.toString('ascii', offset + 4, offset + 10) === 'Exif\0\0') {
      const base = offset + 10,
        end = Math.min(buffer.length, offset + 2 + buffer.readUInt16BE(offset + 2));
      const little = buffer.toString('ascii', base, base + 2) === 'II';
      const word = (p: number) => (little ? buffer.readUInt16LE(p) : buffer.readUInt16BE(p));
      if (base + 8 <= end && word(base + 2) === 42) {
        const directory =
          base + (little ? buffer.readUInt32LE(base + 4) : buffer.readUInt32BE(base + 4));
        if (directory + 2 <= end) {
          const count = word(directory);
          for (let i = 0; i < count; i++) {
            const item = directory + 2 + 12 * i;
            if (item + 12 > end) break;
            if (word(item) === 0x112 && word(item + 2) === 3) {
              const orientation = word(item + 8);
              swap = orientation >= 5 && orientation <= 8;
              break;
            }
          }
        }
      }
    }
    if (isFrame) {
      if (swap) return valid(buffer.readUInt16BE(offset + 5), buffer.readUInt16BE(offset + 7));
      return valid(buffer.readUInt16BE(offset + 7), buffer.readUInt16BE(offset + 5));
    }

    const length = buffer.readUInt16BE(offset + 2);

    // A segment shorter than its own length field is malformed. Refusing here
    // is what keeps the loop strictly advancing.
    if (length < 2) return null;

    offset += 2 + length;
  }

  return null;
}

/** WebP: a RIFF container with three possible payload chunks. */
function webp(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 30) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') return null;
  if (buffer.toString('ascii', 8, 12) !== 'WEBP') return null;

  const chunk = buffer.toString('ascii', 12, 16);

  // Lossy: dimensions are 14 bits each, after a three-byte start code.
  if (chunk === 'VP8 ') {
    return valid(buffer.readUInt16LE(26) & 0x3fff, buffer.readUInt16LE(28) & 0x3fff);
  }

  // Lossless: 14 bits each, packed across four bytes.
  if (chunk === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return valid((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }

  // Extended: 24-bit values, stored as one less than the real size.
  if (chunk === 'VP8X') {
    return valid(readUInt24LE(buffer, 24) + 1, readUInt24LE(buffer, 27) + 1);
  }

  return null;
}

/**
 * AVIF: an ISO base media container, where the dimensions live in an `ispe`
 * box nested several levels down.
 *
 * Rather than walking the box tree — which means recursion over
 * attacker-controlled lengths — this scans for the `ispe` fourcc within the
 * header window. A false positive would need those four bytes followed by two
 * plausible dimensions, and the consequence is a refused upload rather than
 * anything worse.
 */
function avif(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 24) return null;
  if (buffer.toString('ascii', 4, 8) !== 'ftyp') return null;

  const brands = buffer.toString('ascii', 8, Math.min(buffer.length, 64));
  if (!brands.includes('avif') && !brands.includes('avis') && !brands.includes('mif1')) {
    return null;
  }

  // Bounded by the buffer, and the index only ever moves forward.
  const marker = buffer.indexOf('ispe', 0, 'ascii');

  // The box is four bytes of fourcc, one of version, three of flags, then two
  // 32-bit dimensions — sixteen bytes in all, and the bound has to cover the
  // last of them rather than the first.
  if (marker < 0 || marker + 16 > buffer.length) return null;

  return valid(buffer.readUInt32BE(marker + 8), buffer.readUInt32BE(marker + 12));
}

function readUInt24LE(buffer: Buffer, offset: number): number {
  return buffer[offset]! | (buffer[offset + 1]! << 8) | (buffer[offset + 2]! << 16);
}

/**
 * A plausible size, or nothing.
 *
 * The ceiling matters: a header claiming a hundred thousand pixels a side is
 * either corrupt or an attempt to have something downstream allocate for it.
 * The charter refuses anything that large anyway, and refusing it here means
 * the number never leaves this function.
 */
const MAX_DIMENSION = 40_000;

function valid(width: number, height: number): ImageDimensions | null {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width < 1 || height < 1) return null;
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) return null;

  return { width, height };
}
