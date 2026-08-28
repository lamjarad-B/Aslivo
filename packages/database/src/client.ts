import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Database = PostgresJsDatabase<typeof schema>;

export interface DatabaseConfig {
  url: string;
  /** Pool size. Kept modest: PostgreSQL connections are not free. */
  max?: number;
  /** Applied per statement, so a runaway query cannot hold a lock forever. */
  statementTimeoutMs?: number;
}

/**
 * Creates the application database handle.
 *
 * The URL must point at the **restricted** role (`aslivo_app`), never the
 * migration role. That separation is what makes append-only enforcement real:
 * the running application physically lacks UPDATE and DELETE on the ledger and
 * audit tables.
 */
export function createDatabase(config: DatabaseConfig): {
  db: Database;
  client: postgres.Sql;
} {
  const client = postgres(config.url, {
    max: config.max ?? 10,
    // Transform undefined into NULL rather than throwing, matching SQL semantics.
    transform: { undefined: null },
    // A held lock on availability_slots blocks every concurrent booking for the
    // same slot, so no statement is allowed to run unbounded.
    connection: {
      statement_timeout: config.statementTimeoutMs ?? 10_000,
    },
    onnotice: () => undefined,
  });

  return { db: drizzle(client, { schema }), client };
}

export { schema };
