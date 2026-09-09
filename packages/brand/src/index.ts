/**
 * @aslivo/brand — the charte graphique, in one place.
 *
 * Five front-ends and one PDF renderer share this identity. Anything that can
 * read a stylesheet imports `@aslivo/brand/tokens.css`; anything that cannot —
 * the voucher renderer, the embeddable widget's shadow root — imports the
 * constants here. The two are checked against each other in `brand.spec.ts`, so
 * the CSS and the TypeScript cannot drift into two different brands.
 *
 * The source document lives at `docs/reference/source/ASLIVO-Charte-graphique.html`, and the
 * three points on which it contradicts itself are settled in ADR-0006.
 */
export * from './palette';
export * from './availability';
export * from './mark';
export * from './typography';
