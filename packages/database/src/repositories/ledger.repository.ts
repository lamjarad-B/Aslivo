import { sql } from 'drizzle-orm';
import type { LedgerEntryDraft } from '@aslivo/domain';
import type { Database } from '../client';

/**
 * Writes to the financial ledger.
 *
 * The ledger is append-only and the application role physically cannot update
 * or delete it, so an entry written wrongly stays wrong forever. Everything
 * that could go wrong has to be prevented before the insert, not corrected
 * afterwards.
 */

export interface LedgerContext {
  orderId?: string;
  bookingId?: string;
  payoutId?: string;
  correlationId?: string;
}

export class LedgerRepository {
  constructor(private readonly db: Database) {}

  /**
   * Writes a set of entries atomically, maintaining each entity's balance.
   *
   * The balance row is locked `FOR UPDATE` before it is read. Without that,
   * two concurrent entries for the same operator both read the same prior
   * balance and both write the same `balance_after_cents` — a silent
   * corruption of an append-only ledger, which is unrepairable by definition.
   *
   * Locking per entity rather than globally keeps unrelated operators
   * concurrent: a busy Marrakech operator must not serialise payouts for
   * everyone else.
   */
  async append(entries: LedgerEntryDraft[], context: LedgerContext = {}): Promise<number> {
    if (entries.length === 0) return 0;

    return this.db.transaction(async (tx) => {
      // Deterministic order across entities, so two transactions touching the
      // same pair of entities can never lock them in opposite orders.
      const ordered = [...entries].sort((a, b) => {
        const left = `${a.entityType}:${a.entityId}`;
        const right = `${b.entityType}:${b.entityId}`;
        return left < right ? -1 : left > right ? 1 : 0;
      });

      for (const entry of ordered) {
        // Create the balance row if it does not exist, then lock it. The
        // insert is a no-op on conflict, so first-write races resolve safely.
        await tx.execute(sql`
          INSERT INTO entity_balances (entity_type, entity_id, balance_cents)
          VALUES (${entry.entityType}, ${entry.entityId}, 0)
          ON CONFLICT (entity_type, entity_id) DO NOTHING
        `);

        const locked = await tx.execute<{ balance_cents: string }>(sql`
          SELECT balance_cents FROM entity_balances
          WHERE entity_type = ${entry.entityType} AND entity_id = ${entry.entityId}
          FOR UPDATE
        `);

        const previous = BigInt(locked[0]?.balance_cents ?? '0');
        const delta =
          entry.direction === 'CREDIT' ? BigInt(entry.amountCents) : -BigInt(entry.amountCents);
        const balanceAfter = previous + delta;

        await tx.execute(sql`
          INSERT INTO ledger_entries (
            entity_type, entity_id, direction, type, amount_cents, balance_after_cents,
            order_id, booking_id, payout_id, description, correlation_id
          ) VALUES (
            ${entry.entityType}, ${entry.entityId}, ${entry.direction}, ${entry.type},
            ${entry.amountCents}, ${balanceAfter.toString()},
            ${context.orderId ?? null}, ${context.bookingId ?? null},
            ${context.payoutId ?? null}, ${entry.description}, ${context.correlationId ?? null}
          )
        `);

        await tx.execute(sql`
          UPDATE entity_balances
          SET balance_cents = ${balanceAfter.toString()}, updated_at = now()
          WHERE entity_type = ${entry.entityType} AND entity_id = ${entry.entityId}
        `);
      }

      return ordered.length;
    });
  }

  /** Current balance for an entity, in centimes. */
  async balanceOf(entityType: string, entityId: string): Promise<bigint> {
    const rows = await this.db.execute<{ balance_cents: string }>(sql`
      SELECT balance_cents FROM entity_balances
      WHERE entity_type = ${entityType} AND entity_id = ${entityId}
    `);

    return BigInt(rows[0]?.balance_cents ?? '0');
  }

  /**
   * Recomputes an entity's balance from its entries.
   *
   * Used by daily reconciliation. If this disagrees with `entity_balances`,
   * something wrote outside the guarded path and the discrepancy must be
   * investigated — not silently corrected.
   */
  async recomputeBalance(entityType: string, entityId: string): Promise<bigint> {
    const rows = await this.db.execute<{ total: string | null }>(sql`
      SELECT COALESCE(SUM(
        CASE WHEN direction = 'CREDIT' THEN amount_cents ELSE -amount_cents END
      ), 0)::text AS total
      FROM ledger_entries
      WHERE entity_type = ${entityType} AND entity_id = ${entityId}
    `);

    return BigInt(rows[0]?.total ?? '0');
  }
}
