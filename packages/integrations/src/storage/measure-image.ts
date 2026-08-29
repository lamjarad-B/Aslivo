import { imageSize } from 'image-size';

/**
 * The real dimensions of a stored image.
 *
 * Lives here rather than in the application because the dependency does: the
 * caller has a key and wants two numbers, and which library reads a JPEG header
 * is a storage concern, not a catalogue one.
 *
 * Reads a header, never a whole file. Every format the photographic charter
 * accepts carries its dimensions in the first few kilobytes, and pulling
 * fifteen megabytes back through the API to learn two numbers is the exact cost
 * that uploading straight to storage exists to avoid.
 */

export interface ImageDimensions {
  width: number;
  height: number;
}

/**
 * Returns null rather than throwing on anything unreadable.
 *
 * A file that is not an image — whatever its declared content type — is a
 * normal outcome on a public upload path, not an exceptional one. The caller
 * decides what to tell the operator; this only reports what it could measure.
 */
export function measureImage(header: Buffer): ImageDimensions | null {
  try {
    const measured = imageSize(header);

    if (!measured.width || !measured.height) return null;

    return { width: measured.width, height: measured.height };
  } catch {
    return null;
  }
}
