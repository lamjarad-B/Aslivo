import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';

/**
 * What a dispute is for: freezing money.
 *
 * The payout rule has read `hasOpenDispute` since Phase 13 against a hardcoded
 * `false`. These tests check the two things that decide whether the real column
 * can be trusted — that a booking cannot carry two open claims at once, and
 * that a dispute cannot be marked settled without saying what was decided.
 *
 * Run against the restricted role: what matters is what the running application
 * can do, not what a superuser could.
 */

const migrationUrl = process.env['DATABASE_MIGRATION_URL'];
const appUrl = process.env['DATABASE_URL'];
const canRun = Boolean(migrationUrl && appUrl);

if (!canRun) {
  console.warn('Skipping dispute tests: DATABASE_MIGRATION_URL and DATABASE_URL are required.');
}

describe.skipIf(!canRun)('disputes', () => {
  let migration: Database;
  let app: Database;
  let close: () => Promise<void>;

  let bookingId: string;
  let operatorId: string;

  beforeAll(async () => {
    const asMigration = createDatabase({ url: migrationUrl!, max: 2 });
    const asApp = createDatabase({ url: appUrl!, max: 2 });
    migration = asMigration.db;
    app = asApp.db;
    close = async () => {
      await asMigration.client.end();
      await asApp.client.end();
    };

    const suffix = Date.now().toString(36);

    const [operator] = await migration.execute<{ id: string }>(sql`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', ${'Dispute Operator ' + suffix}, 'Contact',
              ${'+2125' + suffix.slice(-8).padStart(8, '0')}, 'Essaouira', 'VERIFIED')
      RETURNING id
    `);
    operatorId = operator!.id;

    const [experience] = await migration.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${'dispute-' + suffix}, 'Essaouira', 120, 1, 8)
      RETURNING id
    `);

    const [slot] = await migration.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experience!.id}, now() - interval '5 days', 8)
      RETURNING id
    `);

    const [customer] = await migration.execute<{ id: string }>(sql`
      INSERT INTO customers (full_name, phone) VALUES ('Client litige', '+212600000000')
      RETURNING id
    `);

    const [order] = await migration.execute<{ id: string }>(sql`
      INSERT INTO orders (reference, customer_id, source, channel, status, gross_amount_cents)
      VALUES (${'DIS-' + suffix}, ${customer!.id}, 'HOTEL', 'CONCIERGE', 'CONFIRMED', 100000)
      RETURNING id
    `);

    const [booking] = await migration.execute<{ id: string }>(sql`
      INSERT INTO bookings (
        order_id, reference, experience_id, operator_id, slot_id, customer_id, status,
        commission_channel, commission_rate_bps, pax_adult, gross_amount_cents,
        commission_cents, operator_amount_cents, price_breakdown, confirmed_at, executed_at
      )
      VALUES (${order!.id}, ${'DIS-' + suffix + '-1'}, ${experience!.id}, ${operatorId},
              ${slot!.id}, ${customer!.id}, 'EXECUTED', 'CONCIERGE', 2200, 1, 100000,
              22000, 78000, '{}'::jsonb, now() - interval '5 days', now() - interval '5 days')
      RETURNING id
    `);
    bookingId = booking!.id;
  });

  afterAll(async () => {
    await close?.();
  });

  async function failureOf(run: () => Promise<unknown>): Promise<string> {
    try {
      await run();
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause;
      return cause?.message ?? (error as Error).message;
    }

    throw new Error('Expected the statement to be refused, but it succeeded.');
  }

  function openDispute() {
    return app.execute<{ id: string }>(sql`
      INSERT INTO disputes (booking_id, operator_id, reason, opened_by, resolution_due_at,
                            description)
      VALUES (${bookingId}, ${operatorId}, 'NOT_AS_DESCRIBED', 'CUSTOMER',
              now() + interval '5 days', 'Le circuit annoncé n’a pas été effectué.')
      RETURNING id
    `);
  }

  it('opens a dispute', async () => {
    const [row] = await openDispute();

    expect(row?.id).toBeTruthy();
  });

  it('freezes the payout while the dispute is open', async () => {
    // This is the whole reason the table exists. `selectPayable` reads exactly
    // this predicate, so a booking under claim must report true here.
    const rows = await app.execute<{ has_open_dispute: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM disputes d
        WHERE d.booking_id = ${bookingId} AND d.status NOT IN ('RESOLVED', 'CLOSED')
      ) AS has_open_dispute
    `);

    expect(rows[0]?.has_open_dispute).toBe(true);
  });

  it('refuses a second open dispute on the same booking', async () => {
    // Two concurrent claims would let two resolutions each refund the booking.
    expect(await failureOf(() => openDispute())).toMatch(/disputes_one_open_per_booking/);
  });

  it('refuses to settle a dispute without saying what was decided', async () => {
    // A dispute marked resolved with no outcome unfreezes the payout while
    // nobody has actually ruled on it.
    const message = await failureOf(() =>
      app.execute(sql`
        UPDATE disputes SET status = 'RESOLVED' WHERE booking_id = ${bookingId}
      `),
    );

    expect(message).toMatch(/disputes_resolution_is_complete/);
  });

  it('refuses a refund with no outcome that admits one', async () => {
    const message = await failureOf(() =>
      app.execute(sql`
        UPDATE disputes SET refund_cents = 50000 WHERE booking_id = ${bookingId}
      `),
    );

    expect(message).toMatch(/disputes_refund_needs_outcome/);
  });

  it('settles a dispute with an outcome, and unfreezes the payout', async () => {
    await app.execute(sql`
      UPDATE disputes
      SET status = 'RESOLVED', outcome = 'REFUND_PARTIAL', refund_cents = 30000,
          resolved_at = now(), resolution_note = 'Remboursement partiel accordé.'
      WHERE booking_id = ${bookingId}
    `);

    const rows = await app.execute<{ has_open_dispute: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM disputes d
        WHERE d.booking_id = ${bookingId} AND d.status NOT IN ('RESOLVED', 'CLOSED')
      ) AS has_open_dispute
    `);

    expect(rows[0]?.has_open_dispute).toBe(false);
  });

  it('allows a new claim once the previous one is settled', async () => {
    // The partial index only covers open disputes, so a settled one does not
    // block a genuinely new claim — which is how a resolved dispute stays
    // terminal without leaving the traveller with no recourse.
    const [row] = await openDispute();

    expect(row?.id).toBeTruthy();
  });

  it('refuses to delete a dispute', async () => {
    // A dispute is the record of a decision about money.
    expect(await failureOf(() => app.execute(sql`DELETE FROM disputes`))).toMatch(
      /permission denied/i,
    );
  });

  it('refuses an incident with nothing to investigate', async () => {
    const message = await failureOf(() =>
      app.execute(sql`
        INSERT INTO incidents (operator_id, severity, reported_by, description)
        VALUES (${operatorId}, 'MAJOR', 'CUSTOMER', 'Rien à rattacher.')
      `),
    );

    expect(message).toMatch(/incidents_needs_context/);
  });

  it('records an incident against a booking', async () => {
    const [row] = await app.execute<{ id: string }>(sql`
      INSERT INTO incidents (booking_id, operator_id, severity, reported_by, description,
                             escalated_at)
      VALUES (${bookingId}, ${operatorId}, 'CRITICAL', 'CUSTOMER',
              'Chute pendant la randonnée.', now())
      RETURNING id
    `);

    expect(row?.id).toBeTruthy();
  });
});
