/**
 * The Aslivo palette (charte graphique v1.0).
 *
 * One brand colour, a warm black, two grounds, and three availability states.
 * Every value below carries its measured contrast ratio, because a palette
 * chosen by eye is a palette nobody can safely change later: the next person
 * darkens a ground and has no way to know which rule they broke. The ratios
 * are not decorative — `palette.spec.ts` recomputes them and fails the build
 * if a value drifts away from the note beside it.
 *
 * The charter derives the whole system from one test: a voucher printed in
 * black on ordinary paper and scanned in full sun. That is why there is no
 * gradient, no shadow and no transparency anywhere in this file — those
 * collapse into a grey wash on a laser printer and take the exchange code
 * with them.
 */

/** Terre de Sienne — the single brand colour. 6.44:1 on paper, 6.71:1 under white. */
export const SIENNE = '#8A4B2F';

/** Pressed and hover state for anything sienne. White on it is 10.75:1 — AAA. */
export const SIENNE_FONCE = '#5E3220';

/** Encre — a warm black, never pure black. 16.64:1 on paper — AAA. */
export const ENCRE = '#1C1A17';

/** Crème — brand surfaces, cards, the concierge interface. */
export const CREME = '#F6F2EC';

/** Papier — the ground of long pages and experience sheets. */
export const PAPIER = '#FBFAF8';

/** Gris — secondary text, captions. 5.46:1 on paper: the lightest text allowed. */
export const GRIS = '#6B665E';

/**
 * Gris clair — 2.85:1 on paper, which clears nothing at all.
 *
 * The charter sets its own document meta line in this colour; the product must
 * not. It is kept because the charter names it, and it is restricted here to
 * what it can actually carry: disabled marks and decorative rules, never text.
 */
export const GRIS_CLAIR = '#9B958B';

/** Filet — separations and field borders. 1.48:1: never text, never a boundary a user must see. */
export const FILET = '#D6CFC4';

/* --- Availability -------------------------------------------------------- */
/*
 * Three colours, reserved strictly for the state of the seats. Aslivo's central
 * product is a shared gauge and a receptionist must read it without reading a
 * word — so these never appear in a chart, a button or an illustration.
 *
 * They are specified by the charter as gauge dots, where WCAG 1.4.11 asks 3:1.
 * Where the same state has to carry *text* the bar is 4.5:1, which #BA7517 does
 * not clear (3.57:1 on paper) — hence TENSION_TEXTE below.
 */

/** Places libres — more than 25 % of capacity. 5.95:1 on paper, safe as text. */
export const LIBRE = '#3B6D11';

/** Dernières places — 1 seat up to 25 %. Gauge dots and fills only: 3.57:1. */
export const TENSION = '#BA7517';

/**
 * The same amber, darkened to the point where it clears AA as running text
 * (4.83:1 on paper, 4.52:1 on cream) with its hue and saturation untouched.
 *
 * Needed because "2 places restantes" is a sentence, not a dot, and the
 * charter's own rule — the colour never carries the information alone, the
 * number is always written — puts amber text on the page by construction.
 */
export const TENSION_TEXTE = '#9A6313';

/** Complet — zero seats. 6.78:1 on paper, and white on it is 7.07:1 — AAA. */
export const COMPLET = '#A32D2D';

/** White, named so a rule can say what it means rather than repeat a literal. */
export const BLANC = '#FFFFFF';

/**
 * The focus ring is ink, not the brand colour.
 *
 * Links and buttons are sienne; a ring in a near-identical hue is invisible on
 * exactly the element that most needs it. Ink reads against sienne at 6.44:1
 * and against every ground in the system (WCAG 1.4.11).
 */
export const FOCUS = ENCRE;

/** Every colour in the charter, keyed by its French name — the token vocabulary. */
export const PALETTE = {
  sienne: SIENNE,
  sienneFonce: SIENNE_FONCE,
  encre: ENCRE,
  creme: CREME,
  papier: PAPIER,
  gris: GRIS,
  grisClair: GRIS_CLAIR,
  filet: FILET,
  libre: LIBRE,
  tension: TENSION,
  tensionTexte: TENSION_TEXTE,
  complet: COMPLET,
  blanc: BLANC,
} as const;

export type ColourName = keyof typeof PALETTE;

/* --- Contrast ------------------------------------------------------------ */

/** Relative luminance, WCAG 2.1 §1.4.3. */
export function luminance(hex: string): number {
  const match = hex.replace('#', '').match(/../g);
  if (!match || match.length < 3) {
    throw new Error(`Couleur hexadécimale invalide : ${hex}`);
  }

  const [r, g, b] = match.slice(0, 3).map((pair) => {
    const channel = Number.parseInt(pair, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Contrast ratio between two colours, 1:1 to 21:1.
 *
 * Exported so a screen can assert its own pairing rather than trusting a
 * comment: the charter's table is a snapshot, this is a measurement.
 */
export function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}
