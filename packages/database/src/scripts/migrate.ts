import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import postgres from 'postgres';

/**
 * Migration runner.
 *
 * Deliberately not drizzle-kit's runner: several guarantees are hand-written
 * SQL (role grants, append-only triggers, exclusion constraints) that must be
 * applied in order alongside the generated files.
 *
 * Connects as the **privileged** migration role. The application never runs
 * with these rights — that separation is the whole point of the append-only
 * enforcement.
 */

const MIGRATIONS_DIR = join(dirname(dirname(__dirname)), 'migrations');

async function run(): Promise<void> {
  const url = process.env['DATABASE_MIGRATION_URL'];
  if (!url) {
    throw new Error(
      'DATABASE_MIGRATION_URL is required. Migrations must not run as the application role.',
    );
  }

  const sql = postgres(url, {
    max: 1,
    onnotice: (notice) => {
      if (notice.severity === 'WARNING') console.warn(notice.message);
    },
  });

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename    text PRIMARY KEY,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )
    `;

    const applied = new Set(
      (await sql<{ filename: string }[]>`SELECT filename FROM schema_migrations`).map(
        (row) => row.filename,
      ),
    );

    const pending = readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith('.sql'))
      .sort()
      .filter((file) => !applied.has(file));

    for (const filename of pending) {
      const statements = readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');

      // Each migration is one transaction: a partially applied schema change is
      // far worse than a failed one.
      await sql.begin(async (tx) => {
        await tx.unsafe(statements);
        await tx`INSERT INTO schema_migrations (filename) VALUES (${filename})`;
      });

      console.warn(`Applied ${filename}`);
    }

    await sql.unsafe(readFileSync(join(MIGRATIONS_DIR, '..', 'permissions.sql'), 'utf8'));
    const password = process.env['POSTGRES_APP_PASSWORD'];
    if (password) {
      const [row] =
        await sql`SELECT format('ALTER ROLE aslivo_app PASSWORD %L',${password}::text) AS statement`;
      await sql.unsafe(String(row!.statement));
    }
    console.warn(`${pending.length} migration(s) applied.`);
  } finally {
    await sql.end();
  }
}

run().catch((error: unknown) => {
  console.error('Migration failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
