/**
 * Two families, deliberately far apart.
 *
 * The gap between them is what makes a system look built rather than left at
 * its defaults. Spectral is a screen-drawn serif and carries the logotype and
 * every title; Archivo is a sturdy grotesque, slightly narrow, still legible at
 * small sizes on an entry-level Android phone, and carries the interface.
 *
 * Both are self-hosted through @fontsource — not fetched from Google. The
 * traveller site's Content-Security-Policy is `font-src 'self' data:`, so a
 * remote face is not merely slower, it is blocked outright and the page falls
 * back with no error anyone will see. Import `@aslivo/brand/fonts.css` and the
 * bundler emits the woff2 alongside the app's own assets, which satisfies the
 * policy without loosening it.
 */

export const SERIF_STACK = "'Spectral', Georgia, 'Times New Roman', serif";
export const SANS_STACK =
  "'Archivo Variable', Archivo, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/**
 * Arabic, planned for version 1.5 and declared now.
 *
 * Noto Sans Arabic is matched to Archivo on x-height, so a mixed line does not
 * step. Prices and times stay in 0-9 even in Arabic: that is the commercial
 * usage in Morocco, and Eastern Arabic numerals would cause misreadings at the
 * desk — the one place in the product where a misread number costs a departure.
 */
export const ARABIC_STACK = "'Noto Sans Arabic Variable', 'Noto Sans Arabic', sans-serif";

/**
 * Figures are set in Archivo with tabular numerals rather than in a second,
 * monospaced family: prices, times and seat counts must line up column to
 * column, and the charter gives that job to the interface face itself.
 */
export const TABULAR = 'tabular-nums';

/** The logotype: capitals, letterspaced. The space is what makes an invented name read as one. */
export const LOGOTYPE_TRACKING = '0.28em';

/**
 * The qualifier in "Aslivo Pro", "Aslivo Concierge", "Aslivo Connect".
 *
 * Never capitals, never serifs, never more than 45 % of the logotype's height,
 * set on the baseline and separated by one full space. No sub-brand has a sign
 * of its own.
 */
export const QUALIFIER_MAX_RATIO = 0.45;

/** The sub-brands the charter locks. Nothing else may take the same shape. */
export const SUB_BRANDS = ['Pro', 'Concierge', 'Connect'] as const;
export type SubBrand = (typeof SUB_BRANDS)[number];

/** Prose stays at a readable measure even when the layout around it is wide. */
export const MEASURE = '34rem';

/**
 * One radius, everywhere: buttons, fields, cards.
 *
 * A single discreet radius ties the system to print rather than to software
 * interfaces, and removes the per-component argument entirely.
 */
export const RADIUS = '2px';

/** Spacing is a multiple of 4 pixels, without exception. */
export const STEP = 4;
