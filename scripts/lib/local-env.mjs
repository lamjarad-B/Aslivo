/**
 * Reads `.env` for a script running on the host, and rewrites the
 * Docker-internal hostnames the compose stack writes into every connection
 * string — `postgres`, `redis`, `minio` — to `localhost` on the matching
 * host-mapped port.
 *
 * Four scripts used to each parse `.env` and do this rewrite slightly
 * differently. One of them had already drifted to derive `s3Endpoint` while
 * the others didn't need it; a future third Docker-internal alias needing the
 * same treatment now only has one place to add it, rather than a copy in each
 * script that a later edit might fix in some and miss in others — exactly the
 * "resolves to a Docker-internal host on the host machine" failure every copy
 * warned about in its own comment.
 */

import { readFileSync } from 'node:fs';

/** The raw key/value pairs from `.env`, quoted values unwrapped. */
export function readDotEnv() {
  return Object.fromEntries(
    readFileSync(process.env.ASLIVO_ENV_FILE ?? '.env', 'utf8')
      .split('\n')
      .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, '')];
      }),
  );
}

/**
 * `.env` plus the connection strings a host process actually needs, rewritten
 * off their Docker-internal hosts.
 */
export function loadLocalEnv() {
  const env = readDotEnv();

  const databaseUrl =
    process.env.DATABASE_MIGRATION_URL ??
    (env['DATABASE_MIGRATION_URL'] ?? '').replace(
      '@postgres:5432',
      `@localhost:${env['POSTGRES_HOST_PORT'] ?? '5433'}`,
    );

  const redisUrl = (env['REDIS_URL'] ?? 'redis://redis:6379').replace(
    '//redis:6379',
    `//localhost:${env['REDIS_HOST_PORT'] ?? '6380'}`,
  );

  const s3Endpoint = (env['S3_ENDPOINT'] ?? 'http://minio:9000').replace(
    'minio:9000',
    `localhost:${env['MINIO_HOST_PORT'] ?? '9002'}`,
  );

  const s3PublicUrl = (env['S3_PUBLIC_URL'] ?? 'http://localhost:9002').replace(/\/+$/, '');
  const s3Bucket = env['S3_BUCKET'] ?? 'aslivo-media';

  return { env, databaseUrl, redisUrl, s3Endpoint, s3PublicUrl, s3Bucket };
}
