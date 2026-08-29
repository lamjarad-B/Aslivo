import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { TransactionScope } from '@aslivo/database';
import {
  evaluateCashCollection,
  summariseCashSweep,
  type CashCollectionState,
  type CashOutcome,
  type CashSweepSummary,
} from '@aslivo/domain';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Automated reconciliation of cash taken on site (EF-211b).
 *
 * Cash is the Moroccan norm and the settlement route where money can quietly go
 * missing: the operator physically holds it, and the only thing making them owe
 * the commission is a `CASH_OFFSET` entry written when the booking was
 * confirmed — which is to say, before anyone knew whether the departure ran.
 *
 * `cash_collections` had existed since Phase 2 with nothing writing to it. This
 * fills it, and then reconciles it nightly against two facts established
 * elsewhere: the scan at the meeting point, and the ledger. The value is not
 * the reconciling — it is that the collections which agree are settled without
 * anyone looking, so the queue a person opens contains only the ones that do
 * not.
 */
@Injectable()
export class CashReconciliationJob {
  private readonly logger = new Logger(CashReconciliationJob.name);

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /**
   * Declares the cash a confirmed booking is expected to produce.
   *
   * Written in the caller's transaction, beside the confirmation. `ON CONFLICT
   * DO NOTHING` on the per-booking unique index makes a redelivered webhook
   * harmless — providers redeliver by design, and declaring the same cash twice
   * would double what the sweep expects to find.
   */
  async declareWithin(
    tx: TransactionScope,
    input: {
      bookingId: string;
      bookingReference: string;
      collectedByType: 'OPERATOR' | 'HOTEL';
      collectedById: string;
      amountCents: number;
    },
  ): Promise<void> {
    if (input.amountCents <= 0) return;

    await tx.execute(sql`
      INSERT INTO cash_collections (booking_id, booking_reference, collected_by_type,
                                    collected_by_id, amount_cents, status)
      VALUES (${input.bookingId}, ${input.bookingReference},
              ${input.collectedByType}::collected_by_type, ${input.collectedById},
              ${input.amountCents}, 'DECLARED')
      ON CONFLICT (booking_id) DO NOTHING
    `);
  }

  /**
   * The nightly sweep.
   *
   * Reads only outstanding collections — reconciled ones accumulate for the
   * life of the platform and are never looked at again, which is why the index
   * behind this is partial.
   */
  async run(now: Date = new Date()): Promise<CashSweepSummary> {
    const rows = await this.db.execute<{
      id: string;
      booking_reference: string;
      declared_cents: number;
      collected_by: 'OPERATOR' | 'HOTEL';
      offset_cents: string;
      booking_status: CashCollectionState['bookingStatus'];
      executed_at: string | null;
      departs_at: string;
    }>(sql`
      SELECT
        c.id,
        coalesce(c.booking_reference, b.reference) AS booking_reference,
        c.amount_cents AS declared_cents,
        c.collected_by_type::text AS collected_by,
        b.status::text  AS booking_status,
        b.executed_at,
        s.starts_at AS departs_at,
        -- What the ledger says the operator was debited for holding this cash.
        -- Zero means nothing does, which is the case that costs real money.
        coalesce((
          SELECT sum(l.amount_cents) FROM ledger_entries l
          WHERE l.booking_id = c.booking_id
            AND l.type = 'CASH_OFFSET' AND l.direction = 'DEBIT'
        ), 0)::text AS offset_cents
      FROM cash_collections c
      JOIN bookings b ON b.id = c.booking_id
      JOIN availability_slots s ON s.id = b.slot_id
      WHERE c.status = 'DECLARED'
      ORDER BY c.declared_at
      LIMIT 1000
    `);

    const outcomes: CashOutcome[] = [];

    for (const row of rows) {
      const outcome = evaluateCashCollection(
        {
          bookingReference: row.booking_reference,
          declaredCents: Number(row.declared_cents),
          collectedBy: row.collected_by,
          offsetCents: Number(row.offset_cents),
          bookingStatus: row.booking_status,
          // Raw `execute` returns timestamps as strings; the domain compares
          // Date objects, and a string silently compares as NaN.
          executedAt: row.executed_at ? new Date(row.executed_at) : null,
          departsAt: new Date(row.departs_at),
        },
        now,
      );

      outcomes.push(outcome);

      if (outcome.settled) {
        await this.db.execute(sql`
          UPDATE cash_collections
          SET status = 'RECONCILED', reconciled_at = ${now.toISOString()}::timestamptz,
              discrepancy_reason = NULL, updated_at = now()
          WHERE id = ${row.id} AND status = 'DECLARED'
        `);
        continue;
      }

      // Left DECLARED: the departure has not run yet, or the guide has not
      // reached signal. Marking it disputed here would fill the queue with
      // bookings that settle themselves tomorrow, and a queue of false alarms
      // is one nobody reads.
      if (outcome.reason === 'PENDING') continue;

      await this.db.execute(sql`
        UPDATE cash_collections
        SET status = 'DISPUTED', discrepancy_reason = ${outcome.detail}, updated_at = now()
        WHERE id = ${row.id} AND status = 'DECLARED'
      `);

      // Error rather than warn: every one of these is money the platform is
      // owed and nobody has claimed, and each needs a different phone call.
      this.logger.error(
        { collectionId: row.id, reason: outcome.reason, detail: outcome.detail },
        'Cash collection could not be reconciled',
      );
    }

    const summary = summariseCashSweep(outcomes);

    this.logger.log(summary, 'Cash reconciliation sweep complete');

    return summary;
  }
}
