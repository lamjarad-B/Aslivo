#!/usr/bin/env node
/**
 * Creates an internal account.
 *
 * A script, never an HTTP route. An endpoint that mints administrators is a
 * privilege-escalation endpoint however it is guarded — these accounts refund
 * payments, unpublish operators and read customer data. Creating one requires
 * access to the machine that holds the database credentials, which is the
 * control that actually means something.
 *
 * The password is read from the environment rather than an argument: arguments
 * land in the shell history and in the process list, where any other user on
 * the machine can read them.
 *
 * Usage:
 *   ADMIN_EMAIL=ops@example.com ADMIN_PASSWORD='…' pnpm run admin:create
 *   ADMIN_ROLE=OPS  (ADMIN | OPS | CONTENT | SUPPORT, default SUPPORT)
 */

import { readFileSync } from 'node:fs';
import postgres from 'postgres';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, '')];
    }),
);

const email = (process.env['ADMIN_EMAIL'] ?? '').trim().toLowerCase();
const password = process.env['ADMIN_PASSWORD'] ?? '';
const fullName = process.env['ADMIN_NAME'] ?? email;
const role = process.env['ADMIN_ROLE'] ?? 'SUPPORT';

if (!email.includes('@')) {
  console.error('ADMIN_EMAIL is required and must be an address.');
  process.exit(1);
}

// Twelve is the schema's floor. Length is what matters; composition rules push
// people towards predictable patterns.
if (password.length < 12) {
  console.error('ADMIN_PASSWORD is required and must be at least 12 characters.');
  process.exit(1);
}

if (!['ADMIN', 'OPS', 'CONTENT', 'SUPPORT'].includes(role)) {
  console.error(`ADMIN_ROLE must be one of ADMIN, OPS, CONTENT, SUPPORT — got ${role}.`);
  process.exit(1);
}

const hostPort = env['POSTGRES_HOST_PORT'] ?? '5433';
const url = (env['DATABASE_MIGRATION_URL'] ?? '').replace(
  '@postgres:5432',
  `@localhost:${hostPort}`,
);

if (!url) {
  console.error('DATABASE_MIGRATION_URL is missing from .env.');
  process.exit(1);
}

const sql = postgres(url, { max: 1, onnotice: () => undefined });

async function main() {
  const argon2 = await import('argon2');
  const { authenticator } = await import('otplib');

  // Hashed with the same library and parameters the API verifies against,
  // rather than a pre-computed constant: a hash pinned here would keep working
  // after a parameter change that broke every real sign-in.
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  // The second factor is enrolled at creation, not offered afterwards. An
  // account that can sign in without one would exist, however briefly, and
  // "briefly" is how every account without a second factor starts.
  const totpSecret = authenticator.generateSecret();
  const issuer = env['BRAND_NAME'] ?? 'Aslivo';
  const uri = authenticator.keyuri(email, issuer, totpSecret);

  const [existing] = await sql`SELECT id FROM admin_users WHERE email = ${email}`;

  if (existing) {
    console.error(`An account already exists for ${email}.`);
    process.exitCode = 1;
    return;
  }

  const [created] = await sql`
    INSERT INTO admin_users (email, password_hash, full_name, role, totp_secret,
                             totp_confirmed_at, status)
    VALUES (${email}, ${passwordHash}, ${fullName}, ${role}, ${totpSecret}, now(), 'ACTIVE')
    RETURNING id
  `;

  console.warn(`\nCompte créé : ${email} (${role})`);
  console.warn(`Identifiant : ${created.id}\n`);
  console.warn('Enrôlez le second facteur maintenant — le compte ne peut pas se connecter sans :');
  console.warn(`\n  ${uri}\n`);
  console.warn('Collez cette URI dans une application d’authentification, ou générez-en un QR.');
  console.warn('Elle n’est affichée qu’une fois : le secret n’est pas relisible ensuite.\n');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
