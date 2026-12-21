#!/usr/bin/env node
/**
 * Acceptance criterion 1: an operator publishes their first experience in under
 * ten minutes.
 *
 * Driven over HTTP against the running stack, as an operator: sign in, create,
 * price, upload photographs, open departures, submit. Then, as a reviewer,
 * approve — because RG-104 reserves publication to a human and there is no path
 * that skips it.
 *
 * The ten minutes are a *person's* budget, most of it spent typing. What this
 * measures is the part the platform is responsible for: that every step is one
 * call, that nothing is lost between them, and that what is still missing is
 * named at each point rather than discovered by a submission that is refused.
 *
 * The photographs are generated here rather than fetched, so the run needs no
 * network and no fixtures on disk — and so the charter is judged on real pixel
 * dimensions, which is the whole point of measuring them server-side.
 *
 * Usage:
 *   pnpm run test:publish
 */

import { deflateSync } from 'node:zlib';
import postgres from 'postgres';
import { withAcceptanceAdmin } from './lib/acceptance-admin.mjs';

const API_BASE = process.env['ACCEPTANCE_API_BASE'] ?? 'http://localhost:3101';
const API = `${API_BASE}/api/v1`;

// Where the sign-in code lands. The host port is the one compose.yaml
// publishes for Mailpit's web UI; its HTTP API lives on the same port.
const MAILPIT =
  process.env['ACCEPTANCE_MAILPIT_BASE'] ??
  `http://localhost:${process.env['MAILPIT_UI_HOST_PORT'] ?? '8026'}`;

const MIGRATION_URL = process.env['DATABASE_MIGRATION_URL'];
if (!MIGRATION_URL) {
  console.error('DATABASE_MIGRATION_URL is required — this script writes fixture data.');
  process.exit(1);
}

if (process.env['NODE_ENV'] === 'production') {
  console.error('Refusing to run acceptance fixtures against production.');
  process.exit(1);
}

const RUN = Date.now().toString(36);
const sql = postgres(MIGRATION_URL, { max: 1, onnotice: () => undefined });

const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) {
    console.warn(`  ✓ ${label}`);
    return true;
  }
  failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  console.warn(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  return false;
};

// -----------------------------------------------------------------------------
// A real PNG of given dimensions
//
// Written by hand rather than pulled from a fixture file: the charter judges
// what is actually in the bucket, so the test has to put real pixels there. A
// stub of the right byte length would pass a header check and prove nothing.
// -----------------------------------------------------------------------------

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour

  // One filter byte then three bytes per pixel, per row. Uniform colour keeps
  // the deflate output small enough to upload quickly at 1600×1200.
  const row = Buffer.alloc(1 + width * 3);
  row.fill(0x8a, 1);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// -----------------------------------------------------------------------------

/**
 * The one-time code, read back from Mailpit.
 *
 * Polled briefly: SMTP delivery is asynchronous from the API's point of view,
 * and the message can land a few hundred milliseconds after the 202. Ten
 * seconds is far beyond any local delivery and short enough that a stack with
 * no Mailpit fails fast with a clear message.
 */
async function readCodeFromMailpit(recipient) {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${recipient}`)}&limit=1`,
    ).catch(() => null);

    const latest = search?.ok ? (await search.json()).messages?.[0] : undefined;

    if (latest?.ID) {
      const message = await fetch(`${MAILPIT}/api/v1/message/${latest.ID}`);
      const text = message.ok ? ((await message.json()).Text ?? '') : '';
      const code = text.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return undefined;
}

async function call(method, path, body, token) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const payload = await response.json().catch(() => null);
  return { status: response.status, payload };
}

