#!/usr/bin/env node
/**
 * Fills a local database with a catalogue worth looking at.
 *
 * Twelve experiences across nine cities, an operator behind each, real
 * photographs from Wikimedia Commons, and enough departures to book. Written so
 * the site can be *seen* — an empty catalogue tells you nothing about whether
 * the design works.
 *
 * Three things this deliberately does **not** do:
 *
 *   1. **No reviews.** A review belongs to a booking that was scanned
 *      (RG-250). Inventing one means inventing a booking, and a booking with no
 *      ledger entries leaves the day's reconciliation short by exactly its own
 *      amount — the failure the acceptance document warns about. The catalogue
 *      shows "no reviews yet", which is the truth about a new marketplace.
 *
 *   2. **No production.** It refuses to run with NODE_ENV=production, and it
 *      writes operators and experiences that name no real business.
 *
 *   3. **No pretending the photographs are ours.** Each one carries its
 *      author and licence, stored on the row and shown under the gallery.
 *
 * Operators get compliance documents valid for two years, and that matters more
 * than it looks: the nightly sweep delists any experience whose operator's
 * insurance has lapsed (criteria 7 and 8). Seed data without valid documents
 * disappears from the site overnight — which is exactly what happened to the
 * acceptance fixtures, and looks like a bug in the catalogue rather than the
 * compliance rule working.
 *
 * Usage:
 *   pnpm run seed:demo
 *   pnpm run seed:demo --no-photos    structure only, much faster
 *   pnpm run seed:demo --photos-only  fill empty galleries without changing departures
 *   pnpm run seed:demo --documents-only  give existing demo documents a file that opens
 *   pnpm run seed:demo --complete     add the guide licences and photographs a listing needs to be resubmitted
 */

import { readFile } from 'node:fs/promises';
import { KIT_EXPERIENCES } from './demo-kit.mjs';
import { randomUUID, createHash } from 'node:crypto';
import postgres from 'postgres';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { EXPERIENCES, OPERATORS } from './demo-data.mjs';
import { loadLocalEnv } from './lib/local-env.mjs';
import { MEDIA_QUEUE_NAME, enqueueMediaVariants } from './lib/media-queue.mjs';

const KIT_ONLY = process.argv.includes('--kit-only');
const WITH_PHOTOS = !process.argv.includes('--no-photos');
const PHOTOS_ONLY = process.argv.includes('--photos-only');
const DOCUMENTS_ONLY = process.argv.includes('--documents-only');
const COMPLETE = process.argv.includes('--complete');
if (PHOTOS_ONLY && !WITH_PHOTOS) throw new Error('Choose --photos-only or --no-photos.');

/**
 * Five photographs per listing, as the charter asks of operators (RG-103).
 *
 * With fewer, a demonstration listing reopened for editing could never be
 * submitted again.
 */
const PHOTOS_PER_EXPERIENCE = 5;

if (process.env['NODE_ENV'] === 'production') {
  console.error('Refusing to seed demonstration data into production.');
  process.exit(1);
}

const {
  env,
  databaseUrl,
  redisUrl,
  s3Endpoint,
  s3PublicUrl: publicBase,
  s3Bucket: bucket,
} = loadLocalEnv();

if (!databaseUrl) {
  console.error('DATABASE_MIGRATION_URL is missing from .env.');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, onnotice: () => undefined });

const s3 = new S3Client({
  endpoint: s3Endpoint,
  region: env['S3_REGION'] ?? 'eu-west-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: env['S3_ACCESS_KEY'],
    secretAccessKey: env['S3_SECRET_KEY'],
  },
});

/** Where each city's meeting point sits, so distance search has something real. */
const COORDS = {
  Marrakech: [-7.9811, 31.6295],
  Fès: [-5.0003, 34.0331],
  Chefchaouen: [-5.2636, 35.1688],
  Merzouga: [-4.0134, 31.0997],
  Essaouira: [-9.7595, 31.5085],
  Agadir: [-9.5981, 30.4278],
  Ouarzazate: [-6.937, 30.9335],
  Rabat: [-6.8416, 34.0209],
  Tanger: [-5.834, 35.7595],
  Agafay: [-8.236, 31.493],
  Imlil: [-7.918, 31.136],
  Safi: [-9.237, 32.303],
  Taghazout: [-9.711, 30.544],
};

