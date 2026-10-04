#!/usr/bin/env node
/**
 * Acceptance criterion 2: a traveller books and pays in under ninety seconds.
 *
 * Driven over HTTP against the running stack. The criterion is about the
 * deployment — the public catalogue, the seat lock, the pricing rules, the
 * payment provider, the webhook, the ledger — and a test calling services
 * directly would prove none of it.
 *
 * The basket deliberately spans **two operators**. A single-line order is the
 * easy case and hides everything that matters about a cart: that each operator
 * is credited their own line, that a refused line takes the whole order with
 * it, and that cancelling one line leaves the other alone.
 *
 * Fixture data is written directly with the migration role. There is still no
 * HTTP route that publishes an experience — that is Phase 4's missing half, and
 * inventing one here would be testing the test.
 *
 * Usage:
 *   pnpm run test:funnel
 */

import { createHmac, randomUUID } from 'node:crypto';
import postgres from 'postgres';

const API_BASE = process.env['ACCEPTANCE_API_BASE'] ?? 'http://localhost:3101';
const API = `${API_BASE}/api/v1`;

const MIGRATION_URL = process.env['DATABASE_MIGRATION_URL'];
if (!MIGRATION_URL) {
  console.error('DATABASE_MIGRATION_URL is required — this script writes fixture data.');
  process.exit(1);
}

const WEBHOOK_SECRET = process.env['PAYMENT_WEBHOOK_SECRET'];
if (!WEBHOOK_SECRET) {
  console.error('PAYMENT_WEBHOOK_SECRET is required — the script signs its own callbacks.');
  process.exit(1);
}

// The script confirms orders and writes ledger entries. The ledger is
// append-only: fabricated financial records could never be removed.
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
// Fixture
// -----------------------------------------------------------------------------

async function seedExperience(label, priceAdultCents, city, slots) {
  const [operator] = await sql`
    INSERT INTO operators (email, legal_name, contact_name, phone, city, status, verified_at)
    VALUES (gen_random_uuid()::text || '@example.invalid', ${`Funnel ${label} ${RUN}`}, 'Recette',
            ${`+2127${label.charCodeAt(0)}${RUN.slice(-7).padStart(7, '0')}`},
            ${city}, 'VERIFIED', now())
    RETURNING id
  `;

  const slug = `funnel-${label}-${RUN}`;

  const [experience] = await sql`
    INSERT INTO experiences (
      operator_id, slug, status, city, duration_minutes, min_pax, max_pax,
      wheelchair_access, meeting_point_geog, cancellation_hours, published_at
    )
    VALUES (
      ${operator.id}, ${slug}, 'ACTIVE', ${city}, 180, 1, 12, true,
      ST_SetSRID(ST_MakePoint(-7.9811, 31.6295), 4326)::geography, 24, now()
    )
    RETURNING id
  `;

  await sql`
    INSERT INTO experience_i18n (experience_id, lang, title, summary, description)
    VALUES (${experience.id}, 'fr', ${`Tunnel ${label} ${RUN}`},
            'Recette automatisée du tunnel voyageur.',
            'Expérience créée par le script de recette du tunnel.')
  `;

  // An approved photo, because the catalogue only shows approved ones — the
  // photographic charter is enforceable precisely because a refused image never
  // reaches a card (RG-103).
  await sql`
    INSERT INTO experience_media (experience_id, url, type, position, alt_fr,
                                  width, height, is_portrait, review_status)
    VALUES (${experience.id}, ${`https://cdn.invalid/${slug}.jpg`}, 'PHOTO', 0,
            'Vue du site', 1920, 1080, false, 'APPROVED')
  `;

  await sql`
    INSERT INTO pricing_rules (experience_id, audience, priority, price_adult_cents,
                               price_child_cents)
    VALUES (${experience.id}, 'STANDARD', 0, ${priceAdultCents},
            ${Math.round(priceAdultCents / 2)})
  `;

  const slotIds = [];
  for (const { hours, capacity } of slots) {
    const [slot] = await sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total, status)
      VALUES (${experience.id}, now() + make_interval(hours => ${hours}), ${capacity}, 'OPEN')
      RETURNING id
    `;
    slotIds.push(slot.id);
  }

  return { operatorId: operator.id, experienceId: experience.id, slug, slotIds };
}

// -----------------------------------------------------------------------------
// HTTP
// -----------------------------------------------------------------------------

async function call(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const payload = await response.json().catch(() => null);
  return { status: response.status, payload };
}

const get = (path) => call('GET', path);
const post = (path, body) => call('POST', path, body);

