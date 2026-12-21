import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { reconcileDay, type DayTotals, type ReconciliationResult } from '@aslivo/domain';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Reconciles one day.
 *
 * Acceptance criterion 9 requires a typical day to reconcile to zero
 * discrepancy automatically. The ledger is append-only, so an error written
 * today cannot be corrected tomorrow — only offset by a further entry someone
 * must first notice is needed. This is what makes anyone notice.
 *
 * The three views are read with three separate queries on purpose. Assembling
 * them in one join would make them share a WHERE clause, and a bug in that
 * clause would move all three totals together — reconciling perfectly while
 * being wrong. Independence is the entire value of the check.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** `day` is a calendar date in Africa/Casablanca, e.g. `2026-08-28`. */
  async reconcile(day: string): Promise<ReconciliationResult & { day: string; totals: DayTotals }> {
    const bounds = sql`
      ${day}::date::timestamp AT TIME ZONE 'Africa/Casablanca'
    `;
    const nextBounds = sql`
      (${day}::date + 1)::timestamp AT TIME ZONE 'Africa/Casablanca'
    `;

    // Keyed on `confirmed_at` alone, with no status filter, and that is the
    // correction Phase 9 forced.
    //
    // Excluding cancelled bookings looks obviously right and is wrong: a
    // booking that was confirmed *did* write its SALE entry, and the ledger is
    // append-only, so the entry stays. Dropping the booking while its entry
    // stands leaves the day short by exactly the amount that was recorded
    // correctly — the least explicable kind of failure this check can produce.
    // A cancellation is a separate movement and belongs to the day it happens
    // on, where its own refund entries account for it.
    //
    // It never showed before because nothing could cancel a traveller's booking
    // on the day it was made. The funnel can.
    const [sold] = await this.db.execute<{
      gross: string;
      commission: string;
      hotel: string;
      operator: string;
      discount: string;
    }>(sql`
      SELECT
        coalesce(sum(gross_amount_cents), 0)::text     AS gross,
        coalesce(sum(commission_cents), 0)::text       AS commission,
        coalesce(sum(hotel_commission_cents), 0)::text AS hotel,
        coalesce(sum(operator_amount_cents), 0)::text  AS operator,
        coalesce(sum(coalesce((price_breakdown ->> 'discountCents')::int, 0)), 0)::text
                                                       AS discount
      FROM bookings
      WHERE confirmed_at >= ${bounds} AND confirmed_at < ${nextBounds}
    `);

    // One side of each double entry, never both.
    //
    // A commission writes two rows of the same amount — the operator is debited
    // and the platform credited — so a sum filtered on the type alone returns
    // twice the commission and the day can never balance. Each figure below
    // therefore names the entity and direction it is counting: the side that
    // receives.
    const [ledger] = await this.db.execute<{
      sale: string;
      commission: string;
      rebate: string;
      refund: string;
      cash_offset: string;
    }>(sql`
      SELECT
        coalesce(sum(amount_cents) FILTER (
          WHERE type = 'SALE' AND entity_type = 'OPERATOR' AND direction = 'CREDIT'), 0)::text
                                                                                   AS sale,
        coalesce(sum(amount_cents) FILTER (
          WHERE type = 'COMMISSION' AND entity_type = 'PLATFORM' AND direction = 'CREDIT'), 0)::text
                                                                                   AS commission,
        coalesce(sum(amount_cents) FILTER (
          WHERE type = 'REBATE' AND entity_type = 'HOTEL' AND direction = 'CREDIT'), 0)::text
                                                                                   AS rebate,
        -- The customer's side of a refund: what actually left, debited from the
        -- operator. The commission returned alongside is a separate movement.
        coalesce(sum(amount_cents) FILTER (
          WHERE type = 'REFUND' AND entity_type = 'OPERATOR' AND direction = 'DEBIT'), 0)::text
                                                                                   AS refund,
        coalesce(sum(amount_cents) FILTER (
          WHERE type = 'CASH_OFFSET' AND entity_type = 'OPERATOR' AND direction = 'DEBIT'), 0)::text
                                                                                   AS cash_offset
      FROM ledger_entries
      WHERE created_at >= ${bounds} AND created_at < ${nextBounds}
    `);

    // Measured over the **bookings**, not the orders, and over exactly the
    // population above.
    //
    // Summing `orders.gross_amount_cents` was right only while every order had
    // one line. A partially cancelled cart still carries its full order gross,
    // so it over-reported what came in by the cancelled line — and the day
    // failed to balance for a cart that behaved perfectly. Taking the amount
    // from each booking and the route from its order keeps both sides of the
    // comparison measuring the same thing, which is the only reason the
    // comparison means anything.
    const [collected] = await this.db.execute<{
      online: string;
      cash: string;
      folio: string;
      refunds: string;
      expected: string;
    }>(sql`SELECT
      (SELECT coalesce(sum(amount_cents),0) FROM payments WHERE captured_at>=${bounds} AND captured_at<${nextBounds})+
      (SELECT coalesce(sum(b.gross_amount_cents),0) FROM bookings b JOIN orders o ON o.id=b.order_id WHERE o.channel='CONCIERGE' AND o.payment_method IN ('CARD_MA','CARD_INTL','WALLET_MA') AND b.confirmed_at>=${bounds} AND b.confirmed_at<${nextBounds}) AS online,
      (SELECT coalesce(sum(amount_cents),0) FROM cash_collections WHERE collected_by_type='OPERATOR' AND declared_at>=${bounds} AND declared_at<${nextBounds}) cash,
      (SELECT coalesce(sum(amount_cents),0) FROM cash_collections WHERE collected_by_type='HOTEL' AND declared_at>=${bounds} AND declared_at<${nextBounds}) folio,
      -- Refunds decided that day, and how much of them has gone out since,
      -- whenever it did. Comparing what was decided today with what went out
      -- today flagged both days for a refund paid the next morning; this way
      -- only a refund still owed shows, and it stops showing once paid.
      (SELECT coalesce(sum(amount_cents),0) FROM manual_refunds WHERE completed_at IS NOT NULL AND created_at>=${bounds} AND created_at<${nextBounds})+
(SELECT coalesce(sum(amount_cents),0) FROM refunds WHERE executed_at IS NOT NULL AND created_at>=${bounds} AND created_at<${nextBounds}) refunds,
      (SELECT coalesce(sum(amount_cents),0) FROM manual_refunds WHERE created_at>=${bounds} AND created_at<${nextBounds})+
(SELECT coalesce(sum(amount_cents),0) FROM refunds WHERE created_at>=${bounds} AND created_at<${nextBounds}) expected`);

    const totals: DayTotals = {
      scheduledRefundCents: Number(collected?.expected ?? 0),
      executedRefundCents: Number(collected?.refunds ?? 0),
      bookingsGrossCents: Number(sold?.gross ?? 0),
      bookingsCommissionCents: Number(sold?.commission ?? 0),
      bookingsHotelCommissionCents: Number(sold?.hotel ?? 0),
      bookingsOperatorCents: Number(sold?.operator ?? 0),
      bookingsDiscountCents: Number(sold?.discount ?? 0),

      ledgerSaleCents: Number(ledger?.sale ?? 0),
      ledgerCommissionCents: Number(ledger?.commission ?? 0),
      ledgerRebateCents: Number(ledger?.rebate ?? 0),
      ledgerRefundCents: Number(ledger?.refund ?? 0),
      ledgerCashOffsetCents: Number(ledger?.cash_offset ?? 0),

      collectedOnlineCents: Number(collected?.online ?? 0),
      collectedCashCents: Number(collected?.cash ?? 0),
      collectedFolioCents: Number(collected?.folio ?? 0),
    };

    const result = reconcileDay(totals);

    if (!result.balanced) {
      // Logged at error level deliberately: an unbalanced day on an append-only
      // ledger is a defect that gets harder to trace the longer it sits.
      this.logger.error(
        { day, discrepancies: result.discrepancies },
        'Daily reconciliation did not balance',
      );
    }

    return { day, totals, ...result };
  }
}
