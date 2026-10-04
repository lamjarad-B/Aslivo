import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';
import { AvailabilityRepository } from '../repositories/availability.repository';

/**
 * The multi-experience cart (EF-169).
 *
 * A cart is all-or-nothing. Holding two of three lines and telling the
 * traveller to retry the third is worse than refusing: they have paid for
 * nothing, two operators have seats blocked for a booking that will not happen,
 * and somebody now has to unpick it.
 *
 * The lock set is the union of every line's slot, sorted once — which is what
 * the ordering from Phase 6 was designed for. Two carts sharing two departures
 * in opposite order is precisely the deadlock a per-line loop walks into, so
 * that is the case tested here.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping cart tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('multi-experience cart', () => {
  let db: Database;
  let close: () => Promise<void>;
  let repository: AvailabilityRepository;

  /** Two operators, so a cart genuinely spans more than one. */
  let experienceA: string;
  let experienceB: string;

  const EPOCH = Date.now() + 200 * 86_400_000;
  let slotIndex = 0;

  beforeAll(async () => {
    const created = createDatabase({ url: url!, max: 12 });
    db = created.db;
    close = () => created.client.end();
    repository = new AvailabilityRepository(db);

    const suffix = Date.now().toString(36);

    const make = async (label: string, tail: string): Promise<string> => {
      const [operator] = await db.execute<{ id: string }>(sql`
        INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
        VALUES (gen_random_uuid()::text || '@test.invalid', ${`Cart ${label} ${suffix}`}, 'Contact',
                ${`+2122${tail}${suffix.slice(-6).padStart(6, '0')}`}, 'Tanger', 'VERIFIED')
        RETURNING id
      `);

      const [experience] = await db.execute<{ id: string }>(sql`
        INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
        VALUES (${operator!.id}, ${`cart-${label}-${suffix}`}, 'Tanger', 120, 1, 20)
        RETURNING id
      `);

      return experience!.id;
    };

    experienceA = await make('a', '11');
    experienceB = await make('b', '22');
  });

  afterAll(async () => {
    await close?.();
  });

  /** Departures ten days apart, so resource windows never meet. */
  async function slot(experienceId: string, capacity: number): Promise<string> {
    slotIndex += 1;
    const startsAt = new Date(EPOCH + slotIndex * 10 * 86_400_000);

    const [row] = await db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experienceId}, ${startsAt.toISOString()}, ${capacity})
      RETURNING id
    `);
    return row!.id;
  }

  async function held(slotId: string): Promise<number> {
    const rows = await db.execute<{ capacity_held: number }>(sql`
      SELECT capacity_held FROM availability_slots WHERE id = ${slotId}
    `);
    return Number(rows[0]?.capacity_held ?? -1);
  }

  // ---------------------------------------------------------------------------

  it('holds every line of a cart across two operators', async () => {
    const first = await slot(experienceA, 10);
    const second = await slot(experienceB, 10);

    const outcome = await repository.holdCart({
      lines: [
        { slotId: first, pax: 2 },
        { slotId: second, pax: 3 },
      ],
    });

    expect(outcome.granted).toBe(true);
    expect(await held(first)).toBe(2);
    expect(await held(second)).toBe(3);
  });

  it('holds nothing when one line cannot be satisfied', async () => {
    // The whole point. Two lines held and one refused leaves the traveller
    // with a booking they did not want and two operators with blocked seats.
    const ok = await slot(experienceA, 10);
    const full = await slot(experienceB, 1);

    const outcome = await repository.holdCart({
      lines: [
        { slotId: ok, pax: 2 },
        { slotId: full, pax: 5 },
      ],
    });

    expect(outcome).toMatchObject({ granted: false, reason: 'NOT_ENOUGH_SEATS', slotId: full });
    // Rolled back with the transaction, including the line that succeeded.
    expect(await held(ok)).toBe(0);
  });

  it('holds nothing when a later line is closed', async () => {
    const ok = await slot(experienceA, 10);
    const closed = await slot(experienceB, 10);

    await db.execute(sql`UPDATE availability_slots SET status = 'CLOSED' WHERE id = ${closed}`);

    const outcome = await repository.holdCart({
      lines: [
        { slotId: ok, pax: 1 },
        { slotId: closed, pax: 1 },
      ],
    });

    expect(outcome).toMatchObject({ granted: false, reason: 'SLOT_NOT_OPEN' });
    expect(await held(ok)).toBe(0);
  });

  it('refuses an empty cart rather than succeeding at nothing', async () => {
    expect(await repository.holdCart({ lines: [] })).toEqual({
      granted: false,
      reason: 'EMPTY_CART',
    });
  });

  it('reuses its own holds when a checkout is retried', async () => {
    // A retry must not consume a second set of seats. Keyed per line, derived
    // from the cart's key, because the unique constraint is per hold.
    const first = await slot(experienceA, 10);
    const second = await slot(experienceB, 10);
    const key = randomUUID();

    const one = await repository.holdCart({
      lines: [
        { slotId: first, pax: 2 },
        { slotId: second, pax: 2 },
      ],
      idempotencyKey: key,
    });

    const two = await repository.holdCart({
      lines: [
        { slotId: first, pax: 2 },
        { slotId: second, pax: 2 },
      ],
      idempotencyKey: key,
    });

    expect(one.granted && two.granted).toBe(true);
    expect(one.granted && two.granted && two.holds.map((h) => h.holdId).sort()).toEqual(
      one.granted ? one.holds.map((h) => h.holdId).sort() : [],
    );
    // Two seats, not four.
    expect(await held(first)).toBe(2);
  });

  it('does not deadlock when two carts share departures in opposite order', async () => {
    // The case a per-line loop walks into: one cart locks A then wants B while
    // the other holds B and wants A. The sorted union makes it impossible.
    const a = await slot(experienceA, 20);
    const b = await slot(experienceB, 20);

    const forward = Array.from({ length: 10 }, () =>
      repository.holdCart({
        lines: [
          { slotId: a, pax: 1 },
          { slotId: b, pax: 1 },
        ],
      }),
    );
    const backward = Array.from({ length: 10 }, () =>
      repository.holdCart({
        lines: [
          { slotId: b, pax: 1 },
          { slotId: a, pax: 1 },
        ],
      }),
    );

    const results = await Promise.allSettled([...forward, ...backward]);

    expect(
      results.filter((r) => r.status === 'rejected'),
      'no deadlock may surface to the caller',
    ).toEqual([]);

    // Twenty carts, one seat each on two twenty-seat departures.
    expect(await held(a)).toBe(20);
    expect(await held(b)).toBe(20);
  }, 60_000);

  it('never oversells a departure two carts are competing for', async () => {
    const scarce = await slot(experienceA, 5);
    const roomy = await slot(experienceB, 50);

    const attempts = Array.from({ length: 20 }, () =>
      repository.holdCart({
        lines: [
          { slotId: scarce, pax: 1 },
          { slotId: roomy, pax: 1 },
        ],
      }),
    );

    const results = await Promise.allSettled(attempts);
    const granted = results.filter((r) => r.status === 'fulfilled' && r.value.granted).length;

    expect(granted).toBe(5);
    expect(await held(scarce)).toBe(5);
    // And the roomy departure holds exactly as many as succeeded — a refused
    // cart must not leave a seat behind on the line that did fit.
    expect(await held(roomy)).toBe(5);
  }, 60_000);
});
