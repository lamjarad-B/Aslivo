#!/usr/bin/env node
/**
 * Queues the responsive renditions for photographs that have none.
 *
 * Two situations need this, and neither is an error:
 *
 *   1. Every photograph uploaded before the pipeline existed. Migration 0015
 *      adds the columns; it cannot encode anything, because a migration has no
 *      access to the object store.
 *   2. Any upload whose enqueue was swallowed — the dispatcher deliberately
 *      never fails an upload because Redis is unreachable, so an outage leaves
 *      heavier photographs rather than refused ones.
 *
 * Enqueues; it does not encode. The worker holds the only sharp installation
 * and the only credentials, and duplicating either into a script would be a
 * second implementation to keep in step.
 *
 * Usage:
 *   pnpm run media:variants            queue everything outstanding
 *   pnpm run media:variants --dry-run  report the backlog and change nothing
 */

import postgres from 'postgres';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { loadLocalEnv } from './lib/local-env.mjs';
import { MEDIA_QUEUE_NAME, enqueueMediaVariants } from './lib/media-queue.mjs';

const DRY_RUN = process.argv.includes('--dry-run');

const { env, databaseUrl, redisUrl } = loadLocalEnv();

if (!databaseUrl) {
  console.error('DATABASE_MIGRATION_URL is missing from .env.');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, onnotice: () => undefined });

/**
 * Recovers the storage key of photographs registered before it was recorded.
 *
 * Migration 0015 adds the column; it cannot fill it, because the value depends
 * on the public origin configured at the time. Here that origin is known, so
 * the key is whatever follows it in the stored URL.
 *
 * Deliberately narrow: only rows whose URL actually begins with the origin in
 * force now. A URL from some other origin is left alone rather than guessed at
 * — a wrong key produces a job that reads somebody else's object.
 *
 * Repairs a key that is absent *or* provably wrong, not only an absent one. A
 * key that does not reconstruct its own URL cannot be right, and one such batch
 * has already existed: see the `::int` note below.
 */
async function recoverLegacyKeys() {
  const publicUrl = (env['S3_PUBLIC_URL'] ?? 'http://localhost:9002').replace(/\/+$/, '');
  const bucket = env['S3_BUCKET'] ?? 'aslivo-media';
  const pathStyle = (env['S3_FORCE_PATH_STYLE'] ?? 'true') !== 'false';
  const prefix = pathStyle ? `${publicUrl}/${bucket}/` : `${publicUrl}/`;

  // `--dry-run` must not write, and this is a write. Counting the same set is
  // the honest report: a dry run that quietly repaired rows would be the one
  // mode nobody expects to change anything.
  if (DRY_RUN) {
    const [{ recoverable }] = await sql`
      SELECT count(*)::int AS recoverable
      FROM experience_media
      WHERE type = 'PHOTO'
        AND url LIKE ${prefix + '%'}
        AND (storage_key IS NULL OR url <> ${prefix} || storage_key)
    `;

    if (recoverable > 0) {
      console.warn(`${recoverable} clé(s) de stockage seraient reconstituées depuis l'URL.`);
    }

    return recoverable;
  }

  // `::int` is load-bearing, not decoration.
  //
  // PostgreSQL has two `substring` overloads — `(text, int)` for a position and
  // `(text, text)` for a POSIX pattern. An untyped parameter resolves to the
  // pattern form, where "36" matches nothing and the function returns NULL. The
  // column is then set to NULL, which is what it already was, while `RETURNING`
  // still reports every matched row: an update that announces success and
  // changes nothing.
  const recovered = await sql`
    UPDATE experience_media
    SET storage_key = substring(url from ${prefix.length + 1}::int)
    WHERE type = 'PHOTO'
      AND url LIKE ${prefix + '%'}
      -- Absent, or provably wrong. The second half is not defensive padding: a
      -- key that does not reconstruct its own URL under the origin in force
      -- points at some other object, and the encoder would happily read it.
      AND (storage_key IS NULL OR url <> ${prefix} || storage_key)
    RETURNING id, storage_key
  `;

  // Counted from what was actually written rather than from how many rows were
  // touched. The two differ precisely in the case above, and trusting the row
  // count is how that bug stayed invisible.
  const written = recovered.filter((row) => row.storage_key).length;

  if (written > 0) {
    console.warn(`${written} clé(s) de stockage reconstituées depuis l'URL publique.`);
  }

  if (written < recovered.length) {
    console.warn(
      `${recovered.length - written} ligne(s) touchées sans clé écrite — anomalie, à investiguer.`,
    );
  }

  return written;
}

async function main() {
  await recoverLegacyKeys();

  // Only rows that can actually be encoded: a photograph with no storage key
  // predates the pipeline's record of where its bytes are, and queueing it
  // would produce a job that can only decline.
  const pending = await sql`
    SELECT id, url
    FROM experience_media
    WHERE variants_generated_at IS NULL
      AND type = 'PHOTO'
      AND storage_key IS NOT NULL
    ORDER BY created_at
  `;

  const [{ orphaned }] = await sql`
    SELECT count(*)::int AS orphaned
    FROM experience_media
    WHERE variants_generated_at IS NULL AND type = 'PHOTO' AND storage_key IS NULL
  `;

  console.warn(`\n${pending.length} photographie(s) en attente de variantes.`);

  if (orphaned > 0) {
    // Named rather than silently skipped. These are rows the pipeline can never
    // improve, and a count that quietly excludes them would make the backlog
    // look finished while those photographs are still served at full size.
    console.warn(
      `${orphaned} sans clé de stockage — antérieures au pipeline, servies à leur taille d'origine.`,
    );
  }

  if (DRY_RUN || pending.length === 0) {
    if (DRY_RUN) console.warn('\n--dry-run : rien n’a été mis en file.\n');
    return;
  }

  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(MEDIA_QUEUE_NAME, { connection });

  try {
    // The same job id the API uses, so a photograph already queued by an
    // upload is not encoded twice by this sweep — see `enqueueMediaVariants`
    // for why re-enqueuing needs a remove first.
    await enqueueMediaVariants(
      queue,
      pending.map((media) => media.id),
    );

    console.warn(
      `\n${pending.length} tâche(s) mises en file. Le worker les traite en arrière-plan.`,
    );
    console.warn('Suivre : pnpm run docker:logs worker\n');
  } finally {
    await queue.close();
    await connection.quit().catch(() => undefined);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
