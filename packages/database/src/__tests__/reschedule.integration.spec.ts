import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';
import { AvailabilityRepository } from '../repositories/availability.repository';

/**
 * Moving a booking between departures (EF-167).
 *
 * The invariant: a traveller never ends up with no seat. The new one is taken
 * before the old one is released, and both happen in a single transaction — the
 * other order is the obvious one and it is wrong, because someone who gives up
 * Wednesday and then finds Thursday full has lost both.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping reschedule tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('rescheduling', () => {
  let db: Database;
  let close: () => Promise<void>;
  let repository: AvailabilityRepository;

  let experienceId: string;
  let operatorId: string;
  let customerId: string;
  let orderId: string;

  const EPOCH = Date.now() + 90 * 86_400_000;
  let slotIndex = 0;

  beforeAll(async () => {
    const created = createDatabase({ url: url!, max: 10 });
    db = created.db;
    close = () => created.client.end();
    repository = new AvailabilityRepository(db);

    const suffix = Date.now().toString(36);

    const [operator] = await db.execute<{ id: string }>(sql`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', ${'Move Operator ' + suffix}, 'Contact',
              ${'+2123' + suffix.slice(-8).padStart(8, '0')}, 'Chefchaouen', 'VERIFIED')
      RETURNING id
    `);
    operatorId = operator!.id;

    const [experience] = await db.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${'move-' + suffix}, 'Chefchaouen', 120, 1, 12)
      RETURNING id
    `);
    experienceId = experience!.id;

    const [customer] = await db.execute<{ id: string }>(sql`
      INSERT INTO customers (full_name, phone) VALUES ('Voyageur', '+212600000000')
      RETURNING id
    `);
    customerId = customer!.id;

    const [order] = await db.execute<{ id: string }>(sql`
      INSERT INTO orders (reference, customer_id, source, channel, status, gross_amount_cents)
      VALUES (${'MOV-' + suffix}, ${customerId}, 'HOTEL', 'CONCIERGE', 'CONFIRMED', 50000)
      RETURNING id
    `);
    orderId = order!.id;
  });

  afterAll(async () => {
    await close?.();
  });

  /** Departures ten days apart, so no two ever share a resource window. */
  async function slot(capacity: number): Promise<string> {
    slotIndex += 1;
    const startsAt = new Date(EPOCH + slotIndex * 10 * 86_400_000);

    const [row] = await db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experienceId}, ${startsAt.toISOString()}, ${capacity})
      RETURNING id
    `);
    return row!.id;
  }

  async function booking(slotId: string, pax: number): Promise<string> {
    const reference = `MOV-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

    const [row] = await db.execute<{ id: string }>(sql`
      INSERT INTO bookings (
        order_id, reference, experience_id, operator_id, slot_id, customer_id, status,
        commission_channel, commission_rate_bps, pax_adult, gross_amount_cents,
        commission_cents, operator_amount_cents, price_breakdown, confirmed_at
      )
      VALUES (${orderId}, ${reference}, ${experienceId}, ${operatorId}, ${slotId},
              ${customerId}, 'CONFIRMED', 'CONCIERGE', 2200, ${pax}, 50000,
              11000, 39000, '{}'::jsonb, now())
      RETURNING id
    `);

    await db.execute(sql`
      UPDATE availability_slots SET capacity_booked = capacity_booked + ${pax}
      WHERE id = ${slotId}
    `);

    return row!.id;
  }

  async function seatsOf(slotId: string): Promise<number> {
    const rows = await db.execute<{ capacity_booked: number }>(sql`
      SELECT capacity_booked FROM availability_slots WHERE id = ${slotId}
    `);
    return Number(rows[0]?.capacity_booked ?? -1);
  }

  // ---------------------------------------------------------------------------

  it('moves the seat from one departure to the other', async () => {
    const from = await slot(12);
    const to = await slot(12);
    const bookingId = await booking(from, 2);

    const outcome = await repository.moveBooking({
      bookingId,
      fromSlotId: from,
      toSlotId: to,
      pax: 2,
    });

    expect(outcome).toEqual({ moved: true });
    expect(await seatsOf(from)).toBe(0);
    expect(await seatsOf(to)).toBe(2);
  });

  it('moves a booking only once when two targets race', async () => {
    const source = await slot(8),
      a = await slot(8),
      b = await slot(8);
    const id = await booking(source, 2);
    await booking(source, 1);
    const results = await Promise.all(
      [a, b].map((toSlotId) =>
        repository.moveBooking({ bookingId: id, fromSlotId: source, toSlotId, pax: 2 }),
      ),
    );
    expect(results.filter((result) => result.moved)).toHaveLength(1);
    expect(await seatsOf(source)).toBe(1);
    expect((await seatsOf(a)) + (await seatsOf(b))).toBe(2);
  });
  it('records the move against the booking', async () => {
    // The limit is "once", counted rather than inferred: deriving it from the
    // event history would make it depend on which events happened to be written.
    const from = await slot(12);
    const to = await slot(12);
    const bookingId = await booking(from, 1);

    await repository.moveBooking({ bookingId, fromSlotId: from, toSlotId: to, pax: 1 });

    const rows = await db.execute<{ moves_used: number; slot_id: string }>(sql`
      SELECT moves_used, slot_id FROM bookings WHERE id = ${bookingId}
    `);

    expect(Number(rows[0]?.moves_used)).toBe(1);
    expect(rows[0]?.slot_id).toBe(to);
  });

  it('keeps the original seat when the target is full', async () => {
    // The whole point. A traveller who releases Wednesday and then finds
    // Thursday full has lost both, and the seat they gave up may be gone.
    const from = await slot(12);
    const to = await slot(2);
    const bookingId = await booking(from, 3);
    // Fill the target.
    await booking(to, 2);

    const outcome = await repository.moveBooking({
      bookingId,
      fromSlotId: from,
      toSlotId: to,
      pax: 3,
    });

    expect(outcome).toEqual({ moved: false, reason: 'NOT_ENOUGH_SEATS' });
    expect(await seatsOf(from)).toBe(3);
    expect(await seatsOf(to)).toBe(2);
  });

  it('refuses a departure that is not open', async () => {
    const from = await slot(12);
    const to = await slot(12);
    const bookingId = await booking(from, 1);

    await db.execute(sql`UPDATE availability_slots SET status = 'CLOSED' WHERE id = ${to}`);

    const outcome = await repository.moveBooking({
      bookingId,
      fromSlotId: from,
      toSlotId: to,
      pax: 1,
    });

    expect(outcome).toEqual({ moved: false, reason: 'SLOT_NOT_OPEN' });
    expect(await seatsOf(from)).toBe(1);
  });

  it('never loses a seat when two bookings swap departures', async () => {
    // The case a naive implementation deadlocks on: two moves in opposite
    // directions, each locking one slot then wanting the other. The sorted
    // lock order makes it impossible.
    const a = await slot(12);
    const b = await slot(12);
    const first = await booking(a, 1);
    const second = await booking(b, 1);

    const results = await Promise.allSettled([
      repository.moveBooking({ bookingId: first, fromSlotId: a, toSlotId: b, pax: 1 }),
      repository.moveBooking({ bookingId: second, fromSlotId: b, toSlotId: a, pax: 1 }),
    ]);

    expect(
      results.filter((r) => r.status === 'rejected'),
      'no deadlock may surface to the caller',
    ).toEqual([]);

    // One seat each way: the totals are unchanged whichever order they ran in.
    expect((await seatsOf(a)) + (await seatsOf(b))).toBe(2);
  }, 30_000);

  it('frees a resource left behind on an emptied departure', async () => {
    // An allocation held for nobody blocks a vehicle that could run something
    // else — and nothing else would ever release it.
    const [vehicle] = await db.execute<{ id: string }>(sql`
      INSERT INTO resources (operator_id, kind, name, capacity)
      VALUES (${operatorId}, 'VEHICLE', ${'Van ' + Date.now()}, 1)
      RETURNING id
    `);

    await db.execute(sql`
      INSERT INTO experience_resources (experience_id, resource_id, units)
      VALUES (${experienceId}, ${vehicle!.id}, 1)
      ON CONFLICT DO NOTHING
    `);

    const from = await slot(12);
    const to = await slot(12);

    const hold = await repository.holdSeats({ slotId: from, pax: 1 });
    if (!hold.granted) throw new Error('hold refused');

    const bookingId = await booking(from, 1);

    // Confirmed the way payment confirms it, which closes the hold. Left open,
    // the hold reads as a checkout still in progress on this departure — and
    // that traveller still needs the van, so it rightly stays allocated.
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE availability_slots SET capacity_booked = capacity_booked - 1 WHERE id = ${from}
      `);
      const outcome = await repository.confirmHoldWithin(tx, hold.holdId, bookingId);
      expect(outcome.confirmed).toBe(true);
    });

    await repository.moveBooking({ bookingId, fromSlotId: from, toSlotId: to, pax: 1 });

    const left = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text FROM resource_allocations WHERE slot_id = ${from}
    `);

    expect(left[0]?.count).toBe('0');
  });
});
