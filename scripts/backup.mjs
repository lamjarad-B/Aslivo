#!/usr/bin/env node
/**
 * Database backup.
 *
 * ENF-11. A backup nobody has restored is a hope, not a backup — so this writes
 * a dump `scripts/restore.mjs` can actually read, and the pair is exercised
 * together rather than one being assumed to work because the other ran.
 *
 * Runs `pg_dump` inside the postgres container. Using the server's own client
 * removes a whole class of failure: a host `pg_dump` older than the server
 * refuses outright, and one that is newer produces archives the server cannot
 * always load. The version that made the dump is the version that will read it.
 *
 * The dump is **encrypted** before it touches the disk (ENF-11). It is the most
 * sensitive artefact this platform produces — every customer's name and
 * telephone number, every operator's bank details, the whole ledger — and it
 * leaves this machine by definition. `BACKUP_ENCRYPTION_KEY` is required, and
 * a plaintext dump can be asked for explicitly but never in production.
 *
 * Usage:
 *   pnpm run backup [--out backups/] [--plaintext]
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENCRYPTED_SUFFIX, encryptBackup, requireBackupKey } from './lib/backup-crypto.mjs';

import { backupOptions } from './lib/backup-options.mjs';
import { archiveObjects } from './lib/backup-objects.mjs';
import { readDotEnv } from './lib/local-env.mjs';
const config = { ...readDotEnv(), ...process.env };
const args = backupOptions('backup');

const OUT_DIR = args.out ?? 'backups';

// An escape hatch for a local scratch dump, and never more than that. A
// plaintext production backup is the failure this file exists to prevent, so
// it is refused rather than warned about.
const PLAINTEXT = args.plaintext === true;

if (PLAINTEXT && config['NODE_ENV'] === 'production') {
  console.error('--plaintext est refusé en production : ENF-11 exige des sauvegardes chiffrées.');
  process.exit(1);
}

let passphrase = null;
if (!PLAINTEXT) {
  try {
    passphrase = requireBackupKey();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
const COMPOSE = [
  'compose',
  '-f',
  'infra/docker/compose.yaml',
  '--env-file',
  process.env.ASLIVO_ENV_FILE ?? '.env',
];

const database = config['POSTGRES_DB'] ?? 'aslivo';
const user = config['POSTGRES_USER'] ?? 'aslivo_migration';

// Sortable and unambiguous. A local-time name would collide twice a year and
// sort wrongly for a week either side.
const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', 'Z');
const fileName = `${database}-${stamp}.dump${PLAINTEXT ? '' : ENCRYPTED_SUFFIX}`;

mkdirSync(OUT_DIR, { recursive: true });
const target = join(OUT_DIR, fileName);

console.warn(`Sauvegarde de ${database} vers ${target}`);

try {
  // Custom format, not plain SQL: it can be restored selectively, it is
  // compressed, and `pg_restore` can list its contents without applying it —
  // which is what makes verifying a backup possible without a second server.
  const dump = execFileSync(
    'docker',
    [
      ...COMPOSE,
      'exec',
      '-T',
      'postgres',
      'pg_dump',
      '-U',
      user,
      '-d',
      database,
      '--format=custom',
      '--no-owner',
      // Roles are created by the migrations, not carried in the dump: a restore
      // must not depend on roles the target server may define differently.
      '--no-privileges',
    ],
    { maxBuffer: 1024 * 1024 * 512, encoding: 'buffer' },
  );

  // Encrypted in memory and written once. Writing the plaintext first and
  // encrypting in place would leave the whole database readable on disk for as
  // long as that takes, and leave it there entirely if the process is killed
  // in between.
  await archiveObjects(target + '.objects', passphrase);
  writeFileSync(target, passphrase ? encryptBackup(dump, passphrase) : dump, {
    mode: 0o600,
    flag: 'wx',
  });
} catch (error) {
  console.error('La sauvegarde a échoué :', error instanceof Error ? error.message : error);
  process.exit(1);
}

const { size } = statSync(target);

// An empty or near-empty archive is the failure mode that goes unnoticed for
// months: the command succeeded, the file exists, and it holds nothing.
if (size < 1024) {
  console.error(`Archive suspecte : ${size} octets. Sauvegarde refusée.`);
  process.exit(1);
}

console.warn(
  `Sauvegarde terminée : ${(size / 1024).toFixed(0)} Kio${passphrase ? ' (chiffrée)' : ' — EN CLAIR'}`,
);
console.warn(`Vérifier la restauration : pnpm run restore -- --file ${target}`);
