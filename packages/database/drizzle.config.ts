import { defineConfig } from 'drizzle-kit';

/**
 * Migrations are applied by the privileged migration role, never by the
 * restricted application role — that separation is what makes the append-only
 * guarantee enforceable (see migrations/0001_append_only.sql).
 */
export default defineConfig({
  schema: './src/schema/index.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL ?? '',
  },
  // Generated SQL is reviewed and hand-edited: several guarantees (exclusion
  // constraints, role grants, triggers) cannot be expressed in the schema DSL.
  verbose: true,
  strict: true,
});
