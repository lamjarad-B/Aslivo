/**
 * The enforceable photographic charter.
 *
 * Visuals are supplied by the operator — the platform funds no photography.
 * What makes the catalogue better than the international ones is therefore not
 * producing the images: it is holding a standard and **exercising a right of
 * refusal**. Those platforms look mediocre in Morocco precisely because nobody
 * checks what gets uploaded.
 *
 * These checks are the mechanical half. A human still reviews composition and
 * subject; the rules below only reject what can be judged objectively, so
 * reviewer attention goes to what actually needs judgement.
 */

export interface MediaCandidate {
  width: number;
  height: number;
  /** Bytes. */
  fileSize: number;
  mimeType: string;
}

export type CharterViolation =
  'RESOLUTION_TOO_LOW' | 'FILE_TOO_LARGE' | 'UNSUPPORTED_FORMAT' | 'ASPECT_RATIO_EXTREME';

export interface CharterVerdict {
  accepted: boolean;
  violations: CharterViolation[];
  orientation: 'LANDSCAPE' | 'PORTRAIT' | 'SQUARE';
}

/**
 * Minimum long edge.
 *
 * Image weight is the first cause of slow pages, and slow pages cost search
 * ranking — but an image too small to crop is unusable across the layouts a
 * listing appears in. 1600 px is the smallest that survives both constraints.
 */
export const MIN_LONG_EDGE_PX = 1600;
export const MIN_SHORT_EDGE_PX = 900;

/** Beyond this, transformation cost and upload failures outweigh any quality gain. */
export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

/**
 * Accepted on upload. AVIF and WebP are the delivery formats, produced by the
 * pipeline; operators send what their camera or phone produced.
 */
export const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const;

/** Panoramas and extreme crops cannot be laid out consistently. */
export const MAX_ASPECT_RATIO = 2.5;

export function orientationOf(candidate: MediaCandidate): CharterVerdict['orientation'] {
  if (candidate.width > candidate.height) return 'LANDSCAPE';
  if (candidate.height > candidate.width) return 'PORTRAIT';
  return 'SQUARE';
}

export function checkAgainstCharter(candidate: MediaCandidate): CharterVerdict {
  const violations: CharterViolation[] = [];

  if (!ACCEPTED_MIME_TYPES.includes(candidate.mimeType as (typeof ACCEPTED_MIME_TYPES)[number])) {
    violations.push('UNSUPPORTED_FORMAT');
  }

  if (candidate.fileSize > MAX_FILE_SIZE_BYTES) {
    violations.push('FILE_TOO_LARGE');
  }

  const longEdge = Math.max(candidate.width, candidate.height);
  const shortEdge = Math.min(candidate.width, candidate.height);

  if (longEdge < MIN_LONG_EDGE_PX || shortEdge < MIN_SHORT_EDGE_PX) {
    violations.push('RESOLUTION_TOO_LOW');
  }

  if (shortEdge > 0 && longEdge / shortEdge > MAX_ASPECT_RATIO) {
    violations.push('ASPECT_RATIO_EXTREME');
  }

  return {
    accepted: violations.length === 0,
    violations,
    orientation: orientationOf(candidate),
  };
}

// -----------------------------------------------------------------------------
// Per-experience requirements
// -----------------------------------------------------------------------------

/** RG-103: at least five conforming photographs per experience. */
export const MIN_PHOTOS_PER_EXPERIENCE = 5;

/**
 * Both orientations are required.
 *
 * A listing is rendered as a wide hero on desktop and a tall card on mobile.
 * With landscape images only, every mobile view is a centre crop that loses
 * the subject — and mobile is where the traffic is.
 */
export const MIN_PORTRAIT_PHOTOS = 1;
export const MIN_LANDSCAPE_PHOTOS = 2;

export interface ApprovedMedia {
  orientation: CharterVerdict['orientation'];
}

export type MediaSetShortfall =
  'NOT_ENOUGH_PHOTOS' | 'NO_PORTRAIT_PHOTO' | 'NOT_ENOUGH_LANDSCAPE_PHOTOS';

export function checkMediaSet(approved: ApprovedMedia[]): {
  sufficient: boolean;
  shortfalls: MediaSetShortfall[];
} {
  const shortfalls: MediaSetShortfall[] = [];

  if (approved.length < MIN_PHOTOS_PER_EXPERIENCE) {
    shortfalls.push('NOT_ENOUGH_PHOTOS');
  }

  // A square image serves either layout acceptably, so it counts for both.
  const portrait = approved.filter((m) => m.orientation !== 'LANDSCAPE').length;
  const landscape = approved.filter((m) => m.orientation !== 'PORTRAIT').length;

  if (portrait < MIN_PORTRAIT_PHOTOS) shortfalls.push('NO_PORTRAIT_PHOTO');
  if (landscape < MIN_LANDSCAPE_PHOTOS) shortfalls.push('NOT_ENOUGH_LANDSCAPE_PHOTOS');

  return { sufficient: shortfalls.length === 0, shortfalls };
}
