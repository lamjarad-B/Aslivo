import { sql } from 'drizzle-orm';
import type { Database } from '../client';

/**
 * The seat lock — the single most important piece of code in the platform.
 *
 * Overselling is the gravest fault an activity platform can commit: a customer
 * who arrives at a full departure never returns, leaves a destructive review,
 * and the operator loses trust in the platform. Operator trust is the asset.
 *
 * Every concurrency-critical path lives here rather than being spread across
 * services, so the surface that has to be right is small, auditable, and
 * testable on its own.
 */

export type LockTargetKind = 'SLOT' | 'RESOURCE';

export interface LockTarget {
  kind: LockTargetKind;
  id: string;
}

export interface HoldRequest {
  slotId: string;
  pax: number;
  /** Set while a cart is being assembled, before any booking row exists. */
  orderId?: string;
  /** Makes a retried checkout reuse its hold instead of taking a second seat. */
  idempotencyKey?: string;
  ttlSeconds?: number;
  /** Shared resources join the same lock set from Phase 17. */
  additionalTargets?: LockTarget[];
}

export type HoldOutcome =
  | { granted: true; holdId: string; expiresAt: Date }
  | {
      granted: false;
      reason: 'NOT_ENOUGH_SEATS' | 'SLOT_NOT_OPEN' | 'RESOURCE_UNAVAILABLE';
      /** Which resource ran out, so the refusal can name it. */
      resourceId?: string;
    };

/** A resource this departure needs, and how many units of it. */
export interface RequiredResource {
  resourceId: string;
  units: number;
  capacity: number;
}

export type ConfirmOutcome =
  | { confirmed: true }
  | { confirmed: false; reason: 'HOLD_NOT_FOUND' | 'HOLD_EXPIRED' | 'NOT_ENOUGH_SEATS' };

/** Fifteen minutes: long enough to complete a payment, short enough not to starve a departure. */
export const DEFAULT_HOLD_TTL_SECONDS = 15 * 60;

/**
 * A transaction the caller already owns.
 *
 * Drizzle types a transaction differently from the database handle, so a method
 * that must work inside either takes this. It exists for a specific failure:
 * confirming a hold from inside a caller's transaction, on a *second* pooled
 * connection, deadlocks against the caller. Inserting the booking takes a
 * `FOR KEY SHARE` lock on the slot row it references, the second connection
 * then asks that row for `FOR UPDATE`, and the two wait on each other. The
 * database cannot see the cycle — one side is waiting on a client that is
 * itself waiting — so nothing is detected and nothing is rolled back. It simply
 * hangs until the statement timeout fires.
 */
export type TransactionScope = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Refuses a cart from inside its transaction.
 *
 * Thrown rather than returned, because a Drizzle transaction callback that
 * *returns* commits. A refusal expressed as a return value would leave the
 * lines already held in the loop committed — the traveller charged for
 * nothing, two operators holding seats for a booking that will never happen,
 * and the all-or-nothing property that is the whole point of a cart quietly
 * not holding.
 */
class CartRefused extends Error {
  constructor(
    readonly reason: 'NOT_ENOUGH_SEATS' | 'SLOT_NOT_OPEN' | 'RESOURCE_UNAVAILABLE',
    readonly slotId: string,
  ) {
    super();
    this.name = 'CartRefused';
  }
}

/** Refuses a single hold or a move for want of a shared resource. Thrown for the same reason. */
class ResourceRefused extends Error {
  constructor(readonly resourceId: string) {
    super();
    this.name = 'ResourceRefused';
  }
}

/**
 * Booking states that still occupy a departure.
 *
 * Everything else — the four cancellations and a refund — has given its seat
 * back, so it no longer needs the vehicle or the guide either. `PENDING` is
 * left out on purpose: an unpaid booking occupies the departure only through
 * its live hold, which is checked separately, and once that hold is gone the
 * booking is an abandoned checkout waiting for the reaper.
 */
const LIVE_BOOKING_STATUSES = sql`('CONFIRMED', 'EXECUTED', 'NO_SHOW')`;

export class AvailabilityRepository {
  constructor(private readonly db: Database) {}

