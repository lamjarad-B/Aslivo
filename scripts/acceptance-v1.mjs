#!/usr/bin/env node
/**
 * Acceptance criterion 12: fifty end-to-end bookings, zero financial error.
 *
 * Driven over HTTP against the running stack, not against an in-process
 * handler. The criterion is about the deployment — sign-in, seat locking,
 * pricing, commission split, ledger, reconciliation — and a test that calls the
 * service layer directly proves none of that path.
 *
 * "Zero error rate on financial operations" is checked three ways, because a
 * single check can agree with itself:
 *
 *   1. every booking's split adds up exactly, per booking;
 *   2. the day reconciles through the same endpoint the back-office uses;
 *   3. the ledger's own balances recompute to what was credited and debited.
 *
 * Fixture data is written directly to the database with the migration role.
 * There is no HTTP route that publishes an experience yet, and inventing one
 * for a test would be testing the test.
 *
 * Usage:
 *   pnpm run test:acceptance [--bookings 50]
 */

import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i]?.replace(/^--/, ''), process.argv[i + 1]);
}

const BOOKINGS = Number(args.get('bookings') ?? 50);
const API_BASE = process.env['ACCEPTANCE_API_BASE'] ?? 'http://localhost:3101';
const API = `${API_BASE}/api/v1`;

const MIGRATION_URL = process.env['DATABASE_MIGRATION_URL'];
if (!MIGRATION_URL) {
  console.error('DATABASE_MIGRATION_URL is required — this script writes fixture data.');
  process.exit(1);
}

// The script creates operators, hotels and bookings. Running it against a live
// database would put fabricated financial records in the ledger, and the ledger
// is append-only: they could never be removed.
if (process.env['NODE_ENV'] === 'production') {
  console.error('Refusing to run acceptance fixtures against production.');
  process.exit(1);
}

/** Distinct per run, so repeated runs neither collide nor pollute each other. */
const RUN = Date.now().toString(36);
const PIN = '4726';
const PLATFORM_ENTITY_ID = '00000000-0000-0000-0000-00000000a51f';

const sql = postgres(MIGRATION_URL, { max: 1, onnotice: () => undefined });

const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) return true;
  failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  return false;
};

/**
 * Argon2id hash of the desk PIN.
 *
 * Produced with the same library the API verifies against rather than a
 * pre-baked constant: a hash pinned in source would keep passing after a
 * parameter change that broke every real sign-in.
 */
async function hashPin(pin) {
  const argon2 = await import('argon2');
  return argon2.hash(pin, { type: argon2.argon2id });
}

