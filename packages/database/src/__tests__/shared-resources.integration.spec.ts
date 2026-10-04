import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';
import { AvailabilityRepository } from '../repositories/availability.repository';

/**
 * Shared resources, across experiences.
 *
 * A guide or a minibus is consumed by a **departure**, not by a passenger, and
 * it is shared between the experiences that need it. An operator running a
 * desert tour and a city circuit with one minibus cannot sell both at nine in
 * the morning — and neither experience's own seat count says so.
 *
 * The design constraint from the plan is that this must not change the
 * concurrency path proven in Phase 6: resources join the existing sorted lock
 * set rather than introducing a second mechanism. The 200-request proof lives
 * in `seat-lock.integration.spec.ts` and must keep passing identically; what is
 * tested here is the behaviour that is genuinely new.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping shared resource tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('shared resources', () => {
  let db: Database;
  let close: () => Promise<void>;
  let repository: AvailabilityRepository;

  let operatorId: string;
  /** Two different experiences, both needing the same minibus. */
  let desertId: string;
  let cityId: string;
  let minibusId: string;

  beforeAll(async () => {
    const created = createDatabase({ url: url!, max: 20 });
    db = created.db;
    close = () => created.client.end();
    repository = new AvailabilityRepository(db);

    const suffix = Date.now().toString(36);

    const [operator] = await db.execute<{ id: string }>(sql`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', ${'Resource Operator ' + suffix}, 'Contact',
              ${'+2124' + suffix.slice(-8).padStart(8, '0')}, 'Merzouga', 'VERIFIED')
      RETURNING id
    `);
    operatorId = operator!.id;

    // Both last two hours, so two departures an hour apart genuinely overlap.
    const [desert] = await db.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${'desert-' + suffix}, 'Merzouga', 120, 1, 16)
      RETURNING id
    `);
    desertId = desert!.id;

    const [city] = await db.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${'city-' + suffix}, 'Merzouga', 120, 1, 16)
      RETURNING id
    `);
    cityId = city!.id;

    // One minibus, needed by both.
    const [minibus] = await db.execute<{ id: string }>(sql`
      INSERT INTO resources (operator_id, kind, name, capacity, seats)
      VALUES (${operatorId}, 'VEHICLE', ${'Minibus ' + suffix}, 1, 16)
      RETURNING id
    `);
    minibusId = minibus!.id;

    await db.execute(sql`
      INSERT INTO experience_resources (experience_id, resource_id, units)
      VALUES (${desertId}, ${minibusId}, 1), (${cityId}, ${minibusId}, 1)
    `);
  });

  afterAll(async () => {
    await close?.();
  });

  /**
   * A window per test, and the windows never meet.
   *
   * Every test in this file shares one minibus, which is the whole point — so
   * two tests whose windows overlap fight over it and the second fails for a
   * reason that has nothing to do with what it asserts. A random offset per
   * test made that happen occasionally, which is the worst kind of failure:
   * green when the file is run alone, red once in a while in a full run.
   *
   * Ten days apart, against departures lasting two hours, so no arithmetic
   * inside a test can reach the next one's window.
   */
  const RUN_EPOCH = Date.now() + 86_400_000;
  let testIndex = 0;
  let base: Date;

  beforeEach(() => {
    testIndex += 1;
    base = new Date(RUN_EPOCH + testIndex * 10 * 86_400_000);
  });

  async function slotFor(experienceId: string, startsAt: Date, capacity = 16): Promise<string> {
    const [slot] = await db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experienceId}, ${startsAt.toISOString()}, ${capacity})
      RETURNING id
    `);
    return slot!.id;
  }

  // ---------------------------------------------------------------------------

  it('commits the resource when the first booking is held', async () => {
    const slotId = await slotFor(desertId, base);

    const hold = await repository.holdSeats({ slotId, pax: 2 });
    expect(hold.granted).toBe(true);

    const rows = await db.execute<{ units: number }>(sql`
      SELECT units FROM resource_allocations
      WHERE resource_id = ${minibusId} AND slot_id = ${slotId}
    `);

    expect(rows).toHaveLength(1);
  });

  it('gives the resource back when the only hold on the departure is released', async () => {
    // An abandoned checkout used to keep the minibus for good: allocations were
    // only ever returned by a date change, so every overlapping departure of
    // every other experience stayed unbookable.
    const desertSlot = await slotFor(desertId, base);
    const citySlot = await slotFor(cityId, new Date(base.getTime() + 3_600_000));

    const first = await repository.holdSeats({ slotId: desertSlot, pax: 2 });
    expect(first.granted).toBe(true);
    if (!first.granted) return;

    expect(await repository.releaseHold(first.holdId)).toBe(true);

    const rows = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text FROM resource_allocations WHERE slot_id = ${desertSlot}
    `);
    expect(rows[0]?.count).toBe('0');

    const city = await repository.holdSeats({ slotId: citySlot, pax: 1 });
    expect(city.granted).toBe(true);
  });

  it('does not take a second minibus for a second passenger', async () => {
    // The resource is consumed per departure. Charging it per passenger would
    // make a two-person booking impossible on a one-vehicle operator.
    const slotId = await slotFor(desertId, base);

    await repository.holdSeats({ slotId, pax: 1 });
    const second = await repository.holdSeats({ slotId, pax: 3 });

    expect(second.granted).toBe(true);

    const rows = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text FROM resource_allocations
      WHERE resource_id = ${minibusId} AND slot_id = ${slotId}
    `);

    expect(rows[0]?.count).toBe('1');
  });

  it('refuses an overlapping departure of a different experience', async () => {
    // The point of the whole feature: booking the desert tour takes the minibus,
    // and the city circuit an hour later cannot have it. Neither experience's
    // own seat count expresses this.
    const desertSlot = await slotFor(desertId, base);
    const citySlot = await slotFor(cityId, new Date(base.getTime() + 3_600_000));

    const first = await repository.holdSeats({ slotId: desertSlot, pax: 1 });
    expect(first.granted).toBe(true);

    const second = await repository.holdSeats({ slotId: citySlot, pax: 1 });

    expect(second).toMatchObject({ granted: false, reason: 'RESOURCE_UNAVAILABLE' });
    expect(second.granted === false && second.resourceId).toBe(minibusId);
  });

  it('leaves no seats held when a resource refusal rolls the hold back', async () => {
    // A departure holding seats it cannot run is worse than one that refused
    // them: the traveller finds out at the meeting point.
    const desertSlot = await slotFor(desertId, base);
    const citySlot = await slotFor(cityId, new Date(base.getTime() + 3_600_000));

    await repository.holdSeats({ slotId: desertSlot, pax: 1 });
    await repository.holdSeats({ slotId: citySlot, pax: 4 });

    const rows = await db.execute<{ capacity_held: number }>(sql`
      SELECT capacity_held FROM availability_slots WHERE id = ${citySlot}
    `);

    expect(Number(rows[0]?.capacity_held)).toBe(0);
  });

  it('allows a departure that starts exactly when the other ends', async () => {
    // Half-open windows on both sides. Treating a back-to-back schedule as a
    // conflict would refuse the day every operator actually runs.
    const desertSlot = await slotFor(desertId, base);
    const citySlot = await slotFor(cityId, new Date(base.getTime() + 120 * 60_000));

    await repository.holdSeats({ slotId: desertSlot, pax: 1 });
    const second = await repository.holdSeats({ slotId: citySlot, pax: 1 });

    expect(second.granted).toBe(true);
  });

  it('grants up to capacity when several units exist', async () => {
    // Three interchangeable guides are one resource of capacity three, not
    // three resources — otherwise the operator must name a guide months ahead
    // and reshuffle everything when one is ill.
    const [guide] = await db.execute<{ id: string }>(sql`
      INSERT INTO resources (operator_id, kind, name, capacity)
      VALUES (${operatorId}, 'GUIDE', ${'Guides ' + Date.now()}, 3)
      RETURNING id
    `);

    const [experience] = await db.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${'guided-' + Date.now()}, 'Merzouga', 120, 1, 10)
      RETURNING id
    `);

    await db.execute(sql`
      INSERT INTO experience_resources (experience_id, resource_id, units)
      VALUES (${experience!.id}, ${guide!.id}, 1)
    `);

    const granted: boolean[] = [];
    for (let i = 0; i < 4; i += 1) {
      // Four overlapping departures, three guides.
      const slotId = await slotFor(experience!.id, new Date(base.getTime() + i * 60_000), 10);
      const hold = await repository.holdSeats({ slotId, pax: 1 });
      granted.push(hold.granted);
    }

    expect(granted).toEqual([true, true, true, false]);
  });

  it('never over-commits a resource under concurrency', async () => {
    // The reason resources join the sorted advisory lock set rather than being
    // checked separately: without the lock, twenty simultaneous requests all
    // read "nothing committed" and all insert.
    const slots = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        slotFor(cityId, new Date(base.getTime() + i * 60_000), 16),
      ),
    );

    const results = await Promise.allSettled(
      slots.map((slotId) => repository.holdSeats({ slotId, pax: 1 })),
    );

    expect(
      results.filter((r) => r.status === 'rejected'),
      'no error may surface to the caller',
    ).toEqual([]);

    const granted = results.filter(
      (r) => r.status === 'fulfilled' && r.value.granted === true,
    ).length;

    // One minibus, twenty overlapping departures: exactly one runs.
    expect(granted).toBe(1);

    // Scoped to the slots this test created, not to a time range: earlier tests
    // in this file allocate the same minibus, and a window-based count would
    // sweep them in and report an over-commit that never happened.
    const rows = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text FROM resource_allocations
      WHERE resource_id = ${minibusId}
        AND slot_id = ANY(${sql.param(slots)}::uuid[])
    `);

    expect(rows[0]?.count).toBe('1');
  }, 60_000);

  it('reports a conflict created outside the lock (EF-212)', async () => {
    // An operator reassigning a vehicle, or a slot moved by hand, can
    // over-commit a resource without any booking passing through the lock. They
    // have to be told, rather than discovering it at the meeting point.
    const [resource] = await db.execute<{ id: string }>(sql`
      INSERT INTO resources (operator_id, kind, name, capacity)
      VALUES (${operatorId}, 'VENUE', ${'Atelier ' + Date.now()}, 1)
      RETURNING id
    `);

    const first = await slotFor(desertId, base);
    const second = await slotFor(cityId, new Date(base.getTime() + 60_000));

    await db.execute(sql`
      INSERT INTO resource_allocations (resource_id, slot_id, units, starts_at, ends_at)
      VALUES (${resource!.id}, ${first}, 1, ${base.toISOString()}, ${new Date(base.getTime() + 7_200_000).toISOString()}),
             (${resource!.id}, ${second}, 1, ${new Date(base.getTime() + 60_000).toISOString()},
              ${new Date(base.getTime() + 7_260_000).toISOString()})
    `);

    const conflicts = await repository.resourceConflicts(operatorId);
    const found = conflicts.find((conflict) => conflict.resourceId === resource!.id);

    expect(found).toBeDefined();
    expect(found?.committed).toBe(2);
    expect(found?.capacity).toBe(1);
  });
});