// -----------------------------------------------------------------------------
// Photographs
// -----------------------------------------------------------------------------

/**
 * A deliberately slow, sequential fetch against Wikimedia.
 *
 * The first version of this script fired twelve searches and sixty downloads as
 * fast as Node could issue them, and Commons answered "You are making too many
 * requests" — in plain text, so the JSON parse failed and the run reported
 * *zero photographs found* rather than "we were throttled". A rate limit that
 * surfaces as an empty result is the kind of failure that gets misdiagnosed as
 * a bad search query.
 *
 * So: one request at a time, spaced, with a real User-Agent naming the tool,
 * and an explicit backoff when the answer is 429. Their etiquette asks for
 * exactly this, and we are the guest here.
 */
const AGENT = 'Aslivo-demo-seed/1.0 (local development dataset; contact via repository)';
const GAP_MS = 2500;

let lastCall = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function politeFetch(url, attempt = 0) {
  const since = Date.now() - lastCall;
  if (since < GAP_MS) await sleep(GAP_MS - since);
  lastCall = Date.now();

  let response;

  try {
    response = await fetch(url, { headers: { 'User-Agent': AGENT } });
  } catch (error) {
    // A thrown fetch is a *network* failure — DNS, a reset, a dropped Wi-Fi —
    // and it used to end the whole run. One transient lookup failure after a
    // ten-minute backoff killed a script that had already done most of its
    // work. Retried like any other transient answer, and given up on quietly
    // afterwards: this is resumable, so the next run picks up what is missing.
    if (attempt >= 4) {
      console.warn(`    réseau indisponible, abandon de cette image (${error.message ?? error})`);
      return null;
    }
    await sleep(2000 * (attempt + 1));
    return politeFetch(url, attempt + 1);
  }

  if (response.status === 429 || response.status === 503) {
    if (attempt >= 4) return null;
    // Their Retry-After when they send one, otherwise widening backoff.
    const wait = Number(response.headers.get('retry-after') ?? 0) * 1000 || 2500 * (attempt + 1);
    process.stderr.write(`    (throttlé, nouvelle tentative dans ${Math.round(wait / 1000)} s)
`);
    await sleep(wait);
    return politeFetch(url, attempt + 1);
  }

  return response.ok ? response : null;
}

/**
 * Freely licensed photographs, searched on Wikimedia Commons.
 *
 * Commons rather than a random-placeholder service, for two reasons that both
 * matter to a demonstration: the pictures are actually of Morocco, and each one
 * carries an author and a licence that can be shown. CC BY and CC BY-SA oblige
 * whoever publishes to attribute, and a site displaying them is publishing.
 */
