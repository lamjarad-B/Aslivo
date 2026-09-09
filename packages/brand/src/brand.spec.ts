import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { availabilityState, availabilityTokens, TENSION_SEATS_FALLBACK } from './availability';
import { ASPECT_RATIO, MARK, markGeometry, markSvg, UPRIGHT_RATIO } from './mark';
import {
  BLANC,
  COMPLET,
  contrast,
  CREME,
  ENCRE,
  GRIS,
  GRIS_CLAIR,
  LIBRE,
  PALETTE,
  PAPIER,
  SIENNE,
  SIENNE_FONCE,
  TENSION,
  TENSION_TEXTE,
} from './palette';

/** WCAG 2.1 thresholds, named so a failure reads as a rule rather than a number. */
const AA_TEXT = 4.5;
const AA_LARGE = 3;
const AAA_TEXT = 7;

describe('palette — contrast', () => {
  it('sets body text at AAA on both grounds', () => {
    expect(contrast(ENCRE, PAPIER)).toBeGreaterThanOrEqual(AAA_TEXT);
    expect(contrast(ENCRE, CREME)).toBeGreaterThanOrEqual(AAA_TEXT);
  });

  it('lets sienne carry running text on every ground it is used on', () => {
    expect(contrast(SIENNE, PAPIER)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(SIENNE, CREME)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(SIENNE, BLANC)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('lets sienne be a ground for white text — buttons and bands', () => {
    expect(contrast(BLANC, SIENNE)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(BLANC, SIENNE_FONCE)).toBeGreaterThanOrEqual(AAA_TEXT);
  });

  it('keeps secondary text above AA', () => {
    expect(contrast(GRIS, PAPIER)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(GRIS, CREME)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  /*
   * The reason --aslivo-gris-clair is documented as non-text. If somebody
   * lightens it further, or reaches for it in a rule that sets `color`, this is
   * the test that should have stopped them.
   */
  it('holds gris clair below the text threshold, as documented', () => {
    expect(contrast(GRIS_CLAIR, PAPIER)).toBeLessThan(AA_TEXT);
  });
});

describe('palette — the gauge', () => {
  it('lets libre and complet carry text directly', () => {
    expect(contrast(LIBRE, PAPIER)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(COMPLET, PAPIER)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  /*
   * The charter's amber is a dot colour, and this is the measurement that says
   * so. It clears the 3:1 a non-text mark needs and misses the 4.5:1 text
   * needs — which is the whole reason TENSION_TEXTE exists.
   */
  it('keeps the charter amber usable as a mark but not as text', () => {
    expect(contrast(TENSION, PAPIER)).toBeGreaterThanOrEqual(AA_LARGE);
    expect(contrast(TENSION, PAPIER)).toBeLessThan(AA_TEXT);
  });

  it('gives the amber state a text value that clears AA on every ground', () => {
    expect(contrast(TENSION_TEXTE, PAPIER)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(TENSION_TEXTE, CREME)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(TENSION_TEXTE, BLANC)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('availability', () => {
  it('reads zero seats as complet whatever the capacity', () => {
    expect(availabilityState(0, 12)).toBe('complet');
    expect(availabilityState(0)).toBe('complet');
    expect(availabilityState(-1, 12)).toBe('complet');
  });

  it("applies the charter's quarter-of-capacity rule when capacity is known", () => {
    // 12 seats: a quarter is 3, so 3 tightens the gauge and 4 does not.
    expect(availabilityState(4, 12)).toBe('libre');
    expect(availabilityState(3, 12)).toBe('tension');
    expect(availabilityState(1, 12)).toBe('tension');
  });

  it('falls back to an absolute count when capacity is unknown', () => {
    expect(availabilityState(TENSION_SEATS_FALLBACK)).toBe('tension');
    expect(availabilityState(TENSION_SEATS_FALLBACK + 1)).toBe('libre');
  });

  it('separates the dot colour from the text colour for the amber state only', () => {
    const tension = availabilityTokens(1, 12);
    expect(tension.colour).toBe(TENSION);
    expect(tension.textColour).toBe(TENSION_TEXTE);

    const libre = availabilityTokens(10, 12);
    expect(libre.colour).toBe(libre.textColour);
  });
});

describe('mark', () => {
  it("holds the charter's exact proportion at any size", () => {
    for (const width of [16, 46, 100, 512]) {
      const mark = markGeometry(width);
      expect(mark.height / mark.width).toBeCloseTo(ASPECT_RATIO, 3);
    }
  });

  /*
   * The identity claim itself: the uprights meet the circle *below* its
   * diameter, so the circle bulges past them. An upright at 1.0 r would be
   * tangent and would draw a plain round arch — which is what the charter's own
   * sample path mistakenly does.
   */
  it('overhangs: the springing point sits below the circle centre', () => {
    expect(UPRIGHT_RATIO).toBeLessThan(1);
    expect(MARK.springingY).toBeGreaterThan(MARK.centre.y);
  });

  it('sweeps the long way over the top, as an overhung arch must', () => {
    expect(MARK.path).toContain(' 0 1 1 ');
  });

  it('reads its proportion straight out of the viewBox', () => {
    expect(MARK.viewBox).toBe('0 0 100 143');
  });

  it('renders a solid silhouette with no stroke, gradient or filter', () => {
    const svg = markSvg('#1C1A17', { height: 19 });
    expect(svg).toContain('fill="#1C1A17"');
    expect(svg).not.toMatch(/stroke|gradient|filter|opacity/);
  });

  it('hides the sign from assistive technology unless it is given a title', () => {
    expect(markSvg('#1C1A17')).toContain('aria-hidden="true"');
    expect(markSvg('#1C1A17', { title: "Code d'échange" })).toContain('<title>');
  });
});

/*
 * The stylesheet and the TypeScript are two spellings of one identity, and
 * nothing but this test stops them becoming two different brands: a designer
 * edits the CSS, the voucher renderer keeps the old value, and the printed
 * document quietly stops matching the screen.
 */
describe('tokens.css agrees with the TypeScript palette', () => {
  const css = readFileSync(join(__dirname, '..', 'css', 'tokens.css'), 'utf8');

  /* Every `--aslivo-* : #hex` declaration in the file, read once. */
  const declarations = new Map<string, string>(
    [...css.matchAll(/--aslivo-([a-z-]+):\s*(#[0-9a-fA-F]{3,8})/g)].map((match) => [
      match[1] as string,
      (match[2] as string).toUpperCase(),
    ]),
  );

  const declared = (name: string): string => {
    const value = declarations.get(name);
    if (!value) throw new Error(`Jeton absent de tokens.css : --aslivo-${name}`);
    return value;
  };

  it.each([
    ['sienne', PALETTE.sienne],
    ['sienne-fonce', PALETTE.sienneFonce],
    ['encre', PALETTE.encre],
    ['creme', PALETTE.creme],
    ['papier', PALETTE.papier],
    ['gris', PALETTE.gris],
    ['gris-clair', PALETTE.grisClair],
    ['filet', PALETTE.filet],
    ['libre', PALETTE.libre],
    ['tension', PALETTE.tension],
    ['tension-texte', PALETTE.tensionTexte],
    ['complet', PALETTE.complet],
  ])('--aslivo-%s', (token, expected) => {
    expect(declared(token)).toBe(expected.toUpperCase());
  });
});