/**
 * A signed provider callback.
 *
 * Signed with the same HMAC the simulator verifies, over the exact bytes sent —
 * not over a re-serialised object, which is the mistake the endpoint exists to
 * refuse.
 */
async function webhook(event) {
  const raw = Buffer.from(JSON.stringify(event), 'utf8');
  const signature = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');

  const response = await fetch(`${API}/payments/webhooks/intl`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': signature },
    body: raw,
  });

  return { status: response.status };
}

// -----------------------------------------------------------------------------

async function main() {
  console.warn(`Critère 2 — tunnel voyageur de bout en bout\nAPI ${API}\n`);

  const a = await seedExperience('a', 30000, 'Marrakech', [
    { hours: 30, capacity: 10 },
    { hours: 54, capacity: 10 },
  ]);
  const b = await seedExperience('b', 45000, 'Marrakech', [{ hours: 30, capacity: 10 }]);

  // ---------------------------------------------------------------------------
  console.warn('\nCatalogue public');

  const search = await get(`/catalog/experiences?city=Marrakech&pax=2&perPage=48`);
  check('la recherche répond', search.status === 200, `HTTP ${search.status}`);

  const slugs = (search.payload?.items ?? []).map((item) => item.slug);
  check('les deux expériences sont listées', slugs.includes(a.slug) && slugs.includes(b.slug));

  const card = (search.payload?.items ?? []).find((item) => item.slug === a.slug);
  check(
    'la carte porte un prix « à partir de »',
    card?.fromPriceCents === 30000 && card?.priceBasis === 'PER_PERSON',
    JSON.stringify({ from: card?.fromPriceCents, basis: card?.priceBasis }),
  );
  check('la carte porte une photo approuvée', typeof card?.imageUrl === 'string');

  const filtered = await get(`/catalog/experiences?city=Marrakech&maxPriceCents=35000&perPage=48`);
  const filteredSlugs = (filtered.payload?.items ?? []).map((item) => item.slug);
  check(
    'le filtre de prix exclut la plus chère',
    filteredSlugs.includes(a.slug) && !filteredSlugs.includes(b.slug),
  );

  const detail = await get(`/catalog/experiences/${a.slug}`);
  check('la fiche répond', detail.status === 200, `HTTP ${detail.status}`);
  check('la fiche porte son opérateur', typeof detail.payload?.operatorName === 'string');

  const departures = await get(`/catalog/experiences/${a.slug}/departures?pax=2`);
  check('les départs sont datés et tarifés', (departures.payload ?? []).length === 2);
  check(
    'le prix du départ vaut deux adultes',
    departures.payload?.[0]?.totalCents === 60000,
    String(departures.payload?.[0]?.totalCents),
  );

  // A delisted experience must be a 404, never a 403: distinguishing them tells
  // an anonymous caller that a listing exists and why it is hidden — which is
  // its operator's compliance state.
  await sql`UPDATE experiences SET status = 'PAUSED' WHERE id = ${b.experienceId}`;
  const hidden = await get(`/catalog/experiences/${b.slug}`);
  check('une expérience dépubliée répond 404', hidden.status === 404, `HTTP ${hidden.status}`);
  await sql`UPDATE experiences SET status = 'ACTIVE' WHERE id = ${b.experienceId}`;

  // ---------------------------------------------------------------------------
  console.warn('\nDevis');

  const basket = [
    { slotId: a.slotIds[0], adults: 2, children: 0, infants: 0 },
    { slotId: b.slotIds[0], adults: 1, children: 1, infants: 0 },
  ];

  const quoted = await post('/checkout/quote', { lines: basket, isResident: false });
  check('le devis répond', quoted.status === 200, JSON.stringify(quoted.payload));

  // 2 × 300 + (450 + 225) = 600 + 675 = 1 275 MAD.
  check(
    'le total du panier est exact',
    quoted.payload?.totalCents === 127500,
    String(quoted.payload?.totalCents),
  );

  // Quoting must reserve nothing: a traveller adjusting the party size would
  // otherwise take seats out of inventory on every keystroke.
  const [{ held }] = await sql`
    SELECT coalesce(sum(capacity_held), 0)::int AS held
    FROM availability_slots WHERE id = ANY(${[a.slotIds[0], b.slotIds[0]]})
  `;
  check('le devis ne réserve rien', held === 0, `capacity_held = ${held}`);

  const refused = await post('/checkout/quote', {
    lines: basket,
    isResident: false,
    promoCode: 'CODE-QUI-NEXISTE-PAS',
  });
  check(
    'un code inconnu est refusé avec son motif',
    refused.payload?.promotion?.applied === false &&
      refused.payload.promotion.reason === 'UNKNOWN_CODE',
    JSON.stringify(refused.payload?.promotion),
  );

  // ---------------------------------------------------------------------------
  console.warn('\nCommande et paiement');

  // The booking conditions are accepted, or nothing is held. Refused before
  // the real order so it cannot take seats the next check counts.
  const unaccepted = await post('/checkout/orders', {
    lines: basket,
    traveller: {
      fullName: 'Sans Conditions',
      email: `terms-${RUN}@example.invalid`,
      phone: '+212600000002',
      language: 'fr',
      isResident: false,
    },
    source: 'SEO',
    idempotencyKey: randomUUID(),
  });
  check(
    'une commande sans acceptation des conditions est refusée',
    unaccepted.status >= 400 && unaccepted.status < 500 && unaccepted.status !== 409,
    `HTTP ${unaccepted.status}`,
  );

  const started = Date.now();
  const idempotencyKey = randomUUID();

  const created = await post('/checkout/orders', {
    lines: basket,
    traveller: {
      fullName: 'Camille Voyageuse',
      email: `funnel-${RUN}@example.invalid`,
      phone: '+212600000000',
      language: 'fr',
      isResident: false,
    },
    source: 'SEO',
    idempotencyKey,
    acceptTerms: true,
  });

  check('la commande est créée', created.status === 201, JSON.stringify(created.payload));

  const orderId = created.payload?.orderId;

  // Everything below reads the order back from the database. Without an id
  // there is nothing to read, and the run would fail on a driver error that
  // says nothing about what actually went wrong.
  if (!orderId) {
    console.error('\nLa commande n’a pas été créée — les contrôles suivants sont sans objet.');
    failures.push('la commande est créée');
    return;
  }

  check('la commande porte deux lignes', created.payload?.lines?.length === 2);
  check(
    'la commande est en attente de paiement',
    created.payload?.status === 'PENDING',
    created.payload?.status,
  );
  check('les places sont bloquées avec une échéance', Boolean(created.payload?.holdExpiresAt));

  const [{ heldAfter }] = await sql`
    SELECT coalesce(sum(capacity_held), 0)::int AS "heldAfter"
    FROM availability_slots WHERE id = ANY(${[a.slotIds[0], b.slotIds[0]]})
  `;
  check('quatre places sont retenues', heldAfter === 4, `capacity_held = ${heldAfter}`);

  // A resubmitted checkout must return the original order rather than take a
  // second set of seats. Without it the traveller finds out when two vouchers
  // arrive.
  const replayed = await post('/checkout/orders', {
    lines: basket,
    traveller: {
      fullName: 'Camille Voyageuse',
      email: `funnel-${RUN}@example.invalid`,
      phone: '+212600000000',
      language: 'fr',
      isResident: false,
    },
    source: 'SEO',
    idempotencyKey,
    acceptTerms: true,
  });

  check(
    'une soumission rejouée rend la même commande',
    Boolean(replayed.payload?.orderId) && replayed.payload.orderId === orderId,
    `${replayed.payload?.orderId} ≠ ${orderId}`,
  );

  const [{ heldReplay }] = await sql`
    SELECT coalesce(sum(capacity_held), 0)::int AS "heldReplay"
    FROM availability_slots WHERE id = ANY(${[a.slotIds[0], b.slotIds[0]]})
  `;
  check('elle ne prend pas de secondes places', heldReplay === 4, `capacity_held = ${heldReplay}`);

  const payment = await post(`/checkout/orders/${orderId}/payment`, {
    method: 'CARD_INTL',
    returnUrl: 'http://localhost:3000/fr/commande/retour',
  });

  check(
    'l’intention de paiement est créée',
    payment.status === 200,
    JSON.stringify(payment.payload),
  );
  check(
    'elle porte le montant du panier',
    payment.payload?.amountCents === 127500,
    String(payment.payload?.amountCents),
  );

  const [{ providerRef }] = await sql`
    SELECT provider_ref AS "providerRef" FROM payments WHERE order_id = ${orderId}
  `;

  // ---------------------------------------------------------------------------
  console.warn('\nRappel du prestataire');

  const forged = await fetch(`${API}/payments/webhooks/intl`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': 'deadbeef' },
    body: JSON.stringify({
      id: `evt-forged-${RUN}`,
      type: 'payment.captured',
      paymentRef: providerRef,
      amountCents: 127500,
    }),
  });

  check('un rappel mal signé répond 200 sans rien faire', forged.status === 200);

  const [{ stillPending }] = await sql`
    SELECT status AS "stillPending" FROM orders WHERE id = ${orderId}
  `;
  check(
    'la commande reste en attente après un faux rappel',
    stillPending === 'PENDING',
    stillPending,
  );

  const eventId = `evt-${RUN}`;
  const captured = await webhook({
    id: eventId,
    type: 'payment.captured',
    paymentRef: providerRef,
    amountCents: 127500,
    currency: 'MAD',
  });

  check('le rappel signé est accepté', captured.status === 200);

  const elapsed = (Date.now() - started) / 1000;

  // ---------------------------------------------------------------------------
  console.warn('\nConfirmation');

  const confirmed = await get(`/checkout/orders/${orderId}`);
  check(
    'la commande est confirmée',
    confirmed.payload?.status === 'CONFIRMED',
    confirmed.payload?.status,
  );
  check(
    'les deux lignes sont confirmées',
    (confirmed.payload?.lines ?? []).every((line) => line.status === 'CONFIRMED'),
  );

  const [{ booked }] = await sql`
    SELECT coalesce(sum(capacity_booked), 0)::int AS booked
    FROM availability_slots WHERE id = ANY(${[a.slotIds[0], b.slotIds[0]]})
  `;
  check(
    'les places sont passées de retenues à réservées',
    booked === 4,
    `capacity_booked = ${booked}`,
  );

  // Each operator credited their own line, and nothing aggregated across them.
  const ledger = await sql`
    SELECT entity_type, entity_id, direction, type, amount_cents::bigint AS amount
    FROM ledger_entries WHERE order_id = ${orderId}
    ORDER BY created_at, type
  `;

  const saleFor = (operatorId) =>
    ledger
      .filter((e) => e.entity_id === operatorId && e.type === 'SALE')
      .reduce((sum, e) => sum + Number(e.amount), 0);

  check(
    'l’opérateur A est crédité de sa propre ligne',
    saleFor(a.operatorId) === 60000,
    String(saleFor(a.operatorId)),
  );
  check(
    'l’opérateur B est crédité de la sienne',
    saleFor(b.operatorId) === 67500,
    String(saleFor(b.operatorId)),
  );

  const commissionCredited = ledger
    .filter((e) => e.type === 'COMMISSION' && e.entity_type === 'PLATFORM')
    .reduce((sum, e) => sum + Number(e.amount), 0);

  // 20 % of 127 500.
  check(
    'la commission plateforme vaut 20 %',
    commissionCredited === 25500,
    String(commissionCredited),
  );

  // Not "all debits equal all credits".
  //
  // This ledger records what the platform owes each party, not a balance sheet:
  // the traveller's payment has no account here, so the SALE credit to an
  // operator has no counterpart entry and the two totals are never meant to
  // match. What must balance is each *movement between two parties* — a
  // commission debited from an operator is credited to the platform, to the
  // centime, or one side of the split has gone missing.
  const commissionDebited = ledger
    .filter((e) => e.type === 'COMMISSION' && e.direction === 'DEBIT')
    .reduce((sum, e) => sum + Number(e.amount), 0);

  check(
    'chaque commission débitée est créditée en face',
    commissionDebited === commissionCredited,
    `${commissionDebited} ≠ ${commissionCredited}`,
  );

  // And what each operator is left owed is their gross less their commission —
  // the invariant the whole model rests on: the operator is paid the agreed
  // price, and the platform's margin comes out of the platform's side.
  const netFor = (operatorId) =>
    ledger
      .filter((e) => e.entity_id === operatorId)
      .reduce(
        (sum, e) => sum + (e.direction === 'CREDIT' ? Number(e.amount) : -Number(e.amount)),
        0,
      );

  check(
    'l’opérateur A est laissé devant son brut moins sa commission',
    netFor(a.operatorId) === 48000,
    String(netFor(a.operatorId)),
  );
  check('idem pour l’opérateur B', netFor(b.operatorId) === 54000, String(netFor(b.operatorId)));

  // A redelivered capture must not confirm twice: the second set of entries
  // could never be taken back out of an append-only ledger.
  await webhook({
    id: eventId,
    type: 'payment.captured',
    paymentRef: providerRef,
    amountCents: 127500,
    currency: 'MAD',
  });

  const [{ entries }] = await sql`
    SELECT count(*)::int AS entries FROM ledger_entries WHERE order_id = ${orderId}
  `;
  check(
    'un rappel rejoué n’écrit pas une seconde fois',
    entries === ledger.length,
    `${entries} ≠ ${ledger.length}`,
  );

  // ---------------------------------------------------------------------------
  console.warn('\nBon d’échange');

  // Issued by the worker, off the payment path. Polled rather than assumed:
  // the point of it being asynchronous is that the payment did not wait for it.
  let vouchers = [];
  for (let attempt = 0; attempt < 20 && vouchers.length < 2; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    vouchers = await sql`
      SELECT v.short_code FROM vouchers v
      JOIN bookings bk ON bk.id = v.booking_id
      WHERE bk.order_id = ${orderId}
    `;
  }

  check('un bon est émis par ligne', vouchers.length === 2, `${vouchers.length} bon(s)`);

  // ---------------------------------------------------------------------------
  console.warn('\nAnnulation d’une ligne');

  const lineToCancel = confirmed.payload.lines[0];
  const otherLine = confirmed.payload.lines[1];

  const cancelled = await post(
    `/checkout/orders/${orderId}/bookings/${lineToCancel.bookingId}/cancel`,
    { reason: 'changement de programme' },
  );

  check('l’annulation est acceptée', cancelled.status === 200, JSON.stringify(cancelled.payload));
  check('elle est gratuite hors des 24 h', cancelled.payload?.free === true);
  check(
    'elle rembourse ce qui a été payé pour cette ligne',
    cancelled.payload?.refundCents === lineToCancel.grossAmountCents,
    `${cancelled.payload?.refundCents} ≠ ${lineToCancel.grossAmountCents}`,
  );

  const after = await get(`/checkout/orders/${orderId}`);
  const survivor = (after.payload?.lines ?? []).find((l) => l.bookingId === otherLine.bookingId);

  check('l’autre ligne est intacte', survivor?.status === 'CONFIRMED', survivor?.status);
  check(
    'la commande est partiellement annulée',
    after.payload?.status === 'PARTIALLY_CANCELLED',
    after.payload?.status,
  );

  const [{ seatsBack }] = await sql`
    SELECT capacity_booked AS "seatsBack" FROM availability_slots WHERE id = ${a.slotIds[0]}
  `;
  check('la place annulée retourne au stock', seatsBack === 0, `capacity_booked = ${seatsBack}`);

  // ---------------------------------------------------------------------------
  console.warn('\nTout ou rien sur un panier');

  const scarce = await sql`
    INSERT INTO availability_slots (experience_id, starts_at, capacity_total, status)
    VALUES (${a.experienceId}, now() + make_interval(hours => 72), 1, 'OPEN')
    RETURNING id
  `;

  const partial = await post('/checkout/orders', {
    lines: [
      { slotId: a.slotIds[1], adults: 2, children: 0, infants: 0 },
      { slotId: scarce[0].id, adults: 4, children: 0, infants: 0 },
    ],
    traveller: {
      fullName: 'Panier Refusé',
      email: `refuse-${RUN}@example.invalid`,
      phone: '+212600000001',
      language: 'fr',
      isResident: false,
    },
    source: 'DIRECT',
    idempotencyKey: randomUUID(),
    acceptTerms: true,
  });

  check(
    'un panier dont une ligne ne passe pas est refusé',
    partial.status === 409,
    `HTTP ${partial.status}`,
  );

  const [{ leaked }] = await sql`
    SELECT capacity_held AS leaked FROM availability_slots WHERE id = ${a.slotIds[1]}
  `;
  check('aucune place n’est laissée derrière', leaked === 0, `capacity_held = ${leaked}`);

  // ---------------------------------------------------------------------------
  console.warn('\nAccès');

  // The customer-facing reference is sequential — it has to be quotable over
  // the phone — so it must never be accepted as a lookup key.
  const byReference = await get(`/checkout/orders/${confirmed.payload.reference}`);
  check(
    'la référence client n’ouvre pas la commande',
    byReference.status === 404,
    `HTTP ${byReference.status}`,
  );

  // ---------------------------------------------------------------------------
  console.warn(`\nDurée réserver + payer : ${elapsed.toFixed(1)} s (budget 90 s)`);
  check('critère 2 : moins de 90 secondes', elapsed < 90, `${elapsed.toFixed(1)} s`);

  console.warn('');

  if (failures.length > 0) {
    console.error(`${failures.length} contrôle(s) en échec :`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }

  console.warn('Critère 2 (le voyageur réserve et paie) : RESPECTÉ');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
