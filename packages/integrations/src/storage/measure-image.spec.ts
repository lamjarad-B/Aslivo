import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { measureImage } from './measure-image';

/**
 * This parser reads bytes an uploader chose, so the tests are as much about
 * what it refuses as about what it measures.
 *
 * It replaced a general image-size library for exactly that reason: such a
 * library dispatches on whatever magic bytes it is handed, so an uploader
 * declaring `image/png` and sending ICNS magic reaches a parser the charter
 * never meant to allow — and two of those were found to loop for ever on
 * malformed input, with no fixed version published.
 */

// -----------------------------------------------------------------------------
// Minimal real headers
// -----------------------------------------------------------------------------

function crc32(buffer: Buffer): number {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.alloc(16))),
  ]);
}

/** A JPEG with a comment segment before the frame, so the scan has to walk. */
function jpeg(width: number, height: number): Buffer {
  const comment = Buffer.alloc(20);
  comment.writeUInt16BE(0xfffe, 0);
  comment.writeUInt16BE(18, 2);

  const frame = Buffer.alloc(11);
  frame.writeUInt16BE(0xffc0, 0);
  frame.writeUInt16BE(9, 2);
  frame[4] = 8;
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);

  return Buffer.concat([Buffer.from([0xff, 0xd8]), comment, frame, Buffer.alloc(20)]);
}

function webpLossy(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(40);
  buffer.write('RIFF', 0, 'ascii');
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8 ', 12, 'ascii');
  buffer.writeUInt16LE(width, 26);
  buffer.writeUInt16LE(height, 28);
  return buffer;
}

function avif(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(120);
  buffer.write('ftyp', 4, 'ascii');
  buffer.write('avif', 8, 'ascii');
  buffer.write('ispe', 60, 'ascii');
  buffer.writeUInt32BE(width, 68);
  buffer.writeUInt32BE(height, 72);
  return buffer;
}

// -----------------------------------------------------------------------------

describe('measuring the four accepted formats', () => {
  it('respects a portrait camera rotation in EXIF', () => {
    const bytes = jpeg(1600, 900);
    const exif = Buffer.from(
      'ffe1002245786966000049492a0008000000010012010300010000000600000000000000',
      'hex',
    );
    expect(measureImage(Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]))).toEqual({
      width: 900,
      height: 1600,
    });
  });
  it('reads a PNG', () => {
    expect(measureImage(png(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });

  it('reads a JPEG whose frame is not the first segment', () => {
    // Real files carry EXIF and comment segments before the frame, so the scan
    // has to walk rather than read a fixed offset.
    expect(measureImage(jpeg(1600, 900))).toEqual({ width: 1600, height: 900 });
  });

  it('reads a lossy WebP', () => {
    expect(measureImage(webpLossy(1200, 1600))).toEqual({ width: 1200, height: 1600 });
  });

  it('reads an AVIF', () => {
    expect(measureImage(avif(2048, 1365))).toEqual({ width: 2048, height: 1365 });
  });

  it('reads a portrait as a portrait', () => {
    // The charter requires both orientations, so getting the axes the right way
    // round is the difference between accepting a listing and refusing it.
    const measured = measureImage(png(1200, 1600));

    expect(measured!.height).toBeGreaterThan(measured!.width);
  });
});

describe('refusing everything else', () => {
  it('refuses a format the charter does not accept', () => {
    // ICNS magic. A general library would dispatch to its ICNS parser here —
    // which is the parser that was found to loop for ever.
    const icns = Buffer.concat([Buffer.from('icns', 'ascii'), Buffer.alloc(200, 0xff)]);

    expect(measureImage(icns)).toBeNull();
  });

  it('refuses a PNG signature with no IHDR behind it', () => {
    const forged = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(40, 0x41),
    ]);

    expect(measureImage(forged)).toBeNull();
  });

  it('refuses an empty buffer', () => {
    expect(measureImage(Buffer.alloc(0))).toBeNull();
  });

  it('refuses a truncated header', () => {
    expect(measureImage(png(800, 600).subarray(0, 15))).toBeNull();
  });
});

describe('terminating on hostile input', () => {
  it('does not loop on a JPEG whose segment claims zero length', () => {
    // The shape that hangs a naive scanner: a length field that does not
    // advance the cursor. Refused rather than stepped over, because a segment
    // shorter than its own length field is malformed either way.
    const hostile = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00]),
      Buffer.alloc(64, 0x00),
    ]);

    expect(measureImage(hostile)).toBeNull();
  });

  it('does not loop on a run of padding bytes', () => {
    // 0xFF is legal padding between segments. A file made entirely of it must
    // run out of buffer rather than out of patience.
    const padding = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(4096, 0xff)]);

    expect(measureImage(padding)).toBeNull();
  });

  it('terminates on random bytes', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const noise = Buffer.alloc(512);
      for (let i = 0; i < noise.length; i += 1) noise[i] = (seed * 31 + i * 17) % 256;

      // The assertion is that this returns at all; a value would be a bonus.
      expect(() => measureImage(noise)).not.toThrow();
    }
  });

  it('refuses a header claiming an implausible size', () => {
    // Either corrupt, or an attempt to have something downstream allocate for
    // it. The charter would refuse it anyway; refusing here means the number
    // never leaves the parser.
    expect(measureImage(png(100_000, 100_000))).toBeNull();
  });
});
