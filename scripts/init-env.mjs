#!/usr/bin/env node
/**
 * Creates a local .env from .env.example, generating strong random values for
 * every placeholder secret. Never overwrites an existing .env.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const examplePath = join(root, '.env.example');
const envPath = join(root, '.env');

const PLACEHOLDER = 'change_me_in_local_env';

if (existsSync(envPath)) {
  console.warn('.env already exists — leaving it untouched.');
  process.exit(0);
}

if (!existsSync(examplePath)) {
  console.error('.env.example not found. Cannot initialise the environment.');
  process.exit(1);
}

/** URL-safe secret: avoids characters that break connection strings. */
const secret = (bytes = 24) => randomBytes(bytes).toString('base64url');

// One value per distinct credential, so the connection strings stay coherent.
const generated = new Map([
  ['POSTGRES_PASSWORD', secret()],
  ['POSTGRES_APP_PASSWORD', secret()],
  ['S3_ACCESS_KEY', secret(12)],
  ['S3_SECRET_KEY', secret()],
  // Minimum 32 characters; the API refuses to start below that.
  ['JWT_SECRET', secret(48)],
  // Minimum 32 characters, same reasoning: it is verified offline by guides.
  ['VOUCHER_SIGNING_SECRET', secret(48)],
  ['TOTP_ENCRYPTION_KEY', randomBytes(32).toString('hex')],
  // Guards a public endpoint that moves money — nothing else authenticates it.
  ['PAYMENT_WEBHOOK_SECRET', secret(48)],
  // Lets the render tier say which visitor it is acting for.
  ['INTERNAL_API_TOKEN', secret(32)],
]);

const output = readFileSync(examplePath, 'utf8')
  .split('\n')
  .map((line) => {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) return line;

    const [, key, value] = match;
    const replacement = generated.get(key);
    if (replacement) return `${key}=${replacement}`;

    // Connection strings embed the passwords generated above.
    if (value.includes(PLACEHOLDER)) {
      const password =
        key === 'DATABASE_MIGRATION_URL'
          ? generated.get('POSTGRES_PASSWORD')
          : generated.get('POSTGRES_APP_PASSWORD');
      return `${key}=${value.replaceAll(PLACEHOLDER, password)}`;
    }

    return line;
  })
  .join('\n');

writeFileSync(envPath, output, { mode: 0o600 });
console.warn('.env created with freshly generated local secrets.');
console.warn('It is git-ignored and must never be committed.');
