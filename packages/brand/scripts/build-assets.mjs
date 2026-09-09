/**
 * Emit the sign's SVG files from the geometry in `src/mark.ts`.
 *
 * The files under `assets/` are build output, not drawings: the arch is defined
 * once, in code, and everything that ships is derived from it. Hand-editing a
 * path here is how a mark drifts — one file gets a nudge, four do not, and the
 * favicon slowly stops being the logo.
 *
 * Run after `pnpm --filter @aslivo/brand build`:
 *   node scripts/build-assets.mjs
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { MARK, PALETTE, PROTECTION_RATIO, AVATAR_RATIO } = require(join(root, 'dist', 'index.js'));

const out = join(root, 'assets');
mkdirSync(out, { recursive: true });

const round = (n) => Math.round(n * 1000) / 1000;

const header = (viewBox) =>
  `<!-- Généré par scripts/build-assets.mjs — ne pas modifier à la main. -->\n` +
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="none">`;

/** The bare sign, on nothing. */
function mark(fill) {
  return `${header(MARK.viewBox)}\n  <path d="${MARK.path}" fill="${fill}"/>\n</svg>\n`;
}

/**
 * The sign on a ground, with the charter's clear space: half a radius free on
 * all four sides. Used for the favicon and any tile that needs a square.
 */
function tile(fill, ground) {
  const pad = MARK.radius * PROTECTION_RATIO;
  const side = round(Math.max(MARK.width, MARK.height) + pad * 2);
  const x = round((side - MARK.width) / 2);
  const y = round((side - MARK.height) / 2);

  return (
    `${header(`0 0 ${side} ${side}`)}\n` +
    `  <rect width="${side}" height="${side}" fill="${ground}"/>\n` +
    `  <g transform="translate(${x} ${y})"><path d="${MARK.path}" fill="${fill}"/></g>\n</svg>\n`
  );
}

/** Cream arch reserved out of a sienne disc, the arch at 62 % of the diameter. */
function avatar() {
  const size = 512;
  const height = size * AVATAR_RATIO;
  const width = (height / MARK.height) * MARK.width;
  const scale = height / MARK.height;

  return (
    `${header(`0 0 ${size} ${size}`)}\n` +
    `  <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${PALETTE.sienne}"/>\n` +
    `  <g transform="translate(${round((size - width) / 2)} ${round((size - height) / 2)}) ` +
    `scale(${round(scale)})"><path d="${MARK.path}" fill="${PALETTE.creme}"/></g>\n</svg>\n`
  );
}

const files = {
  // The four placements the charter sets out.
  'mark-sienne.svg': mark(PALETTE.sienne),
  'mark-creme.svg': mark(PALETTE.creme),
  'mark-encre.svg': mark(PALETTE.encre),
  'mark-papier.svg': mark(PALETTE.papier),
  // Browser tab and PWA. Cream ground, not transparent: a transparent favicon
  // disappears against a dark browser chrome.
  'favicon.svg': tile(PALETTE.sienne, PALETTE.creme),
  'icon-maskable.svg': tile(PALETTE.creme, PALETTE.sienne),
  'avatar.svg': avatar(),
};

for (const [name, contents] of Object.entries(files)) {
  writeFileSync(join(out, name), contents, 'utf8');
  console.log(`écrit  assets/${name}`);
}
