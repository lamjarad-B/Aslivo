#!/usr/bin/env node
/**
 * Prepares a local database: applies migrations, then assigns the restricted
 * application role a password.
 *
 * The role is created by the migration without one — a password written into a
 * migration would end up in version control. Assigning it is therefore a
 * separate, local-only step, and forgetting it leaves every integration test
 * failing with an authentication error that looks like a code fault.
 *
 * Refuses to touch anything but a local database.
 */
import { execFileSync } from 'node:child_process';
import { loadLocalEnv } from './lib/local-env.mjs';

const { env, databaseUrl: migrationUrl } = loadLocalEnv();

if (!/@localhost:/.test(migrationUrl)) {
  throw new Error('db:setup only ever targets a local database.');
}

execFileSync('node', ['packages/database/dist/scripts/migrate.js'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_MIGRATION_URL: migrationUrl },
});

execFileSync(
  'docker',
  [
    'compose',
    '-f',
    'infra/docker/compose.yaml',
    '--env-file',
    '.env',
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    env['POSTGRES_USER'] ?? 'aslivo_migration',
    '-d',
    env['POSTGRES_DB'] ?? 'aslivo',
    '-q',
    '-c',
    `ALTER ROLE aslivo_app WITH PASSWORD '${env['POSTGRES_APP_PASSWORD']}';`,
  ],
  { stdio: 'inherit' },
);

console.warn('Database ready: migrations applied and the application role can connect.');
