import { describe, expect, it } from 'vitest';
import {
  MAX_FILE_SIZE_BYTES,
  MIN_PHOTOS_PER_EXPERIENCE,
  checkAgainstCharter,
  checkMediaSet,
  orientationOf,
  type MediaCandidate,
} from './photographic-charter';
import { TRANSITIONS, canTransition, isPublished } from './publication-state';

function candidate(overrides: Partial<MediaCandidate> = {}): MediaCandidate {
  return {
    width: 3000,
    height: 2000,
    fileSize: 2 * 1024 * 1024,
    mimeType: 'image/jpeg',
    ...overrides,
  };
}

describe('photographic charter', () => {
  it('accepts a conforming photograph', () => {
    expect(checkAgainstCharter(candidate())).toMatchObject({
      accepted: true,
      violations: [],
      orientation: 'LANDSCAPE',
    });
  });

  it('refuses a resolution too low to crop across layouts', () => {
    expect(checkAgainstCharter(candidate({ width: 800, height: 600 })).violations).toContain(
      'RESOLUTION_TOO_LOW',
    );
  });

  it('refuses an image whose short edge is too small', () => {
    // A wide but shallow image cannot fill a portrait card.
    expect(checkAgainstCharter(candidate({ width: 4000, height: 500 })).violations).toContain(
      'RESOLUTION_TOO_LOW',
    );
  });

  it('refuses an extreme aspect ratio', () => {
    expect(checkAgainstCharter(candidate({ width: 6000, height: 1000 })).violations).toContain(
      'ASPECT_RATIO_EXTREME',
    );
  });

  it('refuses an oversized file', () => {
    expect(
      checkAgainstCharter(candidate({ fileSize: MAX_FILE_SIZE_BYTES + 1 })).violations,
    ).toContain('FILE_TOO_LARGE');
  });

  it.each([['image/gif'], ['application/pdf'], ['image/svg+xml']])('refuses %s', (mimeType) => {
    // SVG in particular: it can carry script, and it is not a photograph.
    expect(checkAgainstCharter(candidate({ mimeType })).violations).toContain('UNSUPPORTED_FORMAT');
  });

  it.each([['image/jpeg'], ['image/png'], ['image/webp'], ['image/avif']])(
    'accepts %s',
    (mimeType) => {
      expect(checkAgainstCharter(candidate({ mimeType })).accepted).toBe(true);
    },
  );

  it('reports every violation at once', () => {
    const verdict = checkAgainstCharter(
      candidate({ width: 100, height: 100, mimeType: 'image/gif' }),
    );

    expect(verdict.violations).toEqual(
      expect.arrayContaining(['UNSUPPORTED_FORMAT', 'RESOLUTION_TOO_LOW']),
    );
  });

  it.each([
    [3000, 2000, 'LANDSCAPE'],
    [2000, 3000, 'PORTRAIT'],
    [2000, 2000, 'SQUARE'],
  ])('classifies %ix%i as %s', (width, height, expected) => {
    expect(orientationOf(candidate({ width, height }))).toBe(expected);
  });
});

describe('media set requirements (RG-103)', () => {
  const landscape = { orientation: 'LANDSCAPE' as const };
  const portrait = { orientation: 'PORTRAIT' as const };
  const square = { orientation: 'SQUARE' as const };

  it('accepts a set meeting every requirement', () => {
    const set = [landscape, landscape, landscape, portrait, portrait];

    expect(checkMediaSet(set)).toEqual({ sufficient: true, shortfalls: [] });
  });

  it('refuses fewer than five photographs', () => {
    const set = [landscape, landscape, portrait, portrait];

    expect(checkMediaSet(set).shortfalls).toContain('NOT_ENOUGH_PHOTOS');
  });

  it('refuses a set with no portrait image', () => {
    // Mobile renders a tall card; landscape-only means every mobile view is a
    // centre crop that loses the subject — and mobile is where the traffic is.
    const set = Array.from({ length: MIN_PHOTOS_PER_EXPERIENCE }, () => landscape);

    expect(checkMediaSet(set).shortfalls).toContain('NO_PORTRAIT_PHOTO');
  });

  it('refuses a set with too few landscape images', () => {
    const set = Array.from({ length: MIN_PHOTOS_PER_EXPERIENCE }, () => portrait);

    expect(checkMediaSet(set).shortfalls).toContain('NOT_ENOUGH_LANDSCAPE_PHOTOS');
  });

  it('counts a square image towards both orientations', () => {
    const set = [square, square, square, square, square];

    expect(checkMediaSet(set).sufficient).toBe(true);
  });

  it('rejects an empty set', () => {
    expect(checkMediaSet([]).sufficient).toBe(false);
  });
});