async function findPhotos(query, count, category) {
  const generator = category
    ? 'generator=categorymembers&gcmtype=file&gcmlimit=38&gcmtitle=' +
      encodeURIComponent(`Category:${category}`)
    : 'generator=search&gsrnamespace=6&gsrlimit=24&gsrsearch=' +
      encodeURIComponent(`filetype:bitmap ${query}`);
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&' +
    generator +
    '&prop=imageinfo&iiprop=url|extmetadata|size&iiurlwidth=1600';

  const response = await politeFetch(url);
  if (!response) return [];

  const body = await response.json();
  if (body.error) console.warn(`    Wikimedia: ${body.error.code} (${category ?? query})`);
  const pages = Object.values(body?.query?.pages ?? {});

  const usable = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info?.thumburl || !/\.jpe?g$/i.test(new URL(info.thumburl).pathname)) continue;

    const width = info.thumbwidth ?? 0;
    const height = info.thumbheight ?? 0;
    const long = Math.max(width, height);
    const short = Math.min(width, height);

    // The same rules the photographic charter applies (RG-103), checked here so
    // the demonstration set could survive the real upload path rather than only
    // the direct insert this script uses.
    if (long < 1600 || short < 900) continue;
    if (long / short > 2.2) continue;

    const meta = info.extmetadata ?? {};

    /**
     * The author's name, out of whatever Commons stored.
     *
     * The field is free-form HTML and often carries the boilerplate
     * "No machine-readable author provided. Lviatour assumed (based on
     * copyright claims)." — which is a note to editors, not a credit. Printing
     * it verbatim under a photograph is worse than useless: it is longer than
     * the caption and it hides the one word that discharges the licence.
     */
    const strip = (value) => {
      const text = (value ?? '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const assumed = text.match(
        /No machine-readable author provided\.\s*(.+?)\s+assumed \(based on copyright claims\)/i,
      );
      if (assumed) return assumed[1].trim();

      // Long attributions are usually a licence statement pasted into the
      // author field. Keep the head of it rather than a paragraph.
      return text.length > 60 ? `${text.slice(0, 57).trimEnd()}…` : text;
    };

    usable.push({
      url: info.thumburl,
      width,
      height,
      portrait: height > width,
      credit: [
        strip(meta.Artist?.value) || 'Wikimedia Commons',
        strip(meta.LicenseShortName?.value),
      ]
        .filter(Boolean)
        .join(' · '),
      source: info.descriptionurl,
    });
  }

  // The charter wants at least one portrait and two landscape in every set, so
  // a listing has something usable in whatever shape a layout needs. Ordering
  // the pick rather than taking the first five is what makes that likely.
  const portrait = usable.filter((photo) => photo.portrait);
  const landscape = usable.filter((photo) => !photo.portrait);
  const chosen = [...landscape.slice(0, 3), ...portrait.slice(0, 2)];

  for (const photo of [...landscape.slice(3), ...portrait.slice(2)]) {
    if (chosen.length >= count) break;
    chosen.push(photo);
  }

  return chosen.slice(0, count);
}

async function storePhoto(experienceId, photo) {
  const response = await politeFetch(photo.url);
  if (!response) return null;

  const body = Buffer.from(await response.arrayBuffer());
  const key = `experiences/${experienceId}/${randomUUID()}.jpg`;

  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'image/jpeg' }),
  );

  return { key, url: `${publicBase}/${bucket}/${key}`, bytes: body.byteLength };
}

// -----------------------------------------------------------------------------
// Rows
// -----------------------------------------------------------------------------

const DOCUMENT_TITLES = {
  RC: 'Registre de commerce',
  RCP_INSURANCE: 'Assurance RC professionnelle',
  GUIDE_LICENSE: 'Agrément de guide',
};

/** One page, plainly marked as a specimen: we hold no real certificate. */
function specimenPdf(lines) {
  // Built as latin1 so string length equals byte length, which is what the
  // cross-reference table counts in. WinAnsi covers the French accents.
  const escape = (text) => text.replace(/[\\()]/g, '\\$&');
  const text = lines
    .map(
      (line, index) =>
        `BT /F1 ${index === 0 ? 28 : 14} Tf 60 ${760 - index * 40} Td (${escape(line)}) Tj ET`,
    )
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** Stored under the operator's private prefix, like a document they uploaded. */
async function storeDocument(operatorId, legalName, docType) {
  const body = specimenPdf([
    'SPÉCIMEN',
    DOCUMENT_TITLES[docType],
    legalName,
    'Document fictif de démonstration, sans valeur légale.',
  ]);
  const key = `documents/${operatorId}/demo-${docType}.pdf`;
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'application/pdf' }),
  );
  return { file_url: key, file_hash_sha256: createHash('sha256').update(body).digest('hex') };
}

