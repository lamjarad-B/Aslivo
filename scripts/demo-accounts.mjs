import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { argon2id, hash, verify } from 'argon2';
import { authenticator } from 'otplib';
import postgres from 'postgres';
import { sealTotp, openTotp } from '../packages/integrations/dist/totp-storage.js';
import { loadLocalEnv } from './lib/local-env.mjs';

const { env, databaseUrl } = loadLocalEnv();
const url = new URL(databaseUrl);
if (
  env.NODE_ENV !== 'development' ||
  process.env.NODE_ENV === 'production' ||
  url.hostname !== 'localhost' ||
  url.pathname !== '/aslivo' ||
  url.port !== (env.POSTGRES_HOST_PORT || '5433')
) {
  throw new Error('Ces comptes sont réservés à la base Aslivo locale de développement.');
}

const roles = ['ADMIN', 'OPS', 'CONTENT', 'SUPPORT'];
const desks = [
  {
    slug: 'demo-marrakech',
    city: 'Marrakech',
    name: 'Riad Atlas Démo',
    type: 'RIAD',
    lng: -7.989,
    lat: 31.625,
    users: ['Leïla Atlas', 'Yanis Atlas', 'Salma Atlas'],
  },
  {
    slug: 'demo-fes',
    city: 'Fès',
    name: 'Hôtel Médina Démo',
    type: 'HOTEL',
    lng: -5.0003,
    lat: 34.0331,
    users: ['Karim Médina', 'Inès Médina', 'Omar Médina'],
  },
  {
    slug: 'demo-essaouira',
    city: 'Essaouira',
    name: 'Maison Mogador Démo',
    type: 'GUESTHOUSE',
    lng: -9.7595,
    lat: 31.5085,
    users: ['Nadia Mogador', 'Samir Mogador', 'Lina Mogador'],
  },
];
const accountsPath = '.env.demo-comptes.json';
const totpPath = '.env.demo-totp.json';

function read(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function createFile(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

function credentials() {
  // Keep the generated credentials on disk before committing any rows. A repeat
  // run reuses them and refuses to reset an existing user's password or PIN.
  if (!existsSync(accountsPath) && !existsSync(totpPath)) {
    const used = new Set();
    function pin() {
      let value;
      do {
        value = String(randomInt(100000, 1000000));
      } while (used.has(value));
      used.add(value);
      return value;
    }
    createFile(accountsPath, {
      administration: roles.map((role) => ({
        role,
        email: role.toLowerCase() + '@demo.invalid',
        password: randomBytes(18).toString('base64url'),
      })),
      conciergerie: desks.map((d) => ({
        slug: d.slug,
        name: d.name,
        staff: d.users.map((name, i) => ({
          name,
          role: i === 0 ? 'MANAGER' : 'RECEPTION',
          pin: pin(),
        })),
      })),
    });
    createFile(
      totpPath,
      Object.fromEntries(roles.map((role) => [role, authenticator.generateSecret()])),
    );
  }
  if (!existsSync(accountsPath) || !existsSync(totpPath))
    throw new Error('Fichiers de démonstration incomplets. Aucun compte modifié.');
  return { accounts: read(accountsPath), secrets: read(totpPath) };
}

async function provision(sql) {
  const { accounts, secrets } = credentials();
  for (const role of roles) {
    const email = role.toLowerCase() + '@demo.invalid';
    const admin = accounts.administration.find((a) => a.email === email && a.role === role);
    if (!admin || admin.password.length < 12 || !secrets[role])
      throw new Error('Profil incomplet : ' + role);
    const [existing] = await sql`SELECT role,status,password_hash,totp_secret
      FROM admin_users WHERE email=${email}`;
    if (existing) {
      if (
        existing.status !== 'ACTIVE' ||
        existing.role !== role ||
        openTotp(existing.totp_secret, email, env.TOTP_ENCRYPTION_KEY) !== secrets[role] ||
        !(await verify(existing.password_hash, admin.password))
      )
        throw new Error('Compte existant différent : ' + email);
      continue;
    }
    const password = await hash(admin.password, { type: argon2id });
    await sql`INSERT INTO admin_users(email,full_name,role,password_hash,totp_secret,totp_confirmed_at,status)
      VALUES (${email},${'Démo ' + role},${role},${password},${sealTotp(secrets[role], email, env.TOTP_ENCRYPTION_KEY)},now(),'ACTIVE')`;
  }

  for (const desk of desks) {
    const subscription = desk.type === 'HOTEL';
    const email = desk.slug + '@demo.invalid';
    await sql`INSERT INTO hotels(name,city,type,geog,email,status,access_slug,billing_model,rebate_rate_bps)
      VALUES(${desk.name},${desk.city},${desk.type},ST_SetSRID(ST_MakePoint(${desk.lng},${desk.lat}),4326)::geography,
        ${email},'ACTIVE',${desk.slug},${subscription ? 'SUBSCRIPTION' : 'COMMISSION_REBATE'},${subscription ? 0 : 800})
      ON CONFLICT (access_slug) DO NOTHING`;
    const [hotel] =
      await sql`SELECT id FROM hotels WHERE access_slug=${desk.slug} AND email=${email}
      AND name=${desk.name} AND status='ACTIVE' AND deleted_at IS NULL`;
    if (!hotel) throw new Error('Établissement existant différent : ' + desk.slug);
    const roster = accounts.conciergerie.find((h) => h.slug === desk.slug);
    for (const [index, name] of desk.users.entries()) {
      const role = index === 0 ? 'MANAGER' : 'RECEPTION';
      const member = roster?.staff.find((person) => person.name === name && person.role === role);
      if (!member || !/^\d{6}$/.test(member.pin)) throw new Error('Profil incomplet : ' + name);
      const [existing] = await sql`SELECT role,pin_code_hash,status FROM hotel_users
        WHERE hotel_id=${hotel.id} AND full_name=${name}`;
      if (existing) {
        if (
          existing.status !== 'ACTIVE' ||
          existing.role !== role ||
          !(await verify(existing.pin_code_hash, member.pin))
        )
          throw new Error('Profil existant différent : ' + name);
        continue;
      }
      const pinHash = await hash(member.pin, { type: argon2id });
      await sql`INSERT INTO hotel_users(hotel_id,full_name,role,pin_code_hash,status)
        VALUES(${hotel.id},${name},${role},${pinHash},'ACTIVE')`;
    }
    await sql`INSERT INTO hotel_selections(hotel_id,experience_id)
      SELECT ${hotel.id},e.id FROM experiences e JOIN operators o ON e.operator_id=o.id
      WHERE e.city=${desk.city} AND e.status='ACTIVE' AND e.deleted_at IS NULL AND o.email LIKE '%@demo.invalid'
      ON CONFLICT DO NOTHING`;
  }
}

async function main() {
  if (process.argv[2] === 'code') {
    const role = process.argv[3]?.toUpperCase();
    if (!roles.includes(role) || !existsSync(totpPath))
      throw new Error(
        'Utilisez pnpm run demo:code ADMIN, OPS, SUPPORT ou CONTENT après la création des comptes.',
      );
    console.log(
      role,
      authenticator.generate(read(totpPath)[role]),
      '· renouvellement dans',
      authenticator.timeRemaining(),
      's',
    );
    return;
  }
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(provision);
    console.log(
      '4 comptes internes et 9 profils de conciergerie prêts. Identifiants dans ' + accountsPath,
    );
  } finally {
    await sql.end();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
