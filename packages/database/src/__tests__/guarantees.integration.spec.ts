import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Integration tests for the guarantees that only exist in the database.
 *
 * These run against a **real PostgreSQL**, never a mock. Every invariant
 * asserted here — append-only history, the impossibility of overselling,
 * unambiguous pricing — is enforced by the database itself, so a mock would
 * assert nothing at all.
 *
 * Two connections are used deliberately: the privileged migration role and the
 * restricted application role. The separation between them *is* the mechanism
 * being tested.
 */

const migrationUrl = process.env['DATABASE_MIGRATION_URL'];
const appUrl = process.env['DATABASE_URL'];

const canRun = Boolean(migrationUrl && appUrl);

if (!canRun) {
  console.warn(
    'Skipping database integration tests: DATABASE_MIGRATION_URL and DATABASE_URL are required.',
  );
}

describe.skipIf(!canRun)('database guarantees', () => {
  let asMigration: postgres.Sql;
  let asApp: postgres.Sql;

  beforeAll(() => {
    asMigration = postgres(migrationUrl!, { max: 2, onnotice: () => undefined });
    asApp = postgres(appUrl!, { max: 2, onnotice: () => undefined });
  });

  afterAll(async () => {
    await asMigration?.end();
    await asApp?.end();
  });

  // ---------------------------------------------------------------------------
  // Append-only history
  // ---------------------------------------------------------------------------

  describe('append-only tables', () => {
    const APPEND_ONLY = [
      { table: 'audit_log', column: 'action' },
      { table: 'ledger_entries', column: 'description' },
      { table: 'booking_events', column: 'reason' },
      { table: 'payment_webhooks', column: 'event_id' },
    ] as const;

    it.each(APPEND_ONLY)(
      'denies the application role UPDATE on $table',
      async ({ table, column }) => {
        await expect(asApp.unsafe(`UPDATE ${table} SET ${column} = 'tampered'`)).rejects.toThrow(
          /permission denied/i,
        );
      },
    );

    it.each(APPEND_ONLY)('denies the application role DELETE on $table', async ({ table }) => {
      await expect(asApp.unsafe(`DELETE FROM ${table}`)).rejects.toThrow(/permission denied/i);
    });

    it('lets the application role INSERT — history is written, never rewritten', async () => {
      const rows = await asApp`
        INSERT INTO audit_log (actor_type, action, entity_type)
        VALUES ('SYSTEM', 'integration-test', 'probe')
        RETURNING id
      `;

      expect(rows).toHaveLength(1);
    });

    /**
     * Defence in depth. The REVOKE above is the primary control; the trigger
     * keeps the invariant if a future migration mistakenly re-grants the
     * privilege. It is therefore tested against the role that *does* hold it.
     *
     * A row must exist first: a FOR EACH ROW trigger never fires on an empty
     * table, so testing on one would prove nothing.
     */
    it('blocks even the privileged role, through the trigger', async () => {
      await asMigration`
        INSERT INTO ledger_entries (entity_type, entity_id, direction, type, amount_cents, balance_after_cents)
        VALUES ('PLATFORM', gen_random_uuid(), 'CREDIT', 'SALE', 1000, 1000)
      `;

      await expect(asMigration`UPDATE ledger_entries SET description = 'tampered'`).rejects.toThrow(
        /append-only/i,
      );

      await expect(asMigration`DELETE FROM ledger_entries`).rejects.toThrow(/append-only/i);
    });
  });

  // ---------------------------------------------------------------------------
  // Overselling
  // ---------------------------------------------------------------------------

  describe('availability counters', () => {
    /** Creates the minimal chain an availability slot depends on. */
    async function seedSlot(capacityTotal: number): Promise<string> {
      const [operator] = await asMigration`
        INSERT INTO operators (email, legal_name, contact_name, phone, city)
        VALUES (gen_random_uuid()::text || '@test.invalid', 'Test Operator', 'Contact', '+212600000000', 'Marrakech')
        RETURNING id
      `;
      const [experience] = await asMigration`
        INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
        VALUES (${operator!['id']}, ${'slug-' + crypto.randomUUID()}, 'Marrakech', 240, 1, 20)
        RETURNING id
      `;
      const [slot] = await asMigration`
        INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
        VALUES (${experience!['id']}, now() + interval '7 days', ${capacityTotal})
        RETURNING id
      `;
      return slot!['id'] as string;
    }

    it('refuses to store a slot that is oversold', async () => {
      const slotId = await seedSlot(12);

      await expect(
        asMigration`UPDATE availability_slots SET capacity_booked = 13 WHERE id = ${slotId}`,
      ).rejects.toThrow(/capacity_not_oversold/i);
    });

    it('refuses a negative counter', async () => {
      const slotId = await seedSlot(12);

      await expect(
        asMigration`UPDATE availability_slots SET capacity_held = -1 WHERE id = ${slotId}`,
      ).rejects.toThrow(/counters_non_negative/i);
    });

    it('counts held, booked and external together against the total', async () => {
      const slotId = await seedSlot(12);

      // 5 + 4 + 3 = 12 exactly: allowed.
      await asMigration`
        UPDATE availability_slots
        SET capacity_held = 5, capacity_booked = 4, capacity_external = 3
        WHERE id = ${slotId}
      `;

      // One more seat, from any of the three counters, must be refused.
      await expect(
        asMigration`UPDATE availability_slots SET capacity_external = 4 WHERE id = ${slotId}`,
      ).rejects.toThrow(/capacity_not_oversold/i);
    });
  });

  // ---------------------------------------------------------------------------
  // Pricing
  // ---------------------------------------------------------------------------

  describe('pricing rules', () => {
    async function seedExperience(): Promise<string> {
      const [operator] = await asMigration`
        INSERT INTO operators (email, legal_name, contact_name, phone, city)
        VALUES (gen_random_uuid()::text || '@test.invalid', 'Pricing Operator', 'Contact', '+212600000001', 'Marrakech')
        RETURNING id
      `;
      const [experience] = await asMigration`
        INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
        VALUES (${operator!['id']}, ${'price-' + crypto.randomUUID()}, 'Marrakech', 120, 1, 10)
        RETURNING id
      `;
      return experience!['id'] as string;
    }

    it('rejects two overlapping periods for the same audience and priority', async () => {
      const experienceId = await seedExperience();

      await asMigration`
        INSERT INTO pricing_rules (experience_id, price_adult_cents, valid_from, valid_to)
        VALUES (${experienceId}, 35000, '2026-06-01', '2026-08-31')
      `;

      await expect(
        asMigration`
          INSERT INTO pricing_rules (experience_id, price_adult_cents, valid_from, valid_to)
          VALUES (${experienceId}, 42000, '2026-08-01', '2026-09-30')
        `,
      ).rejects.toThrow(/no_overlap/i);
    });

    it('allows the same period for a different audience', async () => {
      const experienceId = await seedExperience();

      await asMigration`
        INSERT INTO pricing_rules (experience_id, price_adult_cents, valid_from, valid_to)
        VALUES (${experienceId}, 35000, '2026-06-01', '2026-08-31')
      `;

      // Resident pricing is a row, not a schema change — it must coexist.
      const rows = await asMigration`
        INSERT INTO pricing_rules (experience_id, audience, price_adult_cents, valid_from, valid_to)
        VALUES (${experienceId}, 'RESIDENT_MA', 25000, '2026-06-01', '2026-08-31')
        RETURNING id
      `;

      expect(rows).toHaveLength(1);
    });

    it('allows an override at a different priority', async () => {
      const experienceId = await seedExperience();

      await asMigration`
        INSERT INTO pricing_rules (experience_id, price_adult_cents, valid_from, valid_to)
        VALUES (${experienceId}, 35000, '2026-06-01', '2026-08-31')
      `;

      const rows = await asMigration`
        INSERT INTO pricing_rules (experience_id, priority, price_adult_cents, valid_from, valid_to)
        VALUES (${experienceId}, 10, 48000, '2026-07-14', '2026-07-20')
        RETURNING id
      `;

      expect(rows).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  // Money
  // ---------------------------------------------------------------------------

  describe('money columns', () => {
    /**
     * Year-3 GMV is 42.16 M MAD ≈ 4.2 billion centimes, which overflows a
     * 32-bit integer. Aggregate columns must be bigint, and this test fails
     * loudly if one is ever narrowed.
     */
    it('stores an aggregate beyond the 32-bit integer range', async () => {
      const beyondInt32 = 4_216_000_000n;

      // Passed as a string: the driver's parameter type excludes bigint, and
      // PostgreSQL coerces it losslessly into a bigint column. Sending it as a
      // JS number would silently round above 2^53.
      const [batch] = await asMigration`
        INSERT INTO payout_batches (period_start, period_end, total_cents)
        VALUES ('2026-01-01', '2026-12-31', ${beyondInt32.toString()})
        RETURNING total_cents
      `;

      expect(BigInt(batch!['total_cents'] as string)).toBe(beyondInt32);
    });

    it('declares every aggregate money column as bigint', async () => {
      const columns = await asMigration<
        { table_name: string; column_name: string; data_type: string }[]
      >`
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (column_name LIKE '%_cents' OR column_name LIKE 'balance%')
          AND table_name IN (
            'orders', 'payout_batches', 'payouts', 'ledger_entries',
            'entity_balances', 'payments', 'invoices', 'marketing_spend'
          )
      `;

      expect(columns.length).toBeGreaterThan(0);
      for (const column of columns) {
        expect(column.data_type, `${column.table_name}.${column.column_name} must be bigint`).toBe(
          'bigint',
        );
      }
    });

    it('never uses a floating point type for money', async () => {
      const floats = await asMigration`
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND column_name LIKE '%_cents'
          AND data_type IN ('real', 'double precision')
      `;

      expect(floats).toHaveLength(0);
    });
  });
});
