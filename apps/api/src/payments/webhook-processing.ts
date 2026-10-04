import { sql } from 'drizzle-orm';
import type { Db } from '../database/database.module';

/**
 * Records what became of a stored provider event.
 *
 * Shared by the webhook endpoint, which processes an event as it arrives, and
 * by the recovery sweep, which replays the ones that failed.
 */
export async function markWebhookProcessed(
  db: Db,
  webhookId: string,
  status: 'PROCESSED' | 'FAILED' | 'IGNORED',
  error: string | null,
): Promise<void> {
  await db.execute(sql`
    UPDATE payment_webhook_processing
    SET status = ${status}::webhook_processing_status,
        last_error = ${error}, processed_at = now(), updated_at = now()
    WHERE webhook_id = ${webhookId}
  `);
}
