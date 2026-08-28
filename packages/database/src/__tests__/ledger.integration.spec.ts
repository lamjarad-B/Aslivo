import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { entriesForSale, entriesForRefund } from '@aslivo/domain';
import { createDatabase, type Database } from '../client';
import { LedgerRepository } from '../repositories/ledger.repository';

/**
 * The financial ledger, against a real PostgreSQL.
 *
 * The ledger is append-only and the application cannot correct it, so an entry
 * written wrongly is wrong forever. The concurrency behaviour asserted here is
 * the reason `entity_balances` exists at all.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping ledger tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('ledger', () => {
  let db: Database;
  let close: () => Promise<void>;
  let ledger: LedgerRepository;

  beforeAll(() => {
    const created = createDatabase({ url: url!, max: 25 });
    db = created.db;
    close = () => created.client.end();
    ledger = new LedgerRepository(db);
  });

  afterAll(async () => {
    await close?.();
  });

  it('records a sale and leaves the operator their agreed amount', async () => {
    const operatorId = randomUUID();
    const platformId = randomUUID();

    await ledger.append(
      entriesForSale({
        operatorId,
        platformId,
        grossAmountCents: 62_000,
        commissionCents: 12_400,
        hotelRebateCents: 0,
        discountCents: 0,
        paidInCash: false,
      }),
    );

    expect(await ledger.balanceOf('OPERATOR', operatorId)).toBe(49_600n);
    expect(await ledger.balanceOf('PLATFORM', platformId)).toBe(12_400n);
  });

  /**
   * The defect this table exists to prevent.
   *
   * Without a lock, concurrent entries for the same operator all read the same
   * prior balance and write the same `balance_after_cents`. The running balance
   * would then be silently wrong in an append-only table.
   */
  it('serialises concurrent writes for the same entity', async () => {
    const operatorId = randomUUID();
    const platformId = randomUUID();

    await Promise.all(
      Array.from({ length: 40 }, () =>
        ledger.append([
          {
            entityType: 'OPERATOR',
            entityId: operatorId,
            direction: 'CREDIT',
            type: 'SALE',
            amountCents: 1_000,
            description: 'concurrent sale',
          },
        ]),
      ),
    );

    expect(await ledger.balanceOf('OPERATOR', operatorId)).toBe(40_000n);

    // The stored balance and the sum of entries must agree. A disagreement
    // means something wrote outside the guarded path.
    expect(await ledger.recomputeBalance('OPERATOR', operatorId)).toBe(40_000n);
    void platformId;
  }, 30_000);

  it('records a distinct balance_after on every entry', async () => {
    const operatorId = randomUUID();

    await Promise.all(
      Array.from({ length: 20 }, () =>
        ledger.append([
          {
            entityType: 'OPERATOR',
            entityId: operatorId,
            direction: 'CREDIT',
            type: 'SALE',
            amountCents: 500,
            description: 'sale',
          },
        ]),
      ),
    );

    const rows = await db.execute<{ balance_after_cents: string }>(sql`
      SELECT balance_after_cents FROM ledger_entries
      WHERE entity_id = ${operatorId} ORDER BY balance_after_cents
    `);

    const balances = rows.map((row) => row.balance_after_cents);

    // Duplicated values would be the exact symptom of an unserialised read.
    expect(new Set(balances).size).toBe(20);
    expect(balances[balances.length - 1]).toBe('10000');
  }, 30_000);

  it('keeps unrelated entities concurrent', async () => {
    // A busy operator must not serialise payouts for everyone else.
    const operators = Array.from({ length: 10 }, () => randomUUID());

    await Promise.all(
      operators.map((operatorId) =>
        ledger.append([
          {
            entityType: 'OPERATOR',
            entityId: operatorId,
            direction: 'CREDIT',
            type: 'SALE',
            amountCents: 2_500,
            description: 'sale',
          },
        ]),
      ),
    );

    for (const operatorId of operators) {
      expect(await ledger.balanceOf('OPERATOR', operatorId)).toBe(2_500n);
    }
  }, 30_000);

  it('does not deadlock when two entities are written in opposite orders', async () => {
    const a = randomUUID();
    const b = randomUUID();

    const entry = (entityId: string) => ({
      entityType: 'OPERATOR' as const,
      entityId,
      direction: 'CREDIT' as const,
      type: 'SALE' as const,
      amountCents: 100,
      description: 'sale',
    });

    // Entries are sorted before locking, so the declared order does not matter.
    const results = await Promise.allSettled([
      ...Array.from({ length: 15 }, () => ledger.append([entry(a), entry(b)])),
      ...Array.from({ length: 15 }, () => ledger.append([entry(b), entry(a)])),
    ]);

    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect(await ledger.balanceOf('OPERATOR', a)).toBe(3_000n);
    expect(await ledger.balanceOf('OPERATOR', b)).toBe(3_000n);
  }, 30_000);

  it('offsets cash the operator collected on site', async () => {
    const operatorId = randomUUID();
    const platformId = randomUUID();

    await ledger.append(
      entriesForSale({
        operatorId,
        platformId,
        grossAmountCents: 62_000,
        commissionCents: 12_400,
        hotelRebateCents: 0,
        discountCents: 0,
        paidInCash: true,
      }),
    );

    // Negative is correct and expected: the operator owes the commission on
    // money they already hold, and it nets off the next payout.
    expect(await ledger.balanceOf('OPERATOR', operatorId)).toBe(-12_400n);
  });

  it('returns commission in proportion when a booking is refunded', async () => {
    const operatorId = randomUUID();
    const platformId = randomUUID();

    await ledger.append(
      entriesForSale({
        operatorId,
        platformId,
        grossAmountCents: 62_000,
        commissionCents: 12_400,
        hotelRebateCents: 0,
        discountCents: 0,
        paidInCash: false,
      }),
    );

    await ledger.append(
      entriesForRefund({
        operatorId,
        platformId,
        grossAmountCents: 62_000,
        commissionCents: 12_400,
        refundCents: 31_000,
      }),
    );

    expect(await ledger.balanceOf('PLATFORM', platformId)).toBe(6_200n);
  });

  it('writes nothing when handed an empty set', async () => {
    expect(await ledger.append([])).toBe(0);
  });

  it('cannot be rewritten once written', async () => {
    const operatorId = randomUUID();

    await ledger.append([
      {
        entityType: 'OPERATOR',
        entityId: operatorId,
        direction: 'CREDIT',
        type: 'SALE',
        amountCents: 1_000,
        description: 'sale',
      },
    ]);

    // The whole design rests on this: a wrong entry is corrected by a new
    // entry, never by editing history.
    let rejection: unknown;
    try {
      await db.execute(
        sql`UPDATE ledger_entries SET amount_cents = 1 WHERE entity_id = ${operatorId}`,
      );
    } catch (error) {
      rejection = error;
    }

    expect(rejection, 'the update must be rejected').toBeDefined();

    // Drizzle wraps the driver error, so the reason lives on the cause.
    const cause = (rejection as { cause?: { message?: string } }).cause;
    expect(`${cause?.message ?? String(rejection)}`).toMatch(/append-only|permission denied/i);

    // And the entry itself is untouched, which is what actually matters.
    const rows = await db.execute<{ amount_cents: string }>(sql`
      SELECT amount_cents FROM ledger_entries WHERE entity_id = ${operatorId}
    `);
    expect(rows[0]?.amount_cents).toBe('1000');
  });
});
