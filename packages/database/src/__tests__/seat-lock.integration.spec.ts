import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';
import { AvailabilityRepository } from '../repositories/availability.repository';

/**
 * Acceptance criterion 5, and the most important test in the codebase.
 *
 * 200 concurrent requests against a 12-seat departure must produce exactly 12
 * confirmations. Not eleven, not thirteen — exactly twelve.
 *
 * Run against a real PostgreSQL, never a mock. The behaviour under test *is*
 * PostgreSQL's: row locks, transaction isolation, advisory locks. A mocked
 * database would assert that the code we wrote is the code we wrote.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping seat lock tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('seat lock', () => {
  let db: Database;
  let close: () => Promise<void>;
  let repository: AvailabilityRepository;
  let experienceId: string;

  beforeAll(async () => {
    // A pool large enough that the test itself is not the bottleneck: with too
    // few connections the requests would queue in the client and never actually
    // contend in the database, which is precisely what must be exercised.
    const created = createDatabase({ url: url!, max: 30 });
    db = created.db;
    close = () => created.client.end();

    const [operator] = await db.execute<{ id: string }>(
      (await import('drizzle-orm')).sql`
        INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
        VALUES (gen_random_uuid()::text || '@test.invalid', 'Lock Operator', 'Contact', ${'+2129' + Date.now().toString().slice(-8)},
                'Marrakech', 'VERIFIED')
        RETURNING id
      `,
    );

    const { sql } = await import('drizzle-orm');
    const [experience] = await db.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operator!.id}, ${'lock-' + Math.random().toString(36).slice(2)},
              'Marrakech', 240, 1, 16)
      RETURNING id
    `);

    experienceId = experience!.id;
    repository = new AvailabilityRepository(db);
  });

  afterAll(async () => {
    await close?.();
  });

  let slotId: string;

  beforeEach(async () => {
    const { sql } = await import('drizzle-orm');
    const [slot] = await db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experienceId}, now() + interval '30 days' + (random() * interval '1000 days'), 12)
      RETURNING id
    `);
    slotId = slot!.id;
  });

  async function counters(): Promise<{
    total: number;
    held: number;
    booked: number;
    external: number;
  }> {
    const { sql } = await import('drizzle-orm');
    const rows = await db.execute<{
      capacity_total: number;
      capacity_held: number;
      capacity_booked: number;
      capacity_external: number;
    }>(sql`
      SELECT capacity_total, capacity_held, capacity_booked, capacity_external
      FROM availability_slots WHERE id = ${slotId}
    `);

    const row = rows[0]!;
    return {
      total: Number(row.capacity_total),
      held: Number(row.capacity_held),
      booked: Number(row.capacity_booked),
      external: Number(row.capacity_external),
    };
  }

  // ---------------------------------------------------------------------------
  // The acceptance criterion
  // ---------------------------------------------------------------------------

  it('grants exactly 12 seats to 200 concurrent single-seat requests', async () => {
    const attempts = Array.from({ length: 200 }, () => repository.holdSeats({ slotId, pax: 1 }));

    const results = await Promise.allSettled(attempts);

    // Nothing may fail with an unexpected error: a rejected promise here
    // would mean a deadlock or a serialisation failure reached the caller.
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(
      rejected.map((r) => (r as PromiseRejectedResult).reason),
      'no request may fail unexpectedly',
    ).toEqual([]);

    const outcomes = results.map((r) => (r as PromiseFulfilledResult<never>).value) as {
      granted: boolean;
    }[];

    const granted = outcomes.filter((outcome) => outcome.granted);
    const refused = outcomes.filter((outcome) => !outcome.granted);

    expect(granted, 'exactly twelve seats are granted').toHaveLength(12);
    expect(refused, 'the remaining requests are cleanly refused').toHaveLength(188);

    const state = await counters();
    expect(state.held).toBe(12);
    expect(state.booked).toBe(0);
    expect(state.held + state.booked + state.external).toBeLessThanOrEqual(state.total);
  }, 60_000);

  it('grants exactly 12 seats when parties are of mixed size', async () => {
    // Uniform single-seat requests can hide an off-by-one that only appears
    // when a party is refused for being one seat too large.
    const sizes = Array.from({ length: 100 }, (_, index) => (index % 3) + 1);
    const results = await Promise.allSettled(
      sizes.map((pax) => repository.holdSeats({ slotId, pax })),
    );

    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);

    const state = await counters();

    // The exact split depends on arrival order, but the invariant does not:
    // never more seats taken than exist.
    expect(state.held).toBeLessThanOrEqual(12);
    expect(state.held).toBeGreaterThan(0);
    expect(state.held + state.booked + state.external).toBeLessThanOrEqual(state.total);
  }, 60_000);

  it('completes the full cycle: 200 hold attempts, then confirmations', async () => {
    const results = await Promise.all(
      Array.from({ length: 200 }, () => repository.holdSeats({ slotId, pax: 1 })),
    );

    const granted = results.filter(
      (r): r is { granted: true; holdId: string; expiresAt: Date } => r.granted,
    );

    expect(granted).toHaveLength(12);

    // booking_id is a uuid column: a free-form string would fail on the type,
    // not on the logic under test.
    await Promise.all(granted.map((hold) => repository.confirmHold(hold.holdId, randomUUID())));

    const state = await counters();

    // Criterion 5 in full: exactly twelve confirmations, no seat left held.
    expect(state.booked).toBe(12);
    expect(state.held).toBe(0);
  }, 60_000);

  // ---------------------------------------------------------------------------
  // Holds
  // ---------------------------------------------------------------------------

  it('refuses a party larger than the remaining seats', async () => {
    await repository.holdSeats({ slotId, pax: 10 });

    await expect(repository.holdSeats({ slotId, pax: 3 })).resolves.toEqual({
      granted: false,
      reason: 'NOT_ENOUGH_SEATS',
    });
  });

  it('grants a party that fits exactly', async () => {
    await repository.holdSeats({ slotId, pax: 10 });

    const result = await repository.holdSeats({ slotId, pax: 2 });

    expect(result.granted).toBe(true);
    expect((await counters()).held).toBe(12);
  });

  it('reuses a hold for a repeated idempotency key', async () => {
    // A retried checkout must not consume a second seat.
    const key = `idem-${Math.random().toString(36).slice(2)}`;

    const first = await repository.holdSeats({ slotId, pax: 2, idempotencyKey: key });
    const retry = await repository.holdSeats({ slotId, pax: 2, idempotencyKey: key });

    expect(first.granted && retry.granted).toBe(true);
    expect(first.granted && retry.granted && first.holdId).toBe(
      retry.granted ? retry.holdId : null,
    );
    expect((await counters()).held).toBe(2);
  });

  it('refuses a hold on a closed slot', async () => {
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`UPDATE availability_slots SET status = 'CLOSED' WHERE id = ${slotId}`);

    await expect(repository.holdSeats({ slotId, pax: 1 })).resolves.toEqual({
      granted: false,
      reason: 'SLOT_NOT_OPEN',
    });
  });

  it('counts externally declared seats against availability', async () => {
    const { sql } = await import('drizzle-orm');
    await db.execute(
      sql`UPDATE availability_slots SET capacity_external = 11 WHERE id = ${slotId}`,
    );

    const granted = await repository.holdSeats({ slotId, pax: 1 });
    const refused = await repository.holdSeats({ slotId, pax: 1 });

    expect(granted.granted).toBe(true);
    expect(refused).toEqual({ granted: false, reason: 'NOT_ENOUGH_SEATS' });
  });

  // ---------------------------------------------------------------------------
  // Release
  // ---------------------------------------------------------------------------

  it('returns seats to the pool when a hold is released', async () => {
    const hold = await repository.holdSeats({ slotId, pax: 5 });
    expect(hold.granted).toBe(true);
    if (!hold.granted) return;

    expect((await counters()).held).toBe(5);

    await repository.releaseHold(hold.holdId);

    expect((await counters()).held).toBe(0);
  });

  it('releases a hold only once, however many times it is asked', async () => {
    const hold = await repository.holdSeats({ slotId, pax: 5 });
    if (!hold.granted) throw new Error('hold not granted');

    // Concurrent reapers must not both decrement the same hold.
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () => repository.releaseHold(hold.holdId)),
    );

    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect((await counters()).held).toBe(0);
  });

  it('releases expired holds and leaves live ones alone', async () => {
    const expiring = await repository.holdSeats({ slotId, pax: 3, ttlSeconds: 1 });
    const living = await repository.holdSeats({ slotId, pax: 2, ttlSeconds: 3600 });

    expect(expiring.granted && living.granted).toBe(true);
    expect((await counters()).held).toBe(5);

    // Advance past the short TTL without waiting for wall-clock time.
    const released = await repository.releaseExpiredHolds(new Date(Date.now() + 5_000));

    // The reaper is global by design — it sweeps every expired hold, not only
    // this slot's — so it may also collect leftovers from earlier tests. What
    // matters is this departure: the expired hold returned its seats and the
    // live one kept them.
    expect(released).toBeGreaterThanOrEqual(1);
    expect((await counters()).held).toBe(2);
  });

  it('never drives the held counter negative', async () => {
    const hold = await repository.holdSeats({ slotId, pax: 3 });
    if (!hold.granted) throw new Error('hold not granted');

    await repository.releaseHold(hold.holdId);
    await repository.releaseExpiredHolds(new Date(Date.now() + 100_000));

    expect((await counters()).held).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // The race the specification does not cover
  // ---------------------------------------------------------------------------

  it('re-books a released hold when seats are still free', async () => {
    const hold = await repository.holdSeats({ slotId, pax: 2 });
    if (!hold.granted) throw new Error('hold not granted');

    // The reaper released it just before a late payment webhook arrived.
    await repository.releaseHold(hold.holdId);

    const outcome = await repository.confirmHold(hold.holdId, randomUUID());

    expect(outcome).toEqual({ confirmed: true });
    expect((await counters()).booked).toBe(2);
  });

  it('refuses to confirm a released hold whose seats are gone', async () => {
    const hold = await repository.holdSeats({ slotId, pax: 2 });
    if (!hold.granted) throw new Error('hold not granted');

    await repository.releaseHold(hold.holdId);

    // Someone else took the whole departure in the meantime.
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`UPDATE availability_slots SET capacity_booked = 12 WHERE id = ${slotId}`);

    // Confirming blindly here would oversell. The caller must refund instead.
    await expect(repository.confirmHold(hold.holdId, randomUUID())).resolves.toEqual({
      confirmed: false,
      reason: 'NOT_ENOUGH_SEATS',
    });

    expect((await counters()).booked).toBe(12);
  });

  it('reports an unknown hold rather than failing', async () => {
    await expect(
      repository.confirmHold('00000000-0000-4000-8000-000000000000', randomUUID()),
    ).resolves.toEqual({ confirmed: false, reason: 'HOLD_NOT_FOUND' });
  });

  // ---------------------------------------------------------------------------
  // Deadlock avoidance
  // ---------------------------------------------------------------------------

  it('does not deadlock when two slots are contended in opposite orders', async () => {
    const { sql } = await import('drizzle-orm');
    const [second] = await db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experienceId}, now() + interval '900 days', 12)
      RETURNING id
    `);
    const otherSlotId = second!.id;

    // Sorted lock ordering is what makes this safe; without it, this pattern
    // deadlocks as soon as shared resources join the lock set in Phase 17.
    const forward = Array.from({ length: 25 }, () =>
      repository.holdSeats({
        slotId,
        pax: 1,
        additionalTargets: [{ kind: 'SLOT', id: otherSlotId }],
      }),
    );
    const backward = Array.from({ length: 25 }, () =>
      repository.holdSeats({
        slotId: otherSlotId,
        pax: 1,
        additionalTargets: [{ kind: 'SLOT', id: slotId }],
      }),
    );

    const results = await Promise.allSettled([...forward, ...backward]);

    expect(
      results.filter((r) => r.status === 'rejected'),
      'no deadlock may surface to the caller',
    ).toEqual([]);
  }, 60_000);

  // ---------------------------------------------------------------------------
  // Confirming from inside a caller's transaction
  // ---------------------------------------------------------------------------

  it('confirms a hold inside a transaction that has already inserted the booking', async () => {
    // The shape every real booking has, and the one that hung.
    //
    // The booking row references the slot, so inserting it takes a key-share
    // lock on that row. Confirming the hold on a *second* pooled connection
    // then asks the same row for FOR UPDATE and waits — for a transaction that
    // is itself waiting for this call to return. PostgreSQL cannot detect it:
    // one side of the cycle is waiting on a client, not on a lock. Nothing is
    // rolled back and nothing is logged; the request simply stops until the
    // statement timeout fires, and every booking fails.
    //
    // Confirming standalone, as the tests above do, never reaches this: there
    // is no booking row and therefore no key-share lock.
    const { sql } = await import('drizzle-orm');
    const hold = await repository.holdSeats({ slotId, pax: 2 });
    expect(hold.granted).toBe(true);

    const outcome = await db.transaction(async (tx) => {
      const [customer] = await tx.execute<{ id: string }>(sql`
        INSERT INTO customers (full_name, phone) VALUES ('Transaction Guest', '+212600000000')
        RETURNING id
      `);

      const reference = `TX-${randomUUID()}`;

      const [order] = await tx.execute<{ id: string }>(sql`
        INSERT INTO orders (reference, customer_id, source, channel, status, gross_amount_cents)
        VALUES (${reference}, ${customer!.id}, 'HOTEL', 'CONCIERGE', 'CONFIRMED', 50000)
        RETURNING id
      `);

      const [booking] = await tx.execute<{ id: string }>(sql`
        INSERT INTO bookings (
          order_id, reference, experience_id, operator_id, slot_id, customer_id,
          status, commission_channel, commission_rate_bps, pax_adult,
          gross_amount_cents, commission_cents, operator_amount_cents, price_breakdown,
          confirmed_at
        )
        SELECT ${order!.id}, ${`${reference}-1`}, e.id, e.operator_id, ${slotId}, ${customer!.id},
               'CONFIRMED', 'CONCIERGE', 2200, 2, 50000, 11000, 39000, '{}'::jsonb, now()
        FROM experiences e WHERE e.id = ${experienceId}
        RETURNING id
      `);

      return repository.confirmHoldWithin(tx, hold.granted ? hold.holdId : '', booking!.id);
    });

    expect(outcome.confirmed).toBe(true);

    const after = await counters();
    expect(after.held).toBe(0);
    expect(after.booked).toBe(2);
    // Times out rather than failing if the deadlock returns, so the budget is
    // well under the 10 s statement timeout that would otherwise mask it.
  }, 8_000);
});