/** Earlier seeds recorded a `demo://` address with no file behind it. */
async function repairDocuments() {
  const rows = await sql`
    SELECT d.id, d.doc_type, d.operator_id, o.legal_name
    FROM operator_documents d JOIN operators o ON o.id = d.operator_id
    WHERE d.file_url LIKE 'demo://%' AND o.email LIKE '%@demo.invalid'
  `;
  for (const row of rows) {
    const file = await storeDocument(row.operator_id, row.legal_name, row.doc_type);
    await sql`
      UPDATE operator_documents
      SET file_url = ${file.file_url}, file_hash_sha256 = ${file.file_hash_sha256}
      WHERE id = ${row.id}
    `;
  }
  console.warn(`  ${rows.length} pièce(s) réparée(s)`);
}

async function insertDocument(operatorId, legalName, docType) {
  const file = await storeDocument(operatorId, legalName, docType);
  await sql`
    INSERT INTO operator_documents (
      operator_id, doc_type, file_url, file_hash_sha256, issued_at, expires_at, status, verified_at
    )
    VALUES (
      ${operatorId}, ${docType}, ${file.file_url}, ${file.file_hash_sha256},
      current_date - 30, current_date + 730, 'VALID', now()
    )
  `;
}

/**
 * Brings an existing demonstration set up to what a submission requires, adding
 * only what is missing: departures, prices and present photographs stay as they
 * are. The `--kit-only` listings keep their single local illustration.
 */
async function completeListings() {
  for (const operator of OPERATORS.filter((item) => item.guide)) {
    const [row] = await sql`
      SELECT id, legal_name FROM operators o
      WHERE email = ${operator.key + '@demo.invalid'}
        AND NOT EXISTS (SELECT 1 FROM operator_documents d
                        WHERE d.operator_id = o.id AND d.doc_type = 'GUIDE_LICENSE')
    `;
    if (!row) continue;
    await insertDocument(row.id, row.legal_name, 'GUIDE_LICENSE');
    console.warn(`  ${operator.key} — agrément de guide ajouté`);
  }

  const mediaIds = [];

  for (const experience of EXPERIENCES) {
    const [row] = await sql`
      SELECT e.id FROM experiences e JOIN operators o ON o.id = e.operator_id
      WHERE e.slug = ${experience.slug} AND o.email = ${experience.operator + '@demo.invalid'}
    `;
    if (!row) continue;

    const present = await sql`
      SELECT width, height, is_portrait, credit, position FROM experience_media
      WHERE experience_id = ${row.id} AND type = 'PHOTO' AND review_status = 'APPROVED'
    `;
    // The source address is not stored, so size and author identify a picture.
    // Too strict at worst, which only skips a candidate.
    const identity = (photo) => `${photo.width}x${photo.height} ${photo.credit}`;
    const seen = new Set(present.map(identity));
    let missingPortrait = present.some((photo) => photo.is_portrait) ? 0 : 1;
    let missing = Math.max(PHOTOS_PER_EXPERIENCE - present.length, missingPortrait);
    if (missing === 0) continue;

    let position = Math.max(-1, ...present.map((photo) => photo.position)) + 1;
    let added = 0;

    for (const [query, category] of [
      [experience.photoQuery],
      [experience.photoQuery, experience.photoCategory],
      [experience.photoQueryFallback],
    ]) {
      if (missing === 0) break;
      if (!query) continue;
      const found = await findPhotos(query, 40, category);
      found.sort((a, b) => Number(b.portrait) - Number(a.portrait));

      for (const photo of missingPortrait ? found : found.reverse()) {
        if (missing === 0) break;
        // The last free place is kept for the portrait the charter requires.
        if (seen.has(identity(photo)) || (!photo.portrait && missing <= missingPortrait)) continue;
        const stored = await storePhoto(row.id, photo).catch(() => null);
        if (!stored) continue;

        const [media] = await sql`
          INSERT INTO experience_media (
            experience_id, url, storage_key, type, position, width, height, is_portrait,
            review_status, reviewed_at, credit
          )
          VALUES (
            ${row.id}, ${stored.url}, ${stored.key}, 'PHOTO', ${position},
            ${photo.width}, ${photo.height}, ${photo.portrait}, 'APPROVED', now(), ${photo.credit}
          )
          RETURNING id
        `;
        mediaIds.push(media.id);
        seen.add(identity(photo));
        if (photo.portrait) missingPortrait = 0;
        position += 1;
        missing -= 1;
        added += 1;
        console.warn(`  ${experience.slug} — ${photo.source}`);
      }
    }

    console.warn(`  ${experience.slug} — ${added} photo(s) ajoutée(s), ${missing} manquante(s)`);
  }

  await queueVariants(mediaIds);
}

