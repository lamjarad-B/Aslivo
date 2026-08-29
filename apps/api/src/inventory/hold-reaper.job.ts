import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AvailabilityRepository } from '@aslivo/database';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Releases seats held by abandoned checkouts, and closes the orders behind
 * them.
 *
 * Without it an abandoned checkout starves a departure permanently: the seats
 * are neither booked nor available, and the operator watches a full-looking
 * departure leave half empty.
 *
 * Runs on a short interval — a seat held by someone who closed their browser
 * should come back in under a minute, not at the end of the day.
 */
@Injectable()
export class HoldReaperJob {
  private readonly logger = new Logger(HoldReaperJob.name);
  private readonly repository: AvailabilityRepository;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    this.repository = new AvailabilityRepository(db);
  }

  /**
   * Idempotent and safe to run concurrently: each release is guarded inside its
   * own locked transaction, so two workers cannot both return the same seats.
   */
  async run(now: Date = new Date()): Promise<{ released: number; ordersClosed: number }> {
    const released = await this.repository.releaseExpiredHolds(now);
    const ordersClosed = await this.closeExpiredOrders();

    if (released > 0 || ordersClosed > 0) {
      this.logger.log({ released, ordersClosed }, 'Expired holds released');
    }

    return { released, ordersClosed };
  }

  /**
   * Closes the orders whose seats have gone.
   *
   * Releasing the seats is not enough on its own. An order left PENDING for
   * ever is one a traveller could still open a payment against — and the money
   * would be taken for seats that went back to the pool minutes earlier, with a
   * refund as the only remedy. It also sits in every pending-order figure the
   * platform reports about itself.
   *
   * Guarded on `status = 'PENDING'`, which is what distinguishes an abandoned
   * checkout from a confirmed one: confirming a hold also sets `released_at`,
   * so "no live holds" alone would sweep up every paid order in the system.
   */
  private async closeExpiredOrders(): Promise<number> {
    const closed = await this.db.execute<{ id: string }>(sql`
      WITH stale AS (
        SELECT o.id
        FROM orders o
        WHERE o.status = 'PENDING'
          AND NOT EXISTS (
            SELECT 1 FROM capacity_holds h
            WHERE h.order_id = o.id AND h.released_at IS NULL
          )
          -- Only orders that actually held something. An order created in the
          -- same second as this sweep has not linked its holds yet, and closing
          -- it would cancel a checkout that is still being written.
          AND EXISTS (SELECT 1 FROM capacity_holds h WHERE h.order_id = o.id)
        FOR UPDATE SKIP LOCKED
      ),
      lines AS (
        UPDATE bookings b
        SET status = 'CANCELLED_TIMEOUT', cancelled_at = now(), updated_at = now()
        FROM stale WHERE b.order_id = stale.id AND b.status = 'PENDING'
        RETURNING b.id
      ),
      -- Every transition, forever. A booking that changed state with no event
      -- behind it is a gap in the one record that answers "what happened to
      -- this booking" — and a sweep is exactly the actor nobody remembers.
      trail AS (
        INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, reason)
        SELECT lines.id, 'PENDING', 'CANCELLED_TIMEOUT', 'SYSTEM', 'checkout hold expired'
        FROM lines
        RETURNING id
      )
      UPDATE orders o
      SET status = 'CANCELLED', cancelled_at = now(), updated_at = now()
      FROM stale WHERE o.id = stale.id
      RETURNING o.id
    `);

    return closed.length;
  }
}
