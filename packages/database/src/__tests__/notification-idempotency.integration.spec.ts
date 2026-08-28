import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';

/**
 * At-most-once delivery.
 *
 * A traveller who receives the same departure reminder four times stops reading
 * them, including the one saying the meeting point moved. The guarantee has to
 * hold under the conditions that actually produce duplicates: a worker restart,
 * two workers waking on the same due window, a crash mid-send.
 *
 * These tests exercise the claim statement directly rather than through the
 * service, because what is being verified is a property of the SQL — the unique
 * index and the conditional upsert — not of the TypeScript around it.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping notification tests: DATABASE_MIGRATION_URL is required.');
}

const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

let db: Database;

/** The same statement NotificationService.claim issues. */
async function claim(dedupeKey: string, leaseMs = LEASE_MS): Promise<string | null> {
  const rows = await db.execute<{ id: string }>(sql`
    INSERT INTO notifications
      (dedupe_key, recipient_type, recipient_id, type, channel, payload, attempts, claimed_until)
    VALUES
      (${dedupeKey}, 'CUSTOMER', NULL, 'REMINDER_J_MINUS_2', 'EMAIL', '{}'::jsonb, 1,
       now() + (${leaseMs} || ' milliseconds')::interval)
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL
    DO UPDATE SET
      attempts = notifications.attempts + 1,
      claimed_until = now() + (${leaseMs} || ' milliseconds')::interval
    WHERE notifications.sent_at IS NULL
      AND notifications.claimed_until < now()
      AND notifications.attempts < ${MAX_ATTEMPTS}
    RETURNING id
  `);

  return rows[0]?.id ?? null;
}

async function markSent(id: string): Promise<void> {
  await db.execute(
    sql`UPDATE notifications SET sent_at = now(), claimed_until = 'epoch' WHERE id = ${id}`,
  );
}

async function releaseLease(id: string): Promise<void> {
  await db.execute(sql`UPDATE notifications SET claimed_until = 'epoch' WHERE id = ${id}`);
}

describe.skipIf(!canRun)('notification idempotency', () => {
  let close: () => Promise<void>;

  beforeAll(() => {
    // Enough connections for the concurrent-claim test to be genuinely
    // concurrent rather than serialised by a small pool.
    const created = createDatabase({ url: url!, max: 25 });
    db = created.db;
    close = () => created.client.end();
  });

  afterAll(async () => {
    await close?.();
  });

  it('lets exactly one of many concurrent workers send', async () => {
    // The scenario the lease exists for: several workers wake on the same due
    // window and reach for the same reminder at the same instant.
    const key = `booking:${randomUUID()}:J_MINUS_2`;

    const claims = await Promise.all(Array.from({ length: 20 }, () => claim(key)));
    const granted = claims.filter((id) => id !== null);

    expect(granted).toHaveLength(1);
  });

  it('refuses a second claim once the notification is sent', async () => {
    const key = `booking:${randomUUID()}:J_ZERO`;

    const first = await claim(key);
    expect(first).not.toBeNull();
    await markSent(first!);

    // Even with the lease released, a sent notification is never re-claimed.
    expect(await claim(key)).toBeNull();
  });

  it('allows a retry after a worker dies mid-send', async () => {
    // A unique key alone would strand this notification forever: the row exists,
    // so nothing can ever claim it again, and the traveller silently never gets
    // their reminder.
    const key = `booking:${randomUUID()}:J_MINUS_2`;

    const first = await claim(key);
    expect(first).not.toBeNull();

    // The worker crashed: never marked sent, lease outlives the process.
    await releaseLease(first!);

    const second = await claim(key);
    expect(second).toBe(first);
  });

  it('holds the lease against a retry that arrives too early', async () => {
    const key = `booking:${randomUUID()}:J_ZERO`;

    expect(await claim(key)).not.toBeNull();

    // Lease still live — another worker must not send alongside the first.
    expect(await claim(key)).toBeNull();
  });

  it('gives up after the attempt budget is spent', async () => {
    // Beyond this the address is wrong, not the mail server. Retrying forever
    // would hide a real failure instead of surfacing it to the back-office.
    const key = `booking:${randomUUID()}:J_MINUS_2`;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const id = await claim(key);
      if (id) await releaseLease(id);
    }

    expect(await claim(key)).toBeNull();

    const [row] = await db.execute<{ attempts: number }>(
      sql`SELECT attempts FROM notifications WHERE dedupe_key = ${key}`,
    );

    expect(row?.attempts).toBe(MAX_ATTEMPTS);
  });

  it('keeps reminders for different bookings independent', async () => {
    // The recipient alone cannot identify a reminder: one customer may hold
    // several bookings, and a reminder for one must not suppress the other.
    const first = `booking:${randomUUID()}:J_MINUS_2`;
    const second = `booking:${randomUUID()}:J_MINUS_2`;

    expect(await claim(first)).not.toBeNull();
    expect(await claim(second)).not.toBeNull();
  });

  it('keeps the two reminders for one booking independent', async () => {
    const bookingId = randomUUID();

    expect(await claim(`booking:${bookingId}:J_MINUS_2`)).not.toBeNull();
    expect(await claim(`booking:${bookingId}:J_ZERO`)).not.toBeNull();
  });

  it('never deduplicates a notification with no key', async () => {
    // A back-office message sent by hand has no natural key, and two of them
    // are two distinct messages — the partial index must let both through.
    const before = await countKeyless();

    for (let i = 0; i < 3; i += 1) {
      await db.execute(sql`
        INSERT INTO notifications (dedupe_key, recipient_type, type, channel, payload)
        VALUES (NULL, 'ADMIN', 'MANUAL', 'EMAIL', '{}'::jsonb)
      `);
    }

    expect(await countKeyless()).toBe(before + 3);
  });
});

async function countKeyless(): Promise<number> {
  const result = await db.execute<{ count: string }>(
    sql`SELECT count(*)::text AS count FROM notifications WHERE dedupe_key IS NULL`,
  );

  return Number(result[0]?.count ?? 0);
}
