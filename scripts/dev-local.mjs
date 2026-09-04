#!/usr/bin/env node
/**
 * The API and the traveller site in watch mode, on this machine, against the
 * infrastructure already running in Docker.
 *
 * `pnpm dev` builds an image per change, which is the right thing for a
 * deployment and the wrong thing for an afternoon of edits: a one-line change
 * to a component costs a full Next production build before it can be looked at.
 * This runs `nest start --watch` and `next dev` directly, so a save is visible
 * in the browser in under a second.
 *
 * What it does not do is start Postgres, Redis or MinIO. Those keep running in
 * Docker — they hold the data, they have health checks, and there is nothing to
 * iterate on inside them. Which leaves exactly one problem to solve, and it is
 * the reason this file exists rather than a line in package.json: `.env` is
 * written for processes *inside* the Docker network, where the database
 * answers to `postgres:5432`. From this machine it answers to `localhost:5433`.
 * Every host below is rewritten to its published port, and only when it is
 * still pointing at a Docker service name — a value somebody has already
 * pointed at localhost is left exactly as they set it.
 *
 *   pnpm dev:local
 *
 *   web  http://localhost:3000   (hot reload)
 *   api  http://localhost:3001   (restarts on save)
 *
 * The containers on 3100 and 3101 are untouched and go on serving the last
 * built image, which is what makes them useful here: a way to compare against
 * what is actually deployed.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');

if (!existsSync(envPath)) {
  console.error('.env not found. Run "pnpm run env:init" first.');
  process.exit(1);
}

/**
 * A deliberately small reader: `KEY=value`, one per line, `#` comments.
 *
 * No `export`, no interpolation, no multi-line values — because `.env.example`
 * uses none of them, and a parser that accepts more than the file contains is a
 * parser nobody can predict.
 */
function readEnvFile(path) {
  const values = {};

  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    const raw = trimmed.slice(separator + 1).trim();

    values[key] = raw.replace(/^(['"])(.*)\1$/, '$2');
  }

  return values;
}

const file = readEnvFile(envPath);

/** A published port from `.env`, falling back to the compose file's default. */
const port = (key, fallback) => file[key] || String(fallback);

/**
 * One service, as this machine can reach it.
 *
 * Rewritten only when the host is still the Docker service name. Anything else
 * is a deliberate choice by whoever edited `.env` and is left alone.
 */
function toHost(url, serviceName, hostPort) {
  if (!url) return url;

  try {
    const parsed = new URL(url);
    if (parsed.hostname !== serviceName) return url;

    parsed.hostname = 'localhost';
    parsed.port = hostPort;
    return parsed.toString().replace(/\/$/, url.endsWith('/') ? '/' : '');
  } catch {
    // A malformed value is the operator's to fix, and failing here would hide
    // the real error behind a confusing one.
    return url;
  }
}

const API_PORT = '3001';
const WEB_PORT = '3000';
const apiUrl = `http://localhost:${API_PORT}`;

const env = {
  ...process.env,
  ...file,

  // --- The infrastructure, as published on this machine --------------------
  DATABASE_URL: toHost(file.DATABASE_URL, 'postgres', port('POSTGRES_HOST_PORT', 5433)),
  REDIS_URL: toHost(file.REDIS_URL, 'redis', port('REDIS_HOST_PORT', 6380)),
  S3_ENDPOINT: toHost(file.S3_ENDPOINT, 'minio', port('MINIO_HOST_PORT', 9002)),
  ...(file.SMTP_HOST === 'mailpit'
    ? { SMTP_HOST: 'localhost', SMTP_PORT: port('MAILPIT_SMTP_HOST_PORT', 1026) }
    : {}),

  // --- The two processes this script starts --------------------------------
  API_PORT,
  PORT: WEB_PORT,
  // Both the browser's URL and the renderer's, and here they genuinely are the
  // same host — which is the one case where conflating them is correct.
  NEXT_PUBLIC_API_URL: apiUrl,
  INTERNAL_API_URL: apiUrl,
  NEXT_PUBLIC_SITE_URL: `http://localhost:${WEB_PORT}`,
  // Read by next.config.mjs to build the Content-Security-Policy. Unset, the
  // policy blocks every catalogue photograph and does it silently.
  NEXT_PUBLIC_MEDIA_URL: file.S3_PUBLIC_URL || 'http://localhost:9002',
  // The dev server's own origin has to be allowed, or every call it makes on
  // the browser's behalf is refused by CORS.
  API_CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
};

// Plain text prefixes rather than colour: this output is as often read from
// a piped log or a CI transcript as from a terminal, and an escape sequence
// there is noise in the one place the line matters.
/**
 * Refuse to start on a port somebody else is holding.
 *
 * Without this the two watchers half-start: one binds, the other reports
 * EADDRINUSE, and what is left is a site whose API is a previous run — or a
 * previous run's API answering for code that has since changed. Better to say
 * which port and stop.
 */
function inUse(portNumber) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(true));
    probe.once('listening', () => probe.close(() => resolve(false)));
    probe.listen(portNumber);
  });
}

for (const [portNumber, name] of [
  [Number(API_PORT), 'api'],
  [Number(WEB_PORT), 'web'],
]) {
  if (await inUse(portNumber)) {
    console.error(
      `Port ${portNumber} is already in use — the ${name} server cannot start.
` + 'A previous "pnpm dev:local" may still be running. Close it, or free the port.',
    );
    process.exit(1);
  }
}

const services = [
  { name: 'api', filter: '@aslivo/api' },
  { name: 'web', filter: '@aslivo/web' },
];

const children = [];
let stopping = false;

for (const service of services) {
  const child = spawn('pnpm', ['--filter', service.filter, 'dev'], {
    cwd: root,
    env,
    // Piped rather than inherited, so two watchers writing at once stay
    // readable: every line says which one it came from.
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });

  const label = `[${service.name}] `;
  const prefix = (stream, target) => {
    let buffer = '';

    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      // The last element is whatever came before the next newline arrives.
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(`${label}${line}\n`);
    });
  };

  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);

  child.on('exit', (code) => {
    if (stopping) return;
    // One watcher dying leaves a half-running stack that looks like it works
    // until a page calls the process that is gone. Take both down.
    console.error(`\n${label}exited with code ${code ?? 0} — stopping the other.`);
    stop(code ?? 1);
  });

  children.push(child);
}

function stop(code) {
  if (stopping) return;
  stopping = true;

  for (const child of children) {
    // Windows has no signal that reaches a process tree: SIGTERM kills the
    // shell that pnpm was spawned through and leaves `next dev` holding port
    // 3000, which is then the reason the next run cannot start. `taskkill /T`
    // is what actually takes the descendants with it.
    if (process.platform === 'win32' && child.pid !== undefined) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  }

  // A moment for taskkill to do its work; exiting immediately would orphan the
  // very processes this is trying to collect.
  setTimeout(() => process.exit(code), 500).unref();
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

console.log(`
  api  ${apiUrl}          (nest start --watch)
  web  http://localhost:${WEB_PORT}          (next dev)

  Postgres, Redis, MinIO and Mailpit stay in Docker.
  The built containers on 3100 and 3101 are untouched.
`);