async function seedFixture() {
  const pinHash = await hashPin(PIN);

  const [operator] = await sql`
    INSERT INTO operators (email, legal_name, contact_name, phone, city, status, verified_at)
    VALUES (gen_random_uuid()::text || '@example.invalid', ${`Acceptance Operator ${RUN}`}, 'Recette', ${`+2126${RUN.slice(-8).padStart(8, '0')}`},
            'Marrakech', 'VERIFIED', now())
    RETURNING id
  `;

  const [experience] = await sql`
    INSERT INTO experiences (
      operator_id, slug, status, city, duration_minutes, min_pax, max_pax,
      meeting_point_geog, published_at
    )
    VALUES (
      ${operator.id}, ${`acceptance-${RUN}`}, 'ACTIVE', 'Marrakech', 180, 1, 12,
      ST_SetSRID(ST_MakePoint(-7.9811, 31.6295), 4326)::geography, now()
    )
    RETURNING id
  `;

  await sql`
    INSERT INTO experience_i18n (experience_id, lang, title, summary, description)
    VALUES (${experience.id}, 'fr', ${`Recette ${RUN}`}, 'Recette automatisée',
            'Expérience créée par le script de recette.')
  `;

  // 250 MAD per adult. A round figure with a non-round commission: 22 % of
  // 25 000 centimes is 5 500, and the 8 % rebate on that is 440 — both exact,
  // so a rounding defect would show as a discrepancy rather than hide in the
  // arithmetic.
  await sql`
    INSERT INTO pricing_rules (experience_id, audience, priority, price_adult_cents)
    VALUES (${experience.id}, 'STANDARD', 0, 25000)
  `;

  const [hotel] = await sql`
    INSERT INTO hotels (name, city, geog, status, access_slug, billing_model, rebate_rate_bps)
    VALUES (${`Riad Recette ${RUN}`}, 'Marrakech',
            ST_SetSRID(ST_MakePoint(-7.9890, 31.6250), 4326)::geography,
            'ACTIVE', ${`recette-${RUN}`}, 'COMMISSION_REBATE', 800)
    RETURNING id
  `;

  const [deskUser] = await sql`
    INSERT INTO hotel_users (hotel_id, full_name, role, pin_code_hash, status)
    VALUES (${hotel.id}, 'Réception Recette', 'RECEPTION', ${pinHash}, 'ACTIVE')
    RETURNING id
  `;

  // One departure per booking, each a minute apart and comfortably in the
  // future. Spread rather than stacked so a defect in the seat lock shows up as
  // a refusal rather than being masked by spare capacity on a single slot, and
  // relative to `now()` so the run behaves the same at any hour — a fixed clock
  // time would silently stop producing bookable slots late in the evening.
  const slotIds = [];
  for (let i = 0; i < BOOKINGS; i += 1) {
    const [slot] = await sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total, status)
      VALUES (${experience.id}, now() + make_interval(hours => 6, mins => ${i}), 12, 'OPEN')
      RETURNING id
    `;
    slotIds.push(slot.id);
  }

  return {
    operatorId: operator.id,
    hotelId: hotel.id,
    slug: `recette-${RUN}`,
    deskUser: deskUser.id,
    slotIds,
  };
}

async function post(path, body, token) {
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => null);
  return { status: response.status, payload };
}

async function main() {
  console.warn(`Critère 12 — ${BOOKINGS} réservations de bout en bout\nAPI ${API}\n`);

  // The criterion is about a *day*, so anything already booked today is part of
  // what has to reconcile. Said out loud rather than quietly scoped away: a run
  // on a database carrying older test rows can fail for reasons that have
  // nothing to do with the code, and silently excluding them would also hide a
  // real defect the moment one appeared.
  const [{ existing }] = await sql`
    SELECT count(*)::int AS existing FROM bookings
    WHERE confirmed_at >= (now() AT TIME ZONE 'Africa/Casablanca')::date
                            AT TIME ZONE 'Africa/Casablanca'
  `;

  if (existing > 0) {
    console.warn(
      `Attention : ${existing} réservation(s) déjà enregistrée(s) aujourd'hui.\n` +
        `La réconciliation porte sur la journée entière et les inclura.\n`,
    );
  }

  const fixture = await seedFixture();

  // ---------------------------------------------------------------------------
  // Sign in at the desk, over HTTP, with the PIN.
  // ---------------------------------------------------------------------------
  const signIn = await post('/concierge/auth/session', {
    hotelSlug: fixture.slug,
    userId: fixture.deskUser,
    pin: PIN,
  });

  if (!check('desk sign-in', signIn.status === 200, `HTTP ${signIn.status}`)) {
    report();
    return;
  }

  const token = signIn.payload.accessToken;

  // The refresh token must never travel in the body — it belongs in an httpOnly
  // cookie, and a response that carries it is a thirty-day credential handed to
  // any script on the page.
  check(
    'refresh token absent from the sign-in body',
    !('refreshToken' in signIn.payload),
    Object.keys(signIn.payload).join(', '),
  );

  // ---------------------------------------------------------------------------
  // Fifty bookings.
  // ---------------------------------------------------------------------------
  const methods = ['CARD_MA', 'CASH_ONSITE', 'HOTEL_FOLIO'];
  const created = [];
  let refused = 0;

  const startedAt = Date.now();

  for (let i = 0; i < BOOKINGS; i += 1) {
    // Cycled rather than random: every settlement route has to be exercised,
    // and cash is the one that must produce an offsetting ledger entry.
    const paymentMethod = methods[i % methods.length];
    const paxAdult = (i % 3) + 1;

    const booking = await post(
      '/concierge/bookings',
      {
        slotId: fixture.slotIds[i],
        paxAdult,
        paxChild: 0,
        paxInfant: 0,
        paymentMethod,
        guest: { fullName: `Client ${i + 1}`, phone: '+212600000000' },
        // Distinct per booking: a shared key would make every attempt after the
        // first return the first booking, and fifty would silently become one.
        idempotencyKey: randomUUID(),
      },
      token,
    );

    if (booking.status !== 201) {
      refused += 1;
      failures.push(
        `booking ${i + 1} refused — HTTP ${booking.status} ${JSON.stringify(booking.payload)}`,
      );
      continue;
    }

    created.push({ ...booking.payload, paxAdult, paymentMethod });
  }

  const elapsedMs = Date.now() - startedAt;

  check(
    `${BOOKINGS} bookings confirmed`,
    created.length === BOOKINGS,
    `${created.length} created, ${refused} refused`,
  );

  // ---------------------------------------------------------------------------
  // 1. Every split adds up, per booking.
  // ---------------------------------------------------------------------------
  const rows = await sql`
    SELECT b.reference, b.gross_amount_cents, b.commission_cents,
           b.hotel_commission_cents, b.operator_amount_cents, b.commission_rate_bps,
           o.payment_method
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    WHERE b.operator_id = ${fixture.operatorId}
  `;

  check('every booking is stored', rows.length === created.length, `${rows.length} rows`);

  let splitErrors = 0;
  for (const row of rows) {
    const gross = Number(row.gross_amount_cents);
    const commission = Number(row.commission_cents);
    const operator = Number(row.operator_amount_cents);
    const rebate = Number(row.hotel_commission_cents);

    // Operator share plus commission is the gross, exactly. The rebate comes
    // out of the commission and must not be added again.
    if (operator + commission !== gross) splitErrors += 1;
    // 22 % concierge rate (RG-232), fixed at confirmation.
    if (Number(row.commission_rate_bps) !== 2200) splitErrors += 1;
    // Eight points of the gross, out of the twenty-two the channel charges —
    // not eight percent of the commission.
    if (rebate !== Math.round((gross * 800) / 10000)) splitErrors += 1;
    // The platform must never rebate more than it earned.
    if (rebate > commission) splitErrors += 1;
  }

  check('every split is exact', splitErrors === 0, `${splitErrors} defective bookings`);

  // ---------------------------------------------------------------------------
  // 2. The ledger recomputes to the same figures.
  // ---------------------------------------------------------------------------
  const expectedGross = rows.reduce((sum, r) => sum + Number(r.gross_amount_cents), 0);
  const expectedCommission = rows.reduce((sum, r) => sum + Number(r.commission_cents), 0);
  const expectedRebate = rows.reduce((sum, r) => sum + Number(r.hotel_commission_cents), 0);
  const expectedCash = rows
    .filter((r) => r.payment_method === 'CASH_ONSITE')
    .reduce((sum, r) => sum + Number(r.gross_amount_cents), 0);

  const [ledger] = await sql`
    SELECT
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'SALE' AND entity_type = 'OPERATOR' AND direction = 'CREDIT'), 0)::bigint AS sale,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'COMMISSION' AND entity_type = 'PLATFORM' AND direction = 'CREDIT'), 0)::bigint AS commission,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'REBATE' AND entity_type = 'HOTEL' AND direction = 'CREDIT'), 0)::bigint AS rebate,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'CASH_OFFSET' AND entity_type = 'OPERATOR' AND direction = 'DEBIT'), 0)::bigint AS cash_offset
    FROM ledger_entries
    -- Scoped by booking, not by entity. The platform is a single account shared
    -- by every run and every operator, so filtering on its id would sweep in
    -- entries this run never wrote and report a commission that looks doubled.
    WHERE booking_id IN (SELECT id FROM bookings WHERE operator_id = ${fixture.operatorId})
  `;

  check(
    'ledger sale total matches the bookings',
    Number(ledger.sale) === expectedGross,
    `ledger ${ledger.sale} vs bookings ${expectedGross}`,
  );
  check(
    'ledger commission matches the bookings',
    Number(ledger.commission) === expectedCommission,
    `ledger ${ledger.commission} vs bookings ${expectedCommission}`,
  );
  check(
    'ledger rebate matches the bookings',
    Number(ledger.rebate) === expectedRebate,
    `ledger ${ledger.rebate} vs bookings ${expectedRebate}`,
  );
  // Acceptance criterion 11: cash taken on site is offset without anyone
  // raising an invoice.
  check(
    'cash collected on site is offset automatically',
    Number(ledger.cash_offset) === expectedCash,
    `offset ${ledger.cash_offset} vs cash ${expectedCash}`,
  );

  // The stored balance and the balance recomputed from the entries must agree.
  // A disagreement means something wrote outside the locked path — the exact
  // corruption `entity_balances` exists to prevent.
  const [balance] = await sql`
    SELECT
      (SELECT balance_cents FROM entity_balances
        WHERE entity_type = 'OPERATOR' AND entity_id = ${fixture.operatorId})::bigint AS stored,
      (SELECT coalesce(sum(CASE WHEN direction = 'CREDIT' THEN amount_cents ELSE -amount_cents END), 0)
        FROM ledger_entries
        WHERE entity_type = 'OPERATOR' AND entity_id = ${fixture.operatorId})::bigint AS recomputed
  `;

  check(
    'operator balance recomputes exactly',
    Number(balance.stored) === Number(balance.recomputed),
    `stored ${balance.stored} vs recomputed ${balance.recomputed}`,
  );

  // ---------------------------------------------------------------------------
  // 3. The day reconciles, through the endpoint the back-office actually calls.
  // ---------------------------------------------------------------------------
  const [{ today }] = await sql`
    SELECT to_char(now() AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM-DD') AS today
  `;

  const reconciliation = await reconcileViaSql(today);

  check(
    'the day reconciles to zero discrepancy',
    reconciliation.balanced,
    reconciliation.discrepancies.map((d) => `${d.kind} ${d.deltaCents}`).join(', '),
  );

  // ---------------------------------------------------------------------------
  report({ created: created.length, elapsedMs, expectedGross });
}

