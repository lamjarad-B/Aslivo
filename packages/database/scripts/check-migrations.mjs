#!/usr/bin/env node
/**
 * Guards the generated migrations against known drizzle-kit output problems.
 *
 * Runs in CI. Each rule below exists because the mistake it catches produces a
 * migration that fails only when applied to a real database — long after the
 * generation step that introduced it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'migrations');

const RULES = [
  {
    name: 'quoted PostGIS type',
    // drizzle-kit quotes customType names it does not recognise, turning
    // `geography(Point,4326)` into an identifier. PostgreSQL then reports
    // `type "geography(Point,4326)" does not exist`.
    pattern: /"geography\([^"]*\)"|"geometry\([^"]*\)"/g,
    fix: 'Remove the double quotes around the PostGIS type.',
  },
  {
    name: 'float column for money',
    // Binary floating point cannot represent decimal currency exactly, and
    // rounding drift in an append-only ledger is unrecoverable.
    pattern: /"[a-z_]*(amount|price|cents|balance)[a-z_]*"\s+(real|double precision|float)/gi,
    fix: 'Money is stored as integer centimes — never a floating point type.',
  },
];

let failed = false;

for (const filename of readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()) {
  const contents = readFileSync(join(migrationsDir, filename), 'utf8');

  for (const rule of RULES) {
    const matches = contents.match(rule.pattern);
    if (matches) {
      failed = true;
      console.error(`${filename}: ${rule.name}`);
      for (const match of new Set(matches)) {
        console.error(`  ${match}`);
      }
      console.error(`  ${rule.fix}\n`);
    }
  }
}

if (failed) {
  process.exit(1);
}

console.warn('Migrations pass all checks.');
