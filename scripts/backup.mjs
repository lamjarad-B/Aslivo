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
 * Usage:
 *   pnpm run backup [--out backups/]
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i]?.replace(/^--/, ''), process.argv[i + 1]);
}

const OUT_DIR = args.get('out') ?? 'backups';
const COMPOSE = ['compose', '-f', 'infra/docker/compose.yaml', '--env-file', '.env'];

const database = process.env['POSTGRES_DB'] ?? 'aslivo';
const user = process.env['POSTGRES_USER'] ?? 'aslivo_migration';

// Sortable and unambiguous. A local-time name would collide twice a year and
// sort wrongly for a week either side.
const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', 'Z');
const fileName = `${database}-${stamp}.dump`;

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

  const { writeFileSync } = await import('node:fs');
  writeFileSync(target, dump);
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

console.warn(`Sauvegarde terminée : ${(size / 1024).toFixed(0)} Kio`);
console.warn(`Vérifier la restauration : pnpm run restore -- --file ${target}`);
