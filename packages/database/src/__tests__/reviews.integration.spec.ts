import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';

/**
 * RG-251, enforced where it cannot be forgotten.
 *
 * No review is ever removed on an operator's request. A catalogue where
 * operators curate their own reviews is worth nothing to a traveller, and
 * travellers are why operators are on the platform at all. So the rule lives in
 * the database: the application role has no DELETE, and a trigger keeps the
 * invariant if a future migration mistakenly re-grants it.
 *
 * Run against the **restricted** role, not the migration role. Testing this as
 * a superuser would prove nothing about what the running application can do.
 */

const migrationUrl = process.env['DATABASE_MIGRATION_URL'];
const appUrl = process.env['DATABASE_URL'];
const canRun = Boolean(migrationUrl && appUrl);

if (!canRun) {
  console.warn('Skipping review tests: DATABASE_MIGRATION_URL and DATABASE_URL are required.');
}

describe.skipIf(!canRun)('reviews', () => {
  let migration: Database;
  let app: Database;
  let close: () => Promise<void>;

  let bookingId: string;
  let experienceId: string;
  let operatorId: string;
  let customerId: string;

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
      VALUES (gen_random_uuid()::text || '@test.invalid', ${'Review Operator ' + suffix}, 'Contact',
              ${'+2128' + suffix.slice(-8).padStart(8, '0')}, 'Fès', 'VERIFIED')
      RETURNING id
    `);
    operatorId = operator!.id;

    const [experience] = await migration.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${'review-' + suffix}, 'Fès', 180, 1, 10)
      RETURNING id
    `);
    experienceId = experience!.id;

    const [slot] = await migration.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experienceId}, now() - interval '2 days', 10)
      RETURNING id
    `);

    const [customer] = await migration.execute<{ id: string }>(sql`
      INSERT INTO customers (full_name, phone) VALUES ('Voyageuse', '+212600000000')
      RETURNING id
    `);
    customerId = customer!.id;

    const [order] = await migration.execute<{ id: string }>(sql`
      INSERT INTO orders (reference, customer_id, source, channel, status, gross_amount_cents)
      VALUES (${'REV-' + suffix}, ${customerId}, 'HOTEL', 'CONCIERGE', 'CONFIRMED', 25000)
      RETURNING id
    `);

    const [booking] = await migration.execute<{ id: string }>(sql`
      INSERT INTO bookings (
        order_id, reference, experience_id, operator_id, slot_id, customer_id, status,
        commission_channel, commission_rate_bps, pax_adult, gross_amount_cents,
        commission_cents, operator_amount_cents, price_breakdown, confirmed_at, executed_at
      )
      VALUES (${order!.id}, ${'REV-' + suffix + '-1'}, ${experienceId}, ${operatorId},
              ${slot!.id}, ${customerId}, 'EXECUTED', 'CONCIERGE', 2200, 1, 25000,
              5500, 19500, '{}'::jsonb, now() - interval '2 days', now() - interval '2 days')
      RETURNING id
    `);
    bookingId = booking!.id;
  });

  afterAll(async () => {
    await close?.();
  });

  /**
   * The message PostgreSQL actually produced.
   *
   * Drizzle wraps a failed statement in "Failed query: …" and hangs the real
   * error off `cause`. Asserting on the wrapper would pass for any failure at
   * all, including the statement being malformed — which is precisely not what
   * these tests are about.
   */
  async function failureOf(run: () => Promise<unknown>): Promise<string> {
    try {
      await run();
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause;
      return cause?.message ?? (error as Error).message;
    }

    throw new Error('Expected the statement to be refused, but it succeeded.');
  }

  async function insertReview(rating = 5): Promise<string> {
    const [row] = await app.execute<{ id: string }>(sql`
      INSERT INTO reviews (booking_id, experience_id, operator_id, customer_id, rating, body)
      VALUES (${bookingId}, ${experienceId}, ${operatorId}, ${customerId}, ${rating}, 'Très bien.')
      RETURNING id
    `);
    return row!.id;
  }

  it('accepts a review from the application role', async () => {
    const id = await insertReview();

    expect(id).toBeTruthy();
  });

  it('refuses a second review for the same booking', async () => {
    // "Have they already reviewed this?" is a race between two submissions from
    // the same tab, and an application-level check loses it.
    expect(await failureOf(() => insertReview())).toMatch(/duplicate key|unique/i);
  });

  it('refuses to delete a review (RG-251)', async () => {
    // The application role has no DELETE at all. Moderation's strongest action
    // hides a review; nothing removes it.
    expect(await failureOf(() => app.execute(sql`DELETE FROM reviews`))).toMatch(
      /permission denied/i,
    );
  });

  it('refuses a rejection with no reason', async () => {
    // A refusal nobody can explain afterwards is not a decision a colleague or
    // a regulator can review.
    const message = await failureOf(() =>
      app.execute(sql`UPDATE reviews SET status = 'REJECTED' WHERE booking_id = ${bookingId}`),
    );

    expect(message).toMatch(/reviews_rejection_needs_reason/);
  });

  it('accepts a rejection that carries one', async () => {
    await app.execute(sql`
      UPDATE reviews SET status = 'REJECTED', moderation_reason = 'propos diffamatoires'
      WHERE booking_id = ${bookingId}
    `);

    const rows = await app.execute<{ status: string }>(sql`
      SELECT status FROM reviews WHERE booking_id = ${bookingId}
    `);

    expect(rows[0]?.status).toBe('REJECTED');
  });

  it('refuses a rating outside one to five', async () => {
    const [other] = await migration.execute<{ id: string }>(sql`
      SELECT id FROM bookings WHERE id <> ${bookingId} LIMIT 1
    `);

    if (!other) return;

    const message = await failureOf(() =>
      app.execute(sql`
        INSERT INTO reviews (booking_id, experience_id, operator_id, customer_id, rating)
        VALUES (${other.id}, ${experienceId}, ${operatorId}, ${customerId}, 6)
      `),
    );

    expect(message).toMatch(/reviews_rating_range/);
  });

  it('keeps the trigger even if DELETE were granted again', async () => {
    // Defence in depth: the REVOKE is the primary control, but a future
    // migration that re-grants DELETE must not silently reopen the hole.
    await migration.execute(sql`GRANT DELETE ON reviews TO aslivo_app`);

    try {
      expect(await failureOf(() => app.execute(sql`DELETE FROM reviews`))).toMatch(
        /never deleted/i,
      );
    } finally {
      await migration.execute(sql`REVOKE DELETE ON reviews FROM aslivo_app`);
    }
  });
});
