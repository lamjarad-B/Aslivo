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
  | { granted: false; reason: 'NOT_ENOUGH_SEATS' | 'SLOT_NOT_OPEN' };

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

export class AvailabilityRepository {
  constructor(private readonly db: Database) {}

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
    const targets: LockTarget[] = [
      { kind: 'SLOT', id: request.slotId },
      ...(request.additionalTargets ?? []),
    ];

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
      if (hold.released_at) {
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

  /** Releases one hold. Idempotent: a second call is a no-op. */
  async releaseHold(holdId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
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

      return true;
    });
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