async function upsertOperator(operator) {
  // Looked up rather than upserted: `operators` carries no unique constraint on
  // the legal name, so ON CONFLICT has no arbiter to name and the statement
  // would simply fail. The email is the stable key this script owns.
  const email = `${operator.key}@demo.invalid`;
  const [existing] = await sql`SELECT id FROM operators WHERE email = ${email}`;

  const [row] = existing
    ? await sql`
        UPDATE operators
        SET status = 'VERIFIED', legal_name = ${operator.legalName},
            trade_name = ${operator.tradeName}, city = ${operator.city},
            contact_name = ${operator.contactName}, phone = ${operator.phone},
            verified_at = now(), updated_at = now()
        WHERE id = ${existing.id}
        RETURNING id
      `
    : await sql`
        INSERT INTO operators (
          legal_name, trade_name, legal_form, status, contact_name, phone, email, city,
          commission_rate_bps, payout_cycle_days, baseline_fill_rate_pct, verified_at
        )
        VALUES (
          ${operator.legalName}, ${operator.tradeName},
          ${operator.legalName.includes('Coopérative') ? 'COOPERATIVE' : 'SARL'},
          'VERIFIED', ${operator.contactName}, ${operator.phone},
          ${email}, ${operator.city},
          2000, 15, 45, now()
        )
        RETURNING id
      `;

  // Two years out. The sweep runs nightly and delists anything expired, so a
  // demonstration seeded with short-dated documents empties itself overnight.
  // Replaced rather than added to. Neither table carries a unique constraint
  // this script could arbitrate on, so a second run would otherwise leave two
  // insurance certificates and two licences per operator.
  await sql`DELETE FROM operator_documents WHERE operator_id = ${row.id}`;

  for (const docType of ['RC', 'RCP_INSURANCE', ...(operator.guide ? ['GUIDE_LICENSE'] : [])]) {
    await insertDocument(row.id, operator.legalName, docType);
  }

  if (operator.guide) {
    await sql`DELETE FROM guides WHERE operator_id = ${row.id}`;
    await sql`
      INSERT INTO guides (
        operator_id, full_name, license_number, license_category,
        license_expires_at, languages, status
      )
      VALUES (
        ${row.id}, ${operator.guide.fullName}, ${operator.guide.licenseNumber},
        ${operator.guide.category}, current_date + 730,
        ARRAY['fr','en','es']::language[], 'ACTIVE'
      )
    `;
  }

  return row.id;
}