async function main() {
  console.warn(`Critère 1 — publication d'une expérience\nAPI ${API}\n`);

  // ---------------------------------------------------------------------------
  // An operator, verified, with the documents publishing requires.
  //
  // Written directly because verification is a human decision taken in the back
  // office, and this criterion is about what happens afterwards.
  // ---------------------------------------------------------------------------
  // Digits only: the API normalises and validates the number, and RUN is
  // base36 — a suffix taken from it carries letters.
  const phone = `+2126${String(Date.now() % 100_000_000).padStart(8, '0')}`;
  // The sign-in identity. Unique per run, so the code read back from Mailpit
  // below is this run's and not a previous one's.
  const email = `publish-${RUN}@example.invalid`;

  const [operator] = await sql`
    INSERT INTO operators (legal_name, contact_name, phone, email, city, status, verified_at)
    VALUES (${`Publish ${RUN}`}, 'Recette', ${phone}, ${email},
            'Marrakech', 'VERIFIED', now())
    RETURNING id
  `;

  for (const docType of ['RC', 'RCP_INSURANCE', 'RIB', 'GUIDE_LICENSE']) {
    await sql`
      INSERT INTO operator_documents (operator_id, doc_type, status, expires_at, file_url, file_hash_sha256)
      VALUES (${operator.id}, ${docType}, 'VALID', current_date + 365, 'https://cdn.invalid/doc.pdf',
              ${'0'.repeat(64)})
    `;
  }

  const [category] = await sql`
    SELECT id FROM categories ORDER BY level, sort_order LIMIT 1
  `;

  if (!category) {
    console.error('Aucune catégorie en base — lancer `pnpm run db:seed`.');
    process.exitCode = 1;
    return;
  }

  // Signed in over HTTP, through the real one-time-code flow.
  //
  // The code goes out by email over real SMTP, and locally Mailpit holds what
  // it receives — so the test reads it back from Mailpit's API, the same way a
  // developer reads it from Mailpit's screen. Minting a token by hand would be
  // simpler and would prove less: the guard, the session store and the
  // revocation check would all be stepped around, and those are exactly what
  // every route below depends on.
  const requested = await call('POST', '/operator/auth/otp', { email }, null);
  if (requested.status >= 400) {
    console.error('Envoi du code refuse :', JSON.stringify(requested.payload));
    process.exitCode = 1;
    return;
  }

  const code = await readCodeFromMailpit(email);

  if (!code) {
    console.error(`Code introuvable dans Mailpit (${MAILPIT}) pour ${email}.`);
    process.exitCode = 1;
    return;
  }

  const session = await call('POST', '/operator/auth/session', { email, code }, null);
  const token = session.payload?.accessToken;

  if (!token) {
    console.error('Connexion refusee :', JSON.stringify(session.payload));
    process.exitCode = 1;
    return;
  }

  const started = Date.now();

  // ---------------------------------------------------------------------------
  console.warn('\nCréation');

  const created = await call(
    'POST',
    '/operator/experiences',
    {
      categoryId: category.id,
      city: 'Marrakech',
      durationMinutes: 180,
      minPax: 1,
      maxPax: 12,
      requiresGuideLicense: true,
      languages: ['fr', 'en'],
      content: {
        lang: 'fr',
        title: `Balade guidée dans la médina ${RUN}`,
        summary:
          'Une traversée de la médina avec un guide qui connaît les artisans, loin des circuits balisés.',
        description:
          'Trois heures dans la médina de Marrakech avec un guide licencié. On y voit les ateliers de dinanderie, la teinturerie et les souks des épices, en marchant au rythme de la ville plutôt que du minuteur. Le parcours évite les boutiques partenaires et les détours commerciaux.',
        highlights: ['Ateliers d’artisans', 'Souk des teinturiers'],
        included: ['Guide licencié', 'Thé'],
        meetingInstructions: 'Devant la fontaine, place des Épices.',
      },
    },
    token,
  );

  check('l’expérience est créée', created.status === 201, JSON.stringify(created.payload));

  const id = created.payload?.id;
  if (!id) {
    failures.push('création impossible');
    return;
  }

  check('elle reçoit un slug stable', typeof created.payload?.slug === 'string');

  // ---------------------------------------------------------------------------
  console.warn('\nCe qui manque, dit à chaque étape');

  const fresh = await call('GET', `/operator/experiences/${id}`, null, token);
  const missing = fresh.payload?.readiness?.missing ?? [];

  check(
    'un brouillon nu nomme tout ce qui manque',
    ['NO_PRICING', 'NO_DEPARTURE', 'NOT_ENOUGH_PHOTOS'].every((m) => missing.includes(m)),
    JSON.stringify(missing),
  );

  const refused = await call('POST', `/operator/experiences/${id}/submit`, {}, token);
  check(
    'la soumission d’un brouillon incomplet est refusée avec le détail',
    refused.status === 409 && String(refused.payload?.error?.message).includes('NO_PRICING'),
    JSON.stringify(refused.payload),
  );

  // ---------------------------------------------------------------------------
  console.warn('\nTarification');

  const priced = await call(
    'PUT',
    `/operator/experiences/${id}/pricing`,
    { pricingMode: 'PER_PERSON', priceAdultCents: 35000, priceChildCents: 17500 },
    token,
  );

  check('le tarif est enregistré', priced.status === 200, JSON.stringify(priced.payload));

  // ---------------------------------------------------------------------------
  console.warn('\nPhotographies — la charte');

  // Below the charter's floor, and refused before anything is stored.
  const tooSmall = await upload(id, token, png(400, 300), 'trop petite');
  check(
    'une photo sous la résolution minimale est refusée',
    tooSmall.status === 422,
    JSON.stringify(tooSmall.payload),
  );

  // Five conforming photographs: three landscape, two portrait — RG-103 asks
  // for both orientations, because a listing is a wide hero on desktop and a
  // tall card on mobile.
  const shapes = [
    [1920, 1080],
    [1920, 1080],
    [1920, 1080],
    [1200, 1600],
    [1200, 1600],
  ];

  const mediaIds = [];
  for (const [width, height] of shapes) {
    const result = await upload(id, token, png(width, height), `vue ${width}×${height}`);
    if (result.status === 201) mediaIds.push(result.payload.id);
  }

  check('les cinq photos conformes sont acceptées', mediaIds.length === 5, `${mediaIds.length}/5`);

  const beforeReview = await call('GET', `/operator/experiences/${id}`, null, token);
  check(
    'les photos restent en attente jusqu’à leur validation par la rédaction',
    beforeReview.payload?.approvedPhotos === 0 && beforeReview.payload?.pendingPhotos === 5,
    JSON.stringify({
      approved: beforeReview.payload?.approvedPhotos,
      pending: beforeReview.payload?.pendingPhotos,
    }),
  );

  // ---------------------------------------------------------------------------
  console.warn('\nDéparts');

  const from = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  const departures = await call(
    'POST',
    `/operator/experiences/${id}/availability`,
    { daysOfWeek: [2, 4], startTime: '09:30', capacity: 12, validFrom: from, validTo: to },
    token,
  );

  check(
    'le motif hebdomadaire ouvre des départs',
    (departures.payload?.created ?? 0) > 5,
    JSON.stringify(departures.payload),
  );

  // Re-submitting the same window must neither fail nor duplicate: an operator
  // extending a season sends the whole period again.
  const again = await call(
    'POST',
    `/operator/experiences/${id}/availability`,
    { daysOfWeek: [2, 4], startTime: '09:30', capacity: 12, validFrom: from, validTo: to },
    token,
  );

  check(
    'le rejouer ne duplique aucun départ',
    again.payload?.created === 0 && again.payload?.skipped === departures.payload?.created,
    JSON.stringify(again.payload),
  );

  // ---------------------------------------------------------------------------
  console.warn('\nSoumission et revue');

  const ready = await call('GET', `/operator/experiences/${id}`, null, token);
  check(
    'l’expérience est déclarée prête',
    ready.payload?.readiness?.ready === true,
    JSON.stringify(ready.payload?.readiness),
  );

  const submitted = await call('POST', `/operator/experiences/${id}/submit`, {}, token);
  check(
    'elle part en revue',
    submitted.payload?.status === 'IN_REVIEW',
    JSON.stringify(submitted.payload),
  );

  const elapsed = (Date.now() - started) / 1000;

  // RG-104: nothing reaches the catalogue without a person. The operator cannot
  // publish their own listing, and the state machine is what guarantees it
  // rather than the absence of a route.
  const [beforeApproval] = await sql`SELECT status FROM experiences WHERE id = ${id}`;
  check(
    'un opérateur ne peut pas publier lui-même (RG-104)',
    beforeApproval.status === 'IN_REVIEW',
    beforeApproval.status,
  );

  await withAcceptanceAdmin(sql, API, 'CONTENT', async (reviewer) => {
    const path = `/admin/catalog/experiences/${id}`;
    const { payload } = await call('GET', path, null, reviewer);
    const approve = (target) =>
      call(
        'POST',
        target + '/decision',
        { version: payload.version, decision: 'APPROVE' },
        reviewer,
      );
    const premature = await approve(path);
    check(
      'publication bloquée avant la revue des photos',
      premature.status >= 400 && premature.status < 500,
    );
    for (const photo of mediaIds)
      check(
        'approbation de la photo',
        (await approve('/admin/catalog/media/' + photo)).status === 200,
      );
    check('publication par la rédaction', (await approve(path)).payload?.status === 'ACTIVE');
  });

  // ---------------------------------------------------------------------------
  console.warn('\nVisible au catalogue');

  const search = await fetch(`${API}/catalog/experiences?city=Marrakech&pax=2&perPage=48`).then(
    (r) => r.json(),
  );

  const slugs = (search.items ?? []).map((item) => item.slug);
  check('elle apparaît dans la recherche publique', slugs.includes(created.payload.slug));

  const fiche = await fetch(`${API}/catalog/experiences/${created.payload.slug}`).then((r) =>
    r.json(),
  );

  check(
    'sa fiche est complète',
    fiche.title?.includes(RUN) && fiche.images?.length === 5,
    JSON.stringify({ title: fiche.title, images: fiche.images?.length }),
  );
  check('elle porte son prix', fiche.fromPriceCents === 35000, String(fiche.fromPriceCents));

  const bookable = await fetch(
    `${API}/catalog/experiences/${created.payload.slug}/departures?pax=2`,
  ).then((r) => r.json());

  check(
    'ses départs sont réservables et tarifés',
    bookable.length > 5 && bookable[0]?.totalCents === 70000,
    JSON.stringify(bookable[0]),
  );

  // ---------------------------------------------------------------------------
  console.warn('\nModification après publication');

  const act = (action) => call('POST', `/operator/experiences/${id}/${action}`, {}, token);
  const edit = () => call('PATCH', `/operator/experiences/${id}`, { durationMinutes: 150 }, token);

  const reopenedLive = await act('reopen');
  check('une fiche en ligne ne se rouvre pas directement', reopenedLive.status >= 400);

  const paused = await act('pause');
  check('elle se met en pause', paused.payload?.status === 'PAUSED');
  check('la pause seule n’autorise pas la modification', (await edit()).status >= 400);

  const reopened = await act('reopen');
  check(
    'elle repasse en brouillon',
    reopened.payload?.status === 'DRAFT',
    JSON.stringify(reopened.payload),
  );

  const edited = await edit();
  check('elle est alors modifiable', edited.status < 300, JSON.stringify(edited.payload));

  const skipped = await act('resume');
  check('elle ne revient pas en vente sans revue (RG-104)', skipped.status >= 400);

  const resubmitted = await act('submit');
  check(
    'elle repart en revue',
    resubmitted.payload?.status === 'IN_REVIEW',
    JSON.stringify(resubmitted.payload),
  );

  // ---------------------------------------------------------------------------
  console.warn(`\nDurée des appels de publication : ${elapsed.toFixed(1)} s`);
  console.warn('(le budget de dix minutes est celui d’une personne qui saisit ; ce chiffre');
  console.warn(' mesure la part dont la plateforme est responsable)\n');

  check(
    'critère 1 : la plateforme ne consomme pas le budget',
    elapsed < 60,
    `${elapsed.toFixed(1)} s`,
  );

  if (failures.length > 0) {
    console.error(`\n${failures.length} contrôle(s) en échec :`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }

  console.warn('Critère 1 (un opérateur publie sa première expérience) : RESPECTÉ');
}

/** Presign, PUT the bytes, then register — the real three-step path. */
async function upload(experienceId, token, bytes, alt) {
  const target = await call(
    'POST',
    `/operator/experiences/${experienceId}/media/upload-url`,
    { mimeType: 'image/png' },
    token,
  );

  if (target.status !== 200) return target;

  const put = await fetch(target.payload.url, {
    method: 'PUT',
    headers: { 'content-type': 'image/png', 'content-length': String(bytes.byteLength) },
    body: bytes,
  });

  if (!put.ok) {
    return { status: put.status, payload: { error: { message: await put.text() } } };
  }

  return call(
    'POST',
    `/operator/experiences/${experienceId}/media`,
    {
      storageKey: target.payload.key,
      // Deliberately wrong, and it must not matter: the API measures the object
      // itself. A charter that trusted these numbers would enforce nothing.
      width: 9999,
      height: 9999,
      fileSize: bytes.byteLength,
      mimeType: 'image/png',
      altFr: alt,
    },
    token,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