  /**
   * Gives a departure's shared resources back once nobody is left on it.
   *
   * A resource is committed by the first hold on a departure and was, until
   * this existed, only ever returned by a date change. An abandoned checkout or
   * a cancellation therefore left the minibus allocated to an empty departure
   * for good, refusing every other departure that overlapped it. Called inside
   * the transaction that released the last seat, so the check and the delete
   * see the same state.
   */
  async releaseIdleAllocationsWithin(tx: TransactionScope, slotId: string): Promise<number> {
    const released = await tx.execute<{ id: string }>(sql`
      DELETE FROM resource_allocations
      WHERE slot_id = ${slotId}
        AND NOT EXISTS (
          SELECT 1 FROM bookings b
          WHERE b.slot_id = ${slotId} AND b.status IN ${LIVE_BOOKING_STATUSES}
        )
        AND NOT EXISTS (
          SELECT 1 FROM capacity_holds h
          WHERE h.slot_id = ${slotId} AND h.released_at IS NULL
        )
      RETURNING id
    `);

    return released.length;
  }

  /**
   * Takes advisory locks on every target, in a globally consistent order.
   *
   * Ordering is by hashed key, not by primary key or by argument order. In
   * Phase 17 a booking will need a slot *and* one or more shared resources, and
   * two concurrent bookings on different experiences could acquire the same
   * resources in opposite orders — a deadlock. Sorting the keys makes that
   * impossible for any target set, so the concurrency path proven here does not
   * change when resources arrive.
   *
   * `pg_advisory_xact_lock` releases automatically at commit or rollback, so
   * there is no path that leaks a lock.
   */
  private async acquireLocks(tx: TransactionScope, targets: LockTarget[]): Promise<void> {
    const keys = targets
      .map((target) => `${target.kind}:${target.id}`)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    for (const key of keys) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(('x' || substr(md5(${key}), 1, 16))::bit(64)::bigint)`,
      );
    }
  }

  /**
   * Reserves seats for the duration of checkout.
   *
   * The row is locked FOR UPDATE and availability recomputed inside the
   * transaction. Reading availability first and updating afterwards is the
   * classic overselling bug: two requests both read "2 seats left" and both
   * take two.
   */
  async holdSeats(request: HoldRequest): Promise<HoldOutcome> {
    const ttl = request.ttlSeconds ?? DEFAULT_HOLD_TTL_SECONDS;

    // Resolved *before* the transaction opens, and therefore before any lock is
    // taken. The lock order has to be decided from the complete target set:
    // discovering a resource halfway through and locking it then would mean two
    // transactions could take the same two locks in opposite orders, which is
    // the deadlock the sorted ordering exists to make impossible.
    const required = await this.requiredResources(request.slotId);

    const targets: LockTarget[] = [
      { kind: 'SLOT', id: request.slotId },
      ...required.map((resource) => ({ kind: 'RESOURCE' as const, id: resource.resourceId })),
      ...(request.additionalTargets ?? []),
    ];

    try {
      return await this.holdSeatsLocked(request, targets, required, ttl);
    } catch (error) {
      // The transaction has already rolled back, resources included.
      if (error instanceof ResourceRefused) {
        return { granted: false, reason: 'RESOURCE_UNAVAILABLE', resourceId: error.resourceId };
      }
      throw error;
    }
  }

  private async holdSeatsLocked(
    request: HoldRequest,
    targets: LockTarget[],
    required: RequiredResource[],
    ttl: number,
  ): Promise<HoldOutcome> {
    return this.db.transaction(async (tx) => {
      await this.acquireLocks(tx, targets);

      // A retry of the same request must not consume a second seat.
      if (request.idempotencyKey) {
        const existing = await tx.execute<{ id: string; expires_at: Date }>(sql`
          SELECT id, expires_at FROM capacity_holds
          WHERE idempotency_key = ${request.idempotencyKey} AND released_at IS NULL
          LIMIT 1
        `);

        const row = existing[0];
        if (row) {
          return { granted: true, holdId: row.id, expiresAt: new Date(row.expires_at) };
        }
      }

      const locked = await tx.execute<{
        capacity_total: number;
        capacity_held: number;
        capacity_booked: number;
        capacity_external: number;
        status: string;
      }>(sql`
        SELECT capacity_total, capacity_held, capacity_booked, capacity_external, status
        FROM availability_slots
        WHERE id = ${request.slotId}
        FOR UPDATE
      `);

      const slot = locked[0];
      if (!slot) return { granted: false, reason: 'SLOT_NOT_OPEN' };
      if (slot.status !== 'OPEN') return { granted: false, reason: 'SLOT_NOT_OPEN' };

      const available =
        Number(slot.capacity_total) -
        Number(slot.capacity_held) -
        Number(slot.capacity_booked) -
        Number(slot.capacity_external);

      if (available < request.pax) {
        return { granted: false, reason: 'NOT_ENOUGH_SEATS' };
      }

      // The resource is committed by the *first* booking on this departure and
      // costs nothing thereafter: one minibus carries the whole group, and a
      // second passenger does not need a second minibus. So this only bites
      // when the departure has no allocation yet.
      for (const resource of required) {
        const claimed = await this.claimResource(tx, resource, request.slotId);

        if (!claimed) {
          // Thrown, never returned: a returned value commits, and the
          // resources claimed earlier in this loop would stay allocated to a
          // departure that took no seat — the vehicle blocked for nobody.
          throw new ResourceRefused(resource.resourceId);
        }
      }

      await tx.execute(sql`
        UPDATE availability_slots
        SET capacity_held = capacity_held + ${request.pax}, updated_at = now()
        WHERE id = ${request.slotId}
      `);

      const inserted = await tx.execute<{ id: string; expires_at: Date }>(sql`
        INSERT INTO capacity_holds (slot_id, order_id, pax, idempotency_key, expires_at)
        VALUES (${request.slotId}, ${request.orderId ?? null}, ${request.pax},
                ${request.idempotencyKey ?? null},
                now() + ${sql.raw(`interval '${ttl} seconds'`)})
        RETURNING id, expires_at
      `);

      const hold = inserted[0]!;
      return { granted: true, holdId: hold.id, expiresAt: new Date(hold.expires_at) };
    });
  }

  /**
   * Holds seats on several departures at once, or on none of them (EF-169).
   *
   * A cart is all-or-nothing. Holding two of three lines and telling the
   * traveller to try the third again is worse than refusing outright: they have
   * paid for nothing, two operators have seats blocked for a booking that will
   * not happen, and the person now has to unpick it.
   *
   * The lock set is the union of every line's slot and every resource any of
   * them needs, sorted once. That is what the sorted advisory ordering was
   * designed for in Phase 6 — two carts sharing two operators in opposite order
   * is precisely the deadlock a per-line loop walks into. The seat lock proven
   * there is unchanged; a cart is simply a larger target set.
   */
  async holdCart(request: {
    lines: { slotId: string; pax: number }[];
    orderId?: string;
    idempotencyKey?: string;
    ttlSeconds?: number;
  }): Promise<
    | { granted: true; holds: { slotId: string; holdId: string }[]; expiresAt: Date }
    | {
        granted: false;
        reason: 'NOT_ENOUGH_SEATS' | 'SLOT_NOT_OPEN' | 'RESOURCE_UNAVAILABLE' | 'EMPTY_CART';
        slotId?: string;
      }
  > {
    if (request.lines.length === 0) return { granted: false, reason: 'EMPTY_CART' };

    const ttl = request.ttlSeconds ?? DEFAULT_HOLD_TTL_SECONDS;

    // Resolved before the transaction, for every line, so the complete target
    // set is known before the first lock is taken.
    const required = new Map<string, RequiredResource[]>();
    for (const line of request.lines) {
      required.set(line.slotId, await this.requiredResources(line.slotId));
    }

    const targets: LockTarget[] = [
      ...request.lines.map((line) => ({ kind: 'SLOT' as const, id: line.slotId })),
      ...[...required.values()]
        .flat()
        .map((resource) => ({ kind: 'RESOURCE' as const, id: resource.resourceId })),
    ];

    try {
      return await this.db.transaction(async (tx) => {
        await this.acquireLocks(tx, targets);

        // A retried checkout must reuse its holds rather than take a second set.
        //
        // One key per line, derived from the cart's key and the departure, because
        // `idempotency_key` is unique per hold — the cart is the unit of intent,
        // but the row is the unit of the constraint. Derived rather than random so
        // a retry computes exactly the same keys and finds its own holds.
        const lineKeys = request.idempotencyKey
          ? request.lines.map((line) => `${request.idempotencyKey}:${line.slotId}`)
          : null;

        // Keyed by departure, because a retry can find *some* of its holds
        // rather than all of them: a release that failed after a write error
        // leaves one line held and the others returned, and a hold that timed
        // out before the reaper collected it is not a hold at all.
        //
        // Answering "granted" on a partial set was the bug worth naming here —
        // the cart came back with fewer holds than lines, so the departures
        // with no hold were sold with nothing reserved against them, and the
        // caller then looked up a hold id that was not in the map.
        const heldAlready = new Map<string, { id: string; expiresAt: Date }>();

        if (lineKeys) {
          const existing = await tx.execute<{ id: string; slot_id: string; expires_at: Date }>(sql`
          SELECT id, slot_id, expires_at FROM capacity_holds
          WHERE idempotency_key = ANY(${sql.param(lineKeys)}::text[])
            AND released_at IS NULL AND expires_at > now()
        `);

          for (const row of existing) {
            heldAlready.set(row.slot_id, { id: row.id, expiresAt: new Date(row.expires_at) });
          }

          // Every line accounted for: this is the retry the key exists for, and
          // it gets back exactly the seats the first attempt took.
          if (heldAlready.size === request.lines.length) {
            return {
              granted: true as const,
              holds: request.lines.map((line) => ({
                slotId: line.slotId,
                holdId: heldAlready.get(line.slotId)!.id,
              })),
              expiresAt: heldAlready.get(request.lines[0]!.slotId)!.expiresAt,
            };
          }
        }

        const holds: { slotId: string; holdId: string }[] = [];
        let expiresAt: Date | null = null;

        for (const [index, line] of request.lines.entries()) {
          // Already held by an earlier attempt under this same key. Its seats
          // are counted in `capacity_held` and its row carries the idempotency
          // key, so taking it again would both double-count the seats and
          // collide with the unique index on that key.
          const already = heldAlready.get(line.slotId);
          if (already) {
            holds.push({ slotId: line.slotId, holdId: already.id });
            expiresAt ??= already.expiresAt;
            continue;
          }

          const locked = await tx.execute<{
            capacity_total: number;
            capacity_held: number;
            capacity_booked: number;
            capacity_external: number;
            status: string;
          }>(sql`
          SELECT capacity_total, capacity_held, capacity_booked, capacity_external, status
          FROM availability_slots WHERE id = ${line.slotId} FOR UPDATE
        `);

          const slot = locked[0];
          // Thrown, never returned: a returned value commits, and the lines
          // already held in this loop would stay held.
          if (!slot || slot.status !== 'OPEN') throw new CartRefused('SLOT_NOT_OPEN', line.slotId);

          const available =
            Number(slot.capacity_total) -
            Number(slot.capacity_held) -
            Number(slot.capacity_booked) -
            Number(slot.capacity_external);

          if (available < line.pax) throw new CartRefused('NOT_ENOUGH_SEATS', line.slotId);

          for (const resource of required.get(line.slotId) ?? []) {
            if (!(await this.claimResource(tx, resource, line.slotId))) {
              throw new CartRefused('RESOURCE_UNAVAILABLE', line.slotId);
            }
          }

          await tx.execute(sql`
          UPDATE availability_slots
          SET capacity_held = capacity_held + ${line.pax}, updated_at = now()
          WHERE id = ${line.slotId}
        `);

          const inserted = await tx.execute<{ id: string; expires_at: Date }>(sql`
          INSERT INTO capacity_holds (slot_id, order_id, pax, idempotency_key, expires_at)
          VALUES (${line.slotId}, ${request.orderId ?? null}, ${line.pax},
                  ${lineKeys?.[index] ?? null},
                  now() + ${sql.raw(`interval '${ttl} seconds'`)})
          RETURNING id, expires_at
        `);

          const hold = inserted[0]!;
          holds.push({ slotId: line.slotId, holdId: hold.id });
          expiresAt ??= new Date(hold.expires_at);
        }

        return { granted: true as const, holds, expiresAt: expiresAt! };
      });
    } catch (error) {
      // The transaction has already rolled back by the time this runs, so every
      // line is released — including the ones that succeeded before the refusal.
      if (error instanceof CartRefused) {
        return { granted: false as const, reason: error.reason, slotId: error.slotId };
      }

      throw error;
    }
  }

  /**
   * The resources a departure needs, with their capacity.
   *
   * Read outside the transaction on purpose — see `holdSeats`. An experience
   * that needs nothing returns an empty array, and every path below then costs
   * nothing, which is what keeps the Phase 6 proof unchanged for the experiences
   * that have no shared resources.
   */
  private async requiredResources(slotId: string): Promise<RequiredResource[]> {
    const rows = await this.db.execute<{
      resource_id: string;
      units: number;
      capacity: number;
    }>(sql`
      SELECT er.resource_id, er.units, r.capacity
      FROM availability_slots s
      JOIN experience_resources er ON er.experience_id = s.experience_id
      JOIN resources r ON r.id = er.resource_id AND r.active
      WHERE s.id = ${slotId}
    `);

    return rows.map((row) => ({
      resourceId: row.resource_id,
      units: Number(row.units),
      capacity: Number(row.capacity),
    }));
  }

  /**
   * Commits one resource to a departure, if the overlapping window allows it.
   *
   * Called with the resource's advisory lock already held, so the sum below
   * cannot move underneath the insert. Capacity above one is why this is a
   * read-then-write under a lock rather than an `EXCLUDE` constraint: exclusion
   * can forbid any overlap, but it cannot express "at most three at once".
   */
  private async claimResource(
    tx: TransactionScope,
    resource: RequiredResource,
    slotId: string,
  ): Promise<boolean> {
    const existing = await tx.execute<{ id: string }>(sql`
      SELECT id FROM resource_allocations
      WHERE resource_id = ${resource.resourceId} AND slot_id = ${slotId}
    `);

    // Already committed by an earlier booking on this departure. The resource
    // is consumed per departure, not per passenger.
    if (existing[0]) return true;

    // One statement: derive the window, sum what overlaps it, and insert only
    // if there is room. Reading the window into TypeScript and binding it back
    // would round-trip two timestamps through the driver for no benefit, and
    // the check and the insert are already serialised by the advisory lock.
    const inserted = await tx.execute<{ id: string }>(sql`
      WITH win AS (
        SELECT s.starts_at,
               s.starts_at + make_interval(mins => e.duration_minutes) AS ends_at
        FROM availability_slots s
        JOIN experiences e ON e.id = s.experience_id
        WHERE s.id = ${slotId}
      ),
      committed AS (
        SELECT coalesce(max(used),0) AS units FROM (
          SELECT t.instant,sum(a.units) AS used FROM win
          CROSS JOIN LATERAL (
            SELECT win.starts_at AS instant UNION SELECT starts_at FROM resource_allocations
            WHERE resource_id=${resource.resourceId} AND starts_at>=win.starts_at AND starts_at<win.ends_at
          ) t JOIN resource_allocations a ON a.resource_id=${resource.resourceId}
             AND a.starts_at<=t.instant AND a.ends_at>t.instant GROUP BY t.instant
        ) peaks
      )
      INSERT INTO resource_allocations (resource_id, slot_id, units, starts_at, ends_at)
      SELECT ${resource.resourceId}, ${slotId}, ${resource.units}, win.starts_at, win.ends_at
      FROM win, committed
      WHERE committed.units + ${resource.units} <= ${resource.capacity}
      RETURNING id
    `);

    // No row means either the slot vanished or the resource is fully committed.
    // Both are a refusal, and neither should grant it.
    return inserted.length > 0;
  }

  /**
   * Departures that cannot all run, because they need more of a resource than
   * exists at the same moment (EF-212).
   *
   * Reports rather than prevents. An operator who blocks a slot externally, or
   * reassigns a vehicle, can create a conflict without any booking passing
   * through the lock above — and they need to be told, not silently refused
   * later at the meeting point.
   */
  async resourceConflicts(operatorId: string): Promise<
    {
      resourceId: string;
      resourceName: string;
      capacity: number;
      committed: number;
      startsAt: Date;
      endsAt: Date;
      slotIds: string[];
    }[]
  > {
    const rows = await this.db.execute<{
      resource_id: string;
      resource_name: string;
      capacity: number;
      committed: string;
      starts_at: Date;
      ends_at: Date;
      slot_ids: string[];
    }>(sql`
      SELECT a.resource_id,
             r.name                              AS resource_name,
             r.capacity                          AS capacity,
             sum(o.units)::text                  AS committed,
             a.starts_at                         AS starts_at,
             min(o.ends_at)                     AS ends_at,
             array_agg(o.slot_id)                AS slot_ids
      FROM resource_allocations a
      JOIN resources r ON r.id = a.resource_id
      -- Every allocation of the same resource that overlaps this one, itself
      -- included: the question is what is committed *during* this window.
      JOIN resource_allocations o
        ON o.resource_id = a.resource_id
       AND o.starts_at<=a.starts_at AND o.ends_at>a.starts_at
      WHERE r.operator_id = ${operatorId}
      GROUP BY a.id, a.resource_id, r.name, r.capacity, a.starts_at, a.ends_at
      HAVING sum(o.units) > r.capacity
      ORDER BY a.starts_at
    `);

    return rows.map((row) => ({
      resourceId: row.resource_id,
      resourceName: row.resource_name,
      capacity: Number(row.capacity),
      committed: Number(row.committed),
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      slotIds: row.slot_ids,
    }));
  }

  /**
   * Converts a hold into a confirmed booking, in a transaction of its own.
   *
   * Only for a caller that has none. A caller that has just inserted the
   * booking **must** use `confirmHoldWithin` and pass its own transaction: the
   * booking row references the slot, which holds a key-share lock on it, and
   * this method's `FOR UPDATE` on a second connection would wait for a
   * transaction that is itself waiting for this call to return.
   */
  async confirmHold(holdId: string, bookingId: string): Promise<ConfirmOutcome> {
    return this.db.transaction((tx) => this.confirmHoldWithin(tx, holdId, bookingId));
  }

  /**
   * Converts a hold into a confirmed booking, inside the caller's transaction.
   *
   * Availability is **revalidated** here, and that is not redundant. The reaper
   * can release an expired hold moments before a late payment webhook arrives;
   * confirming blindly at that point would oversell the departure. When the
   * seat is genuinely gone the caller must refund rather than confirm — the
   * specification does not cover this race, and it is a real one.
   *
   * Sharing the caller's transaction is also what makes the booking and its
   * seat atomic: a booking that committed while the seat did not is a departure
   * with a passenger nobody counted.
   */
  async confirmHoldWithin(
    tx: TransactionScope,
    holdId: string,
    bookingId: string,
  ): Promise<ConfirmOutcome> {
    {
      const found = await tx.execute<{
        slot_id: string;
        pax: number;
        expires_at: Date;
        released_at: Date | null;
      }>(sql`
        SELECT slot_id, pax, expires_at, released_at FROM capacity_holds WHERE id = ${holdId}
      `);

      const hold = found[0];
      if (!hold) return { confirmed: false, reason: 'HOLD_NOT_FOUND' };

      await this.acquireLocks(tx, [{ kind: 'SLOT', id: hold.slot_id }]);

      // Released by the reaper: the seat went back to the pool and may be gone.
      const [fresh] = await tx.execute<{ released_at: string | null; booking_id: string | null }>(
        sql`SELECT released_at,booking_id FROM capacity_holds WHERE id=${holdId} FOR UPDATE`,
      );
      if (!fresh || (fresh.booking_id && fresh.booking_id !== bookingId))
        return { confirmed: false, reason: 'HOLD_NOT_FOUND' };
      if (fresh.booking_id === bookingId) return { confirmed: true };
      const [open] = await tx.execute(
        sql`SELECT id FROM availability_slots WHERE id=${hold.slot_id} AND status='OPEN' FOR UPDATE`,
      );
      if (!open) return { confirmed: false, reason: 'NOT_ENOUGH_SEATS' };
      if (fresh.released_at) {
        const locked = await tx.execute<{
          capacity_total: number;
          capacity_held: number;
          capacity_booked: number;
          capacity_external: number;
        }>(sql`
          SELECT capacity_total, capacity_held, capacity_booked, capacity_external
          FROM availability_slots WHERE id = ${hold.slot_id} FOR UPDATE
        `);

        const slot = locked[0]!;
        const available =
          Number(slot.capacity_total) -
          Number(slot.capacity_held) -
          Number(slot.capacity_booked) -
          Number(slot.capacity_external);

        if (available < Number(hold.pax)) {
          return { confirmed: false, reason: 'NOT_ENOUGH_SEATS' };
        }

        // Still room: take the seat directly as booked.
        await tx.execute(sql`
          UPDATE availability_slots
          SET capacity_booked = capacity_booked + ${hold.pax}, updated_at = now()
          WHERE id = ${hold.slot_id}
        `);
        await tx.execute(sql`
          UPDATE capacity_holds SET booking_id = ${bookingId}, released_at = now()
          WHERE id = ${holdId}
        `);

        return { confirmed: true };
      }

      await tx.execute(sql`
        SELECT 1 FROM availability_slots WHERE id = ${hold.slot_id} FOR UPDATE
      `);

      // Held seats become booked seats: the total taken does not change, so no
      // capacity check is needed on this path.
      await tx.execute(sql`
        UPDATE availability_slots
        SET capacity_held = capacity_held - ${hold.pax},
            capacity_booked = capacity_booked + ${hold.pax},
            updated_at = now()
        WHERE id = ${hold.slot_id}
      `);

      await tx.execute(sql`
        UPDATE capacity_holds SET booking_id = ${bookingId}, released_at = now()
        WHERE id = ${holdId}
      `);

      return { confirmed: true };
    }
  }

  /**
   * Moves a confirmed booking to another departure (EF-167).
   *
   * The new seat is taken **before** the old one is released, and both happen
   * in one transaction. The other order is the obvious one and it is wrong: a
   * traveller who releases their Wednesday seat and then finds Thursday full
   * has lost both, and the seat they gave up may already be gone.
   *
   * Both slots are locked together, in the sorted order the whole codebase
   * uses, so two travellers swapping in opposite directions cannot deadlock —
   * which is exactly the case a naive implementation hits first.
   */
  async moveBooking(request: {
    bookingId: string;
    fromSlotId: string;
    toSlotId: string;
    pax: number;
    onMove?: (tx: TransactionScope) => Promise<void>;
    expectedMoves?: number;
  }): Promise<{ moved: true } | { moved: false; reason: 'NOT_ENOUGH_SEATS' | 'SLOT_NOT_OPEN' }> {
    // Resolved before the transaction, like `holdSeats`: the lock order has to
    // be known from the complete target set before the first lock is taken.
    const required = await this.requiredResources(request.toSlotId);

    const targets: LockTarget[] = [
      { kind: 'SLOT', id: request.fromSlotId },
      { kind: 'SLOT', id: request.toSlotId },
      ...required.map((resource) => ({ kind: 'RESOURCE' as const, id: resource.resourceId })),
    ];

    try {
      return await this.moveBookingLocked(request, targets, required);
    } catch (error) {
      if (error instanceof ResourceRefused) {
        return { moved: false as const, reason: 'NOT_ENOUGH_SEATS' as const };
      }
      throw error;
    }
  }

  private async moveBookingLocked(
    request: {
      bookingId: string;
      fromSlotId: string;
      toSlotId: string;
      pax: number;
      onMove?: (tx: TransactionScope) => Promise<void>;
      expectedMoves?: number;
    },
    targets: LockTarget[],
    required: RequiredResource[],
  ): Promise<{ moved: true } | { moved: false; reason: 'NOT_ENOUGH_SEATS' | 'SLOT_NOT_OPEN' }> {
    return this.db.transaction(async (tx) => {
      const [booking] = await tx.execute<{
        slot_id: string;
        status: string;
        moves_used: number;
        reserved: number;
      }>(
        sql`SELECT slot_id,status,moves_used,coalesce((price_breakdown->>'reservedSeats')::int,(SELECT max(pax) FROM capacity_holds WHERE booking_id=bookings.id),pax_adult+pax_child) AS reserved FROM bookings WHERE id=${request.bookingId} FOR UPDATE`,
      );
      if (
        !booking ||
        booking.status !== 'CONFIRMED' ||
        booking.slot_id !== request.fromSlotId ||
        request.fromSlotId === request.toSlotId ||
        (request.expectedMoves !== undefined && booking.moves_used !== request.expectedMoves)
      )
        return { moved: false, reason: 'SLOT_NOT_OPEN' } as const;
      await this.acquireLocks(tx, targets);
      const locked = await tx.execute<{
        capacity_total: number;
        capacity_held: number;
        capacity_booked: number;
        capacity_external: number;
        status: string;
      }>(sql`
        SELECT capacity_total, capacity_held, capacity_booked, capacity_external, status
        FROM availability_slots WHERE id = ${request.toSlotId} FOR UPDATE
      `);

      const target = locked[0];
      if (!target || target.status !== 'OPEN') {
        return { moved: false as const, reason: 'SLOT_NOT_OPEN' as const };
      }

      const available =
        Number(target.capacity_total) -
        Number(target.capacity_held) -
        Number(target.capacity_booked) -
        Number(target.capacity_external);

      if (available < request.pax) {
        return { moved: false as const, reason: 'NOT_ENOUGH_SEATS' as const };
      }

      for (const resource of required) {
        const claimed = await this.claimResource(tx, resource, request.toSlotId);

        // Rolls the whole move back: the traveller keeps the departure they
        // had, which is the only safe failure here. Thrown, because a return
        // would commit the resources already claimed on the target.
        if (!claimed) throw new ResourceRefused(resource.resourceId);
      }

      await tx.execute(sql`
        UPDATE availability_slots
        SET capacity_booked = capacity_booked + ${request.pax}, updated_at = now()
        WHERE id = ${request.toSlotId}
      `);

      // Only now. The old seat is given back once the new one is certain.
      await tx.execute(sql`
        UPDATE availability_slots
        SET capacity_booked = greatest(capacity_booked - ${booking.reserved}, 0), updated_at = now()
        WHERE id = ${request.fromSlotId}
      `);

      await tx.execute(sql`
        UPDATE bookings
        SET slot_id = ${request.toSlotId},
            moves_used = moves_used + 1,
            last_moved_at = now(),
            updated_at = now()
        WHERE id = ${request.bookingId}
      `);

      // The departure the traveller left may now be empty, and an allocation
      // held for nobody blocks a resource that could run something else.
      await request.onMove?.(tx);
      await this.releaseIdleAllocationsWithin(tx, request.fromSlotId);

      return { moved: true as const };
    });
  }

  /** Releases one hold. Idempotent: a second call is a no-op. */
  async releaseHold(holdId: string): Promise<boolean> {
    return this.db.transaction((tx) => this.releaseHoldWithin(tx, holdId));
  }
  async releaseHoldWithin(tx: TransactionScope, holdId: string): Promise<boolean> {
    const found = await tx.execute<{ slot_id: string; pax: number }>(sql`
        SELECT slot_id, pax FROM capacity_holds
        WHERE id = ${holdId} AND released_at IS NULL
      `);

    const hold = found[0];
    if (!hold) return false;

    await this.acquireLocks(tx, [{ kind: 'SLOT', id: hold.slot_id }]);

    // The guard is inside the locked transaction, so two concurrent reapers
    // cannot both decrement for the same hold.
    const released = await tx.execute<{ id: string }>(sql`
        UPDATE capacity_holds SET released_at = now()
        WHERE id = ${holdId} AND released_at IS NULL
        RETURNING id
      `);

    if (released.length === 0) return false;

    await tx.execute(sql`
        UPDATE availability_slots
        SET capacity_held = GREATEST(0, capacity_held - ${hold.pax}), updated_at = now()
        WHERE id = ${hold.slot_id}
      `);

    // The last hold on an otherwise empty departure was the only thing
    // keeping its vehicle and guide committed.
    await this.releaseIdleAllocationsWithin(tx, hold.slot_id);

    return true;
  }

  /**
   * Releases every expired hold. Run on a short interval by the worker.
   *
   * Without it, an abandoned checkout starves a departure for good: the seats
   * are neither booked nor available.
   */
  async releaseExpiredHolds(now: Date = new Date()): Promise<number> {
    // The timestamp is cast explicitly: the driver would otherwise bind a JS
    // Date as an untyped parameter and PostgreSQL cannot infer the comparison.
    const expired = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM capacity_holds
      WHERE released_at IS NULL AND expires_at <= ${now.toISOString()}::timestamptz
      LIMIT 500
    `);

    let released = 0;
    for (const row of expired) {
      if (await this.releaseHold(row.id)) released += 1;
    }

    return released;
  }

  /** Current seat availability. Reads outside a transaction; advisory only. */
  async seatsAvailable(slotId: string): Promise<number> {
    const rows = await this.db.execute<{ available: number }>(sql`
      SELECT capacity_total - capacity_held - capacity_booked - capacity_external AS available
      FROM availability_slots WHERE id = ${slotId}
    `);

    return rows[0] ? Number(rows[0].available) : 0;
  }
}