async function upsertExperience(experience, operatorId, categories) {
  const [longitude, latitude] = COORDS[experience.city] ?? COORDS.Marrakech;

  const [row] = await sql`
    INSERT INTO experiences (
      operator_id, slug, status, category_id, city, duration_minutes,
      min_pax, max_pax, difficulty, wheelchair_access, hotel_pickup, languages,
      requires_guide_license, meeting_point_geog, cancellation_hours,
      min_pax_to_confirm, published_at
    )
    VALUES (
      ${operatorId}, ${experience.slug}, 'ACTIVE',
      ${categories.get(experience.category) ?? null}, ${experience.city},
      ${experience.durationMinutes}, ${experience.minPax}, ${experience.maxPax},
      ${experience.difficulty}, ${experience.wheelchairAccess}, ${experience.hotelPickup},
      ${experience.languages}::language[], ${experience.requiresGuideLicense},
      ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography,
      ${experience.cancellationHours}, ${experience.minPax}, now()
    )
    ON CONFLICT (slug) DO UPDATE
      SET status = 'ACTIVE', published_at = now(), updated_at = now()
    RETURNING id
  `;

  for (const lang of ['fr', 'en', 'es']) {
    const copy = experience[lang];
    await sql`
      INSERT INTO experience_i18n (
        experience_id, lang, title, summary, description,
        highlights, included, not_included, to_bring, meeting_instructions
      )
      VALUES (
        ${row.id}, ${lang}, ${copy.title}, ${copy.summary}, ${copy.description},
        ${copy.highlights}, ${copy.included},
        ${copy.notIncluded}, ${copy.toBring},
        ${copy.meetingInstructions}
      )
      ON CONFLICT (experience_id, lang) DO UPDATE SET
        title = EXCLUDED.title, summary = EXCLUDED.summary,
        description = EXCLUDED.description, highlights = EXCLUDED.highlights,
        included = EXCLUDED.included, not_included = EXCLUDED.not_included,
        to_bring = EXCLUDED.to_bring, meeting_instructions = EXCLUDED.meeting_instructions,
        updated_at = now()
    `;
  }

  // Rewritten rather than accumulated: running the seed twice must not leave
  // two overlapping price rules, which the resolver would have to arbitrate.
  await sql`DELETE FROM pricing_rules WHERE experience_id = ${row.id}`;
  await sql`
    INSERT INTO pricing_rules (
      experience_id, pricing_mode, audience, priority,
      price_adult_cents, price_child_cents, valid_from
    )
    VALUES (
      ${row.id}, 'PER_PERSON', 'STANDARD', 0,
      ${experience.priceAdultCents}, ${experience.priceChildCents ?? null}, current_date - 1
    )
  `;

  return row.id;
}

/**
 * Departures for the next six weeks.
 *
 * Only future slots, and none in the next twelve hours: a catalogue whose
 * soonest departure is already past its cut-off shows listings that cannot be
 * booked, which is the failure that costs the booking.
 */
