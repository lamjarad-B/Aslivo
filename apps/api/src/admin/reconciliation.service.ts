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

    const [sold] = await this.db.execute<{
      gross: string;
      commission: string;
      hotel: string;
      operator: string;
    }>(sql`
      SELECT
        coalesce(sum(gross_amount_cents), 0)::text     AS gross,
        coalesce(sum(commission_cents), 0)::text       AS commission,
        coalesce(sum(hotel_commission_cents), 0)::text AS hotel,
        coalesce(sum(operator_amount_cents), 0)::text  AS operator
      FROM bookings
      WHERE confirmed_at >= ${bounds} AND confirmed_at < ${nextBounds}
        -- A cancelled booking was reversed by its own ledger entries; counting
        -- it here would demand a sale the ledger no longer claims.
        --
        -- Listed one by one because booking_status has no plain 'CANCELLED'
        -- value: it records who cancelled, which the refund policy depends on.
        -- Comparing against 'CANCELLED' does not merely miss rows — it is not a
        -- member of the enum, so PostgreSQL rejects the whole statement and the
        -- day cannot be reconciled at all.
        AND status NOT IN (
          'CANCELLED_CUSTOMER', 'CANCELLED_OPERATOR',
          'CANCELLED_MINPAX', 'CANCELLED_TIMEOUT'
        )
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

    const [collected] = await this.db.execute<{
      online: string;
      cash: string;
      folio: string;
    }>(sql`
      SELECT
        coalesce(sum(o.gross_amount_cents)
          FILTER (WHERE o.payment_method IN ('CARD_INTL','CARD_MA','WALLET_MA')), 0)::text AS online,
        coalesce(sum(o.gross_amount_cents)
          FILTER (WHERE o.payment_method = 'CASH_ONSITE'), 0)::text                        AS cash,
        coalesce(sum(o.gross_amount_cents)
          FILTER (WHERE o.payment_method = 'HOTEL_FOLIO'), 0)::text                        AS folio
      FROM orders o
      WHERE o.confirmed_at >= ${bounds} AND o.confirmed_at < ${nextBounds}
        AND o.status <> 'CANCELLED'
    `);

    const totals: DayTotals = {
      bookingsGrossCents: Number(sold?.gross ?? 0),
      bookingsCommissionCents: Number(sold?.commission ?? 0),
      bookingsHotelCommissionCents: Number(sold?.hotel ?? 0),
      bookingsOperatorCents: Number(sold?.operator ?? 0),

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