describe('publication state machine', () => {
  it('lets an operator submit a draft for review', () => {
    expect(canTransition('DRAFT', 'IN_REVIEW', 'OPERATOR')).toEqual({ allowed: true });
  });

  it('lets an admin approve a submission', () => {
    expect(canTransition('IN_REVIEW', 'ACTIVE', 'ADMIN')).toEqual({ allowed: true });
  });

  it('forbids an operator from publishing their own experience (RG-104)', () => {
    expect(canTransition('IN_REVIEW', 'ACTIVE', 'OPERATOR')).toEqual({
      allowed: false,
      reason: 'ACTOR_NOT_PERMITTED',
    });
  });

  it('forbids automatic publication (RG-104)', () => {
    // No automated path to ACTIVE exists: it would defeat the human review the
    // regulatory checks depend on.
    expect(canTransition('IN_REVIEW', 'ACTIVE', 'SYSTEM')).toEqual({
      allowed: false,
      reason: 'ACTOR_NOT_PERMITTED',
    });
  });

  it('allows the system to delist — the path criteria 7 and 8 rely on', () => {
    expect(canTransition('ACTIVE', 'DELISTED', 'SYSTEM')).toEqual({ allowed: true });
    expect(canTransition('PAUSED', 'DELISTED', 'SYSTEM')).toEqual({ allowed: true });
  });

  it('forbids skipping review', () => {
    expect(canTransition('DRAFT', 'ACTIVE', 'ADMIN')).toEqual({
      allowed: false,
      reason: 'UNKNOWN_TRANSITION',
    });
  });

  it('forbids resurrecting a delisted experience straight to active', () => {
    // It must go back through DRAFT and review, since the reason for delisting
    // has to be shown to be fixed.
    expect(canTransition('DELISTED', 'ACTIVE', 'ADMIN')).toEqual({
      allowed: false,
      reason: 'UNKNOWN_TRANSITION',
    });
  });

  it('lets an operator reopen a paused experience, but not a live one', () => {
    expect(canTransition('PAUSED', 'DRAFT', 'OPERATOR')).toEqual({ allowed: true });
    expect(canTransition('ACTIVE', 'DRAFT', 'OPERATOR')).toEqual({
      allowed: false,
      reason: 'UNKNOWN_TRANSITION',
    });
  });

  it('requires a new review after reopening a delisted listing', () => {
    expect(canTransition('DELISTED', 'DRAFT', 'OPERATOR')).toEqual({ allowed: true });
    expect(canTransition('DELISTED', 'ACTIVE', 'OPERATOR').allowed).toBe(false);
  });

  it('declares exactly one transition into ACTIVE', () => {
    const intoActive = TRANSITIONS.filter((t) => t.to === 'ACTIVE');

    // More than one route to publication is more than one place to get the
    // compliance check wrong.
    expect(intoActive.map((t) => t.from)).toEqual(['IN_REVIEW', 'PAUSED']);
  });

  it.each([
    ['ACTIVE', true],
    ['PAUSED', false],
    ['DRAFT', false],
    ['IN_REVIEW', false],
    ['DELISTED', false],
  ] as const)('treats %s as published: %s', (status, expected) => {
    expect(isPublished(status)).toBe(expected);
  });
});