async function seedSlots(experienceId, experience) {
  // The prototype supplies a local departure time and a reproducible seat count.
  // Leave existing slots alone, including any test bookings or holds.
  if (experience.start) {
    const inserted = await sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total, capacity_external, status)
      SELECT ${experienceId},
        (((now() AT TIME ZONE 'Africa/Casablanca')::date + day_offset) + ${experience.start}::time)
          AT TIME ZONE 'Africa/Casablanca',
        ${experience.maxPax}, ${experience.maxPax - experience.seats}, 'OPEN'
      FROM generate_series(1,42) AS days(day_offset)
      ON CONFLICT (experience_id,starts_at) DO NOTHING
    `;
    return inserted.count;
  }

  await sql`
    DELETE FROM availability_slots
    WHERE experience_id = ${experienceId} AND starts_at > now() AND capacity_booked = 0
  `;

  const rows = [];
  const startHour = experience.durationMinutes > 8 * 60 ? 16 : 9;

  for (let day = 1; day <= 42; day += 1) {
    // Not every experience runs every day. A calendar that is uniformly full
    // looks generated, and it hides the "last seats" state entirely.
    if (day % 7 === 0) continue;

    const date = new Date();
    date.setDate(date.getDate() + day);
    date.setHours(startHour, 0, 0, 0);
    rows.push({ at: new Date(date), capacity: experience.maxPax });

    if (experience.durationMinutes <= 4 * 60 && day % 2 === 1) {
      const second = new Date(date);
      second.setHours(startHour + 5, 0, 0, 0);
      rows.push({ at: second, capacity: experience.maxPax });
    }
  }

  for (const slot of rows) {
    // A handful of nearly-full departures, so the interface has the state it
    // is designed to show rather than only the happy one.
    const booked = Math.random() < 0.18 ? Math.max(0, slot.capacity - 2) : 0;

    await sql`
      INSERT INTO availability_slots (
        experience_id, starts_at, capacity_total, capacity_booked, status
      )
      VALUES (${experienceId}, ${slot.at}, ${slot.capacity}, ${booked}, 'OPEN')
      ON CONFLICT DO NOTHING
    `;
  }

  return rows.length;
}

async function seedIllustration(experienceId, experience) {
  const key = `experiences/${experienceId}/${experience.photo}.webp`;
  const file = new URL(`../apps/web/public/photos/${experience.photo}.webp`, import.meta.url);
  const body = await readFile(file);
  // All six supplied files are lossy WebP (VP8).
  if (body.toString('ascii', 12, 16) !== 'VP8 ') throw new Error('Unexpected image format');
  const width = body.readUInt16LE(26) & 0x3fff;
  const height = body.readUInt16LE(28) & 0x3fff;
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'image/webp' }),
  );
  const result = await sql`
    INSERT INTO experience_media (experience_id,url,storage_key,type,position,alt_fr,alt_en,alt_es,
      width,height,is_portrait,review_status,reviewed_at,credit)
    SELECT ${experienceId},${publicBase + '/' + bucket + '/' + key},${key},'PHOTO',0,
      ${experience.fr.title},${experience.en.title},${experience.es.title},
      ${width},${height},false,'APPROVED',now(),'Aslivo · Illustration IA de démonstration'
    WHERE NOT EXISTS (SELECT 1 FROM experience_media WHERE experience_id=${experienceId})
  `;
  return result.count;
}

async function seedPhotos(experienceId, experience) {
  if (experience.photo) return seedIllustration(experienceId, experience);

  // Resumable, and that is not a convenience.
  //
  // Wikimedia throttles, politely and correctly, and a run that takes minutes
  // will sometimes be interrupted. A seed that starts from zero each time can
  // never finish under a rate limit — it spends its whole budget re-fetching
  // what it already has. Skipping listings that are already furnished means
  // running it twice finishes the job.
  const [already] = await sql`
    SELECT count(*)::int AS n
    FROM experience_media
    WHERE experience_id = ${experienceId} AND credit IS NOT NULL
  `;

  if (already.n >= PHOTOS_PER_EXPERIENCE) {
    process.stderr.write(`    déjà ${already.n} photo(s), passé\n`);
    return already.n;
  }

  let photos = await findPhotos(experience.photoQuery, PHOTOS_PER_EXPERIENCE);

  // Commons can return a search backend error in an HTTP 200 response.
  // Category listings use a separate API and retain the same licence metadata.
  if (photos.length === 0 && experience.photoCategory) {
    photos = await findPhotos(
      experience.photoQuery,
      PHOTOS_PER_EXPERIENCE,
      experience.photoCategory,
    );
  }

  // Some subjects are simply not well covered. Commons has very little of a
  // hammam interior, and reasonably so — it is a place people undress. Rather
  // than publish a listing with one photograph, fall back to a broader term
  // that is still honestly about the same experience.
  if (photos.length < 2 && experience.photoQueryFallback) {
    const extra = await findPhotos(experience.photoQueryFallback, PHOTOS_PER_EXPERIENCE);
    const seen = new Set(photos.map((photo) => photo.url));
    photos = [...photos, ...extra.filter((photo) => !seen.has(photo.url))].slice(
      0,
      PHOTOS_PER_EXPERIENCE,
    );
  }

  if (photos.length === 0) {
    // Said plainly. Silence here is what turned a rate limit into "no results".
    process.stderr.write(`    aucune photo utilisable pour « ${experience.photoQuery} »
`);
    return 0;
  }

  if (!PHOTOS_ONLY) await sql`DELETE FROM experience_media WHERE experience_id = ${experienceId}`;

  let position = 0;

  for (const photo of photos) {
    // Individually guarded. A listing with three photographs is worth having;
    // losing all four because the fourth timed out is not.
    const stored = await storePhoto(experienceId, photo).catch(() => null);
    if (!stored) continue;

    // Alt text on the first photograph only. It is the one the catalogue card
    // uses and the one that carries meaning; a screen reader announcing five
    // near-identical descriptions of the same listing is worse than silence.
    const first = position === 0;

    await sql`
      INSERT INTO experience_media (
        experience_id, url, storage_key, type, position,
        alt_fr, alt_en, alt_es, width, height, is_portrait,
        review_status, reviewed_at, credit
      )
      VALUES (
        ${experienceId}, ${stored.url}, ${stored.key}, 'PHOTO', ${position},
        ${first ? experience.fr.title : null},
        ${first ? experience.en.title : null},
        ${first ? experience.es.title : null},
        ${photo.width}, ${photo.height}, ${photo.portrait},
        'APPROVED', now(), ${photo.credit}
      )
    `;

    position += 1;
  }

  return position;
}

// -----------------------------------------------------------------------------

async function queueVariants(mediaIds) {
  if (mediaIds.length === 0) return;

  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(MEDIA_QUEUE_NAME, { connection });

  try {
    await enqueueMediaVariants(queue, mediaIds);
    console.warn(`  ${mediaIds.length} encodages en file — le worker les traite en arrière-plan`);
  } finally {
    await queue.close();
    await connection.quit().catch(() => undefined);
  }
}

async function main() {
  console.warn('\nJeu de démonstration — Aslivo\n');

  if (DOCUMENTS_ONLY) {
    await repairDocuments();
    return;
  }

  if (COMPLETE) {
    await completeListings();
    return;
  }

  const categoryRows = await sql`SELECT id, slug FROM categories`;
  const categories = new Map(categoryRows.map((row) => [row.slug, row.id]));

  if (categories.size === 0) {
    console.error('Aucune catégorie en base. Lancez d’abord : pnpm run db:seed');
    process.exitCode = 1;
    return;
  }

  const listings = KIT_ONLY ? KIT_EXPERIENCES : EXPERIENCES;
  const operatorIds = new Map();
  if (!PHOTOS_ONLY) {
    for (const operator of OPERATORS) {
      if (KIT_ONLY) {
        if (!listings.some((item) => item.operator === operator.key)) continue;
        const [existing] =
          await sql`SELECT id FROM operators WHERE email=${operator.key + '@demo.invalid'}`;
        if (existing) {
          operatorIds.set(operator.key, existing.id);
          continue;
        }
      }
      operatorIds.set(operator.key, await upsertOperator(operator));
    }
    console.warn(`  ${operatorIds.size} opérateurs vérifiés, agréments valides 2 ans`);
  }

  const mediaIds = [];
  let slotCount = 0;
  let photoCount = 0;

  for (const experience of listings) {
    let experienceId;
    if (PHOTOS_ONLY) {
      const [row] = await sql`
        SELECT e.id FROM experiences e
        JOIN operators o ON o.id = e.operator_id
        WHERE e.slug = ${experience.slug} AND o.email = ${experience.operator + '@demo.invalid'}
          AND NOT EXISTS (SELECT 1 FROM experience_media m WHERE m.experience_id = e.id)
      `;
      if (!row) continue;
      experienceId = row.id;
    } else {
      const operatorId = operatorIds.get(experience.operator);
      if (KIT_ONLY) {
        const [existing] =
          await sql`SELECT id,operator_id FROM experiences WHERE slug=${experience.slug}`;
        if (existing && existing.operator_id !== operatorId)
          throw new Error('Existing listing belongs to a different operator');
        experienceId = existing?.id;
      }
      experienceId ??= await upsertExperience(experience, operatorId, categories);
      slotCount += await seedSlots(experienceId, experience);
    }

    if (WITH_PHOTOS) {
      const added = await seedPhotos(experienceId, experience);
      photoCount += added;
      process.stderr.write(`  ${experience.slug} — ${added} photo(s)\n`);
    }
  }

  if (!PHOTOS_ONLY) {
    console.warn(`\n  ${listings.length} expériences publiées, trilingues`);
    console.warn(`  ${slotCount} départs sur six semaines`);
  }

  if (WITH_PHOTOS && photoCount > 0) {
    console.warn(`  ${photoCount} photographies, créditées`);

    const pending = await sql`
      SELECT id FROM experience_media WHERE variants_generated_at IS NULL AND storage_key IS NOT NULL
    `;
    mediaIds.push(...pending.map((row) => row.id));
  }

  await queueVariants(mediaIds);

  console.warn('\n  Ouvrez http://localhost:3100/fr/\n');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