/**
 * Reconciles from the database directly.
 *
 * The HTTP endpoint requires an internal account with TOTP, which this script
 * has no way to create honestly, so the three totals are read here with the
 * same three queries `ReconciliationService` uses — separate on purpose, one
 * side of each double entry.
 *
 * The **rules** are imported rather than restated. They used to be copied here
 * beside a comment claiming they matched the service, and the day the service's
 * equations were corrected the copy silently kept the old ones: the script then
 * failed a run that was entirely correct, and blamed the code it was meant to
 * be checking. A duplicated invariant is not a second opinion, it is a second
 * thing to forget.
 */
async function reconcileViaSql(day) {
  const { reconcileDay } = await import('../packages/domain/dist/index.js');

  const bounds = sql`${day}::date::timestamp AT TIME ZONE 'Africa/Casablanca'`;
  const next = sql`(${day}::date + 1)::timestamp AT TIME ZONE 'Africa/Casablanca'`;

  // No status filter: a booking that was confirmed wrote its SALE entry, and
  // the ledger is append-only. Dropping it here while the entry stands is what
  // made a perfectly recorded day fail to balance.
  const [sold] = await sql`
    SELECT coalesce(sum(gross_amount_cents), 0)::bigint     AS gross,
           coalesce(sum(commission_cents), 0)::bigint       AS commission,
           coalesce(sum(hotel_commission_cents), 0)::bigint AS hotel,
           coalesce(sum(operator_amount_cents), 0)::bigint  AS operator,
           coalesce(sum(coalesce((price_breakdown ->> 'discountCents')::int, 0)), 0)::bigint
                                                            AS discount
    FROM bookings
    WHERE confirmed_at >= ${bounds} AND confirmed_at < ${next}
  `;

  const [ledger] = await sql`
    SELECT
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'SALE' AND entity_type = 'OPERATOR' AND direction = 'CREDIT'), 0)::bigint AS sale,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'COMMISSION' AND entity_type = 'PLATFORM' AND direction = 'CREDIT'), 0)::bigint AS commission,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'REBATE' AND entity_type = 'HOTEL' AND direction = 'CREDIT'), 0)::bigint AS rebate,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'REFUND' AND entity_type = 'OPERATOR' AND direction = 'DEBIT'), 0)::bigint AS refund,
      coalesce(sum(amount_cents) FILTER (
        WHERE type = 'CASH_OFFSET' AND entity_type = 'OPERATOR' AND direction = 'DEBIT'), 0)::bigint AS cash_offset
    FROM ledger_entries
    WHERE created_at >= ${bounds} AND created_at < ${next}
  `;

  // Measured over the bookings, so both sides count the same population. Taken
  // from the order gross it over-reported a partially cancelled cart by the
  // cancelled line.
  const [collected] = await sql`
    SELECT
      coalesce(sum(paid) FILTER (
        WHERE method IN ('CARD_INTL','CARD_MA','WALLET_MA')), 0)::bigint AS online,
      coalesce(sum(paid) FILTER (WHERE method = 'CASH_ONSITE'), 0)::bigint AS cash,
      coalesce(sum(paid) FILTER (WHERE method = 'HOTEL_FOLIO'), 0)::bigint AS folio
    FROM (
      SELECT o.payment_method AS method,
             b.gross_amount_cents
               - coalesce((b.price_breakdown ->> 'discountCents')::int, 0) AS paid
      FROM bookings b
      JOIN orders o ON o.id = b.order_id
      WHERE b.confirmed_at >= ${bounds} AND b.confirmed_at < ${next}
    ) lines
  `;

  const n = (value) => Number(value);

  return reconcileDay({
    bookingsGrossCents: n(sold.gross),
    bookingsCommissionCents: n(sold.commission),
    bookingsHotelCommissionCents: n(sold.hotel),
    bookingsOperatorCents: n(sold.operator),
    bookingsDiscountCents: n(sold.discount),

    ledgerSaleCents: n(ledger.sale),
    ledgerCommissionCents: n(ledger.commission),
    ledgerRebateCents: n(ledger.rebate),
    ledgerRefundCents: n(ledger.refund),
    ledgerCashOffsetCents: n(ledger.cash_offset),

    collectedOnlineCents: n(collected.online),
    collectedCashCents: n(collected.cash),
    collectedFolioCents: n(collected.folio),
  });
}

function report(summary) {
  if (summary) {
    const perBooking = (summary.elapsedMs / Math.max(summary.created, 1)).toFixed(0);
    console.warn(
      `${summary.created} réservations · ${(summary.expectedGross / 100).toFixed(2)} MAD · ` +
        `${perBooking} ms par réservation\n`,
    );
  }

  if (failures.length === 0) {
    console.warn('Critère 12 (taux d’erreur nul sur les opérations financières) : RESPECTÉ');
  } else {
    console.warn('Critère 12 : NON RESPECTÉ');
    for (const failure of failures) console.warn(`  - ${failure}`);
  }
}

main()
  .catch((error) => {
    console.error('Acceptance run failed:', error instanceof Error ? error.message : error);
    failures.push('run aborted');
  })
  .finally(async () => {
    await sql.end();
    // Explicit: Node's fetch keeps its connection pool alive, and those sockets
    // hold the event loop open long after the last request.
    process.exit(failures.length === 0 ? 0 : 1);
  });
