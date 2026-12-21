#!/usr/bin/env node
/**
 * Restore verification.
 *
 * ENF-11 asks for backups; what it actually needs is the ability to get the
 * data back. Those are different claims, and only the second one matters at
 * three in the morning. So this restores into a **scratch database** alongside
 * the live one and compares row counts table by table.
 *
 * Restoring beside rather than over is deliberate. A restore drill that
 * overwrites the working database is a drill nobody runs, which means the
 * backup stays unverified — the exact situation it was meant to prevent.
 *
 * Usage:
 *   pnpm run restore -- --file backups/aslivo-....dump.enc [--into aslivo_restore_check]
 *
 * Encrypted archives are decrypted in memory and never written to disk in the
 * clear (ENF-11): a restore drill that leaves a plaintext dump behind has
 * undone the encryption it was verifying. The authentication tag is checked
 * before anything reaches pg_restore, so a truncated upload or a flipped bit is
 * refused rather than restored as silently corrupted data that looks exactly
 * like a successful drill.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { decryptBackup, isEncryptedBackup, requireBackupKey } from './lib/backup-crypto.mjs';

import { backupOptions } from './lib/backup-options.mjs';
import { verifyObjects } from './lib/backup-objects.mjs';
import { readDotEnv } from './lib/local-env.mjs';
const config = { ...readDotEnv(), ...process.env };
const args = backupOptions('restore');

const FILE = args.file;
const SCRATCH = args.into ?? 'aslivo_restore_check';
const COMPOSE = [
  'compose',
  '-f',
  'infra/docker/compose.yaml',
  '--env-file',
  process.env.ASLIVO_ENV_FILE ?? '.env',
];

const source = config['POSTGRES_DB'] ?? 'aslivo';
const user = config['POSTGRES_USER'] ?? 'aslivo_migration';

if (!FILE) {
  console.error('--file est requis. Exemple : pnpm run restore -- --file backups/aslivo-....dump');
  process.exit(1);
}

if (!existsSync(FILE)) {
  console.error(`Fichier introuvable : ${FILE}`);
  process.exit(1);
}

// The scratch name is interpolated into SQL that cannot be parameterised —
// CREATE DATABASE takes no bind parameters — so it is constrained rather than
// escaped.
if (!/^[a-z][a-z0-9_]{2,62}$/.test(SCRATCH)) {
  console.error('Le nom de la base de vérification doit être un identifiant simple.');
  process.exit(1);
}

if (SCRATCH === source) {
  console.error('Refus : la vérification ne restaure jamais par-dessus la base source.');
  process.exit(1);
}

function psql(database, statement) {
  return execFileSync(
    'docker',
    [...COMPOSE, 'exec', '-T', 'postgres', 'psql', '-U', user, '-d', database, '-tAc', statement],
    { encoding: 'utf8' },
  ).trim();
}

/** Tables whose emptiness after a restore would mean the backup is worthless. */
const TABLES = [
  'operators',
  'experiences',
  'availability_slots',
  'orders',
  'bookings',
  'ledger_entries',
  'entity_balances',
  'hotels',
  'customers',
];

function countsIn(database) {
  const counts = new Map();

  for (const table of TABLES) {
    const exists = psql(database, `SELECT to_regclass('public.${table}') IS NOT NULL`);
    counts.set(
      table,
      exists === 't' ? Number(psql(database, `SELECT count(*) FROM ${table}`)) : -1,
    );
  }

  return counts;
}

// Read and, if needed, decrypted before the scratch database is even created:
// a wrong key should cost nothing and leave nothing behind.
const raw = readFileSync(FILE);
let archive;

if (isEncryptedBackup(raw)) {
  try {
    archive = decryptBackup(raw, requireBackupKey());
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
} else {
  // Not an error: archives made before encryption, and --plaintext scratch
  // dumps, both land here. Said out loud so nobody concludes from a
  // successful drill that the encrypted path is working.
  console.warn('Archive en clair (antérieure au chiffrement ou --plaintext).\n');
  archive = raw;
}

console.warn(`Restauration de ${FILE} vers la base de vérification ${SCRATCH}\n`);

if (existsSync(FILE + '.objects'))
  await verifyObjects(
    FILE + '.objects',
    isEncryptedBackup(raw) ? requireBackupKey() : null,
    args['restore-bucket'],
  );
else if (args['restore-bucket'] || config.NODE_ENV === 'production')
  throw new Error('Archive objet absente.');
else console.warn('Archive historique sans fichiers. Seule la base sera vérifiée.');
const before = countsIn(source);

try {
  // CREATE fails safely when this name is already in use.
  psql('postgres', `CREATE DATABASE ${SCRATCH}`);

  // The schema depends on PostGIS and the text-search extensions; a fresh
  // database has none of them, and pg_restore does not create them.
  psql(
    SCRATCH,
    readFileSync('infra/docker/postgres/init/01-extensions.sql', 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join(' '),
  );

  execFileSync(
    'docker',
    [
      ...COMPOSE,
      'exec',
      '-T',
      'postgres',
      'pg_restore',
      '-U',
      user,
      '-d',
      SCRATCH,
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
    ],
    { input: archive, maxBuffer: 1024 * 1024 * 512, stdio: ['pipe', 'inherit', 'pipe'] },
  );
} catch (error) {
  console.error(error?.stderr?.toString().slice(-800) ?? 'Restauration impossible');
  process.exit(1);
}
psql(SCRATCH, readFileSync('packages/database/permissions.sql', 'utf8'));
if (
  psql(
    SCRATCH,
    "SELECT has_table_privilege('aslivo_app','bookings','INSERT') AND NOT has_table_privilege('aslivo_app','ledger_entries','UPDATE')",
  ) !== 't'
)
  throw new Error('Droits applicatifs incorrects');

const after = countsIn(SCRATCH);

let mismatches = 0;
console.warn(`${'table'.padEnd(22)}${'source'.padStart(10)}${'restauré'.padStart(12)}`);
console.warn('-'.repeat(44));

for (const table of TABLES) {
  const expected = before.get(table) ?? -1;
  const actual = after.get(table) ?? -1;
  const ok = expected === actual;
  if (!ok) mismatches += 1;

  console.warn(
    table.padEnd(22) +
      String(expected).padStart(10) +
      String(actual).padStart(12) +
      (ok ? '' : '   ÉCART'),
  );
}

// The ledger is the one that cannot be rebuilt from anything else. A restore
// that loses it has lost the financial record permanently, so it is checked
// separately rather than being one row in the table above.
const ledgerSource = before.get('ledger_entries') ?? 0;
if (ledgerSource > 0 && (after.get('ledger_entries') ?? 0) !== ledgerSource) {
  console.warn('\nLe registre financier n’a pas été restauré intégralement.');
}

console.warn(
  `\nBase de vérification conservée sous « ${SCRATCH} » pour inspection.` +
    `\nSuppression : docker compose -f infra/docker/compose.yaml --env-file .env ` +
    `exec -T postgres psql -U ${user} -d postgres -c 'DROP DATABASE ${SCRATCH}'`,
);

if (mismatches === 0) {
  console.warn('\nENF-11 (sauvegarde et restauration) : RESTAURATION VÉRIFIÉE');
  process.exit(0);
}

console.warn(`\nENF-11 : ÉCHEC — ${mismatches} table(s) en écart`);
process.exit(1);
