import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { notifications } from '@aslivo/database';
import {
  MessageDeliveryError,
  type MessageSender,
  type OutboundMessage,
} from '@aslivo/integrations';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Sends a message at most once.
 *
 * The guarantee is the point. Reminder jobs retry — after a worker restart, a
 * Redis reconnection, or two workers waking on the same due window — and a
 * traveller who gets the same departure reminder four times stops reading them,
 * including the one saying the meeting point moved.
 *
 * At-most-once is enforced in the database, not by checking first and sending
 * after: between that read and its write, a second worker reads the same
 * answer. Here a claim is a lease taken in a single statement, and only the
 * worker holding it sends.
 */

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
export const WHATSAPP_SENDER = Symbol('WHATSAPP_SENDER');

/**
 * How long a worker may hold a claim.
 *
 * Long enough to cover a slow SMTP handshake and a retry inside the transport,
 * short enough that a worker killed mid-send does not delay the reminder past
 * the departure it is about.
 */
export const CLAIM_LEASE_MS = 5 * 60_000;

/**
 * Attempts before a notification is abandoned to the back-office.
 *
 * Five attempts with exponential backoff spans several hours, which covers
 * every transient mail outage worth waiting through. Beyond that the address is
 * wrong, and a human needs to look rather than the queue retrying forever.
 */
export const MAX_ATTEMPTS = 5;

export interface NotificationRequest {
  /**
   * Stable key for what this notification is about, e.g.
   * `booking:<id>:J_MINUS_2`. Omit only for genuinely one-off messages, which
   * are then never deduplicated.
   */
  dedupeKey?: string;
  recipientType: 'CUSTOMER' | 'OPERATOR' | 'ADMIN' | 'HOTEL';
  recipientId: string | null;
  bookingId?: string;
  type: string;
  channel: 'EMAIL' | 'WHATSAPP';
  message: OutboundMessage;
}

export type NotificationOutcome =
  | { status: 'SENT'; messageId: string }
  /** Already delivered, or another worker is delivering it right now. */
  | { status: 'SKIPPED'; reason: 'ALREADY_SENT' | 'CLAIMED_ELSEWHERE' | 'GAVE_UP' }
  | { status: 'FAILED'; retryable: boolean; error: string };

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(EMAIL_SENDER) private readonly email: MessageSender,
    @Inject(WHATSAPP_SENDER) private readonly whatsapp: MessageSender,
  ) {}

  async send(request: NotificationRequest): Promise<NotificationOutcome> {
    const claim = await this.claim(request);

    if (!claim) {
      // Delivered already, being delivered now, or given up on. All three mean
      // the same thing here: this worker must not send.
      return { status: 'SKIPPED', reason: 'ALREADY_SENT' };
    }

    const sender = request.channel === 'EMAIL' ? this.email : this.whatsapp;

    try {
      const { messageId } = await sender.send(request.message);

      // Releasing the lease alongside sent_at keeps a single row honest: an
      // observer never sees a sent notification that still looks claimed.
      await this.db
        .update(notifications)
        .set({
          sentAt: new Date(),
          error: null,
          payload: { messageId },
          claimedUntil: new Date(0),
        })
        .where(eq(notifications.id, claim.id));

      return { status: 'SENT', messageId };
    } catch (error) {
      const retryable = error instanceof MessageDeliveryError ? error.retryable : true;
      const detail = error instanceof Error ? error.message : 'unknown delivery failure';

      await this.db
        .update(notifications)
        .set({
          error: detail,
          // A permanent failure keeps the lease closed by exhausting the
          // attempt budget in one step: no amount of retrying fixes an address
          // that does not exist, and the failure must stay visible.
          attempts: retryable ? claim.attempts : MAX_ATTEMPTS,
          claimedUntil: new Date(0),
        })
        .where(eq(notifications.id, claim.id));

      this.logger.warn(
        { type: request.type, channel: request.channel, retryable, err: detail },
        'Notification delivery failed',
      );

      return { status: 'FAILED', retryable, error: detail };
    }
  }

  /**
   * Takes the delivery lease, or returns null if this worker may not send.
   *
   * One statement, so there is no window between deciding and claiming. The row
   * lock that `ON CONFLICT DO UPDATE` acquires serialises concurrent workers:
   * the second re-evaluates its condition against the row the first just wrote,
   * sees a live lease, and gets nothing back.
   */
  private async claim(
    request: NotificationRequest,
  ): Promise<{ id: string; attempts: number } | null> {
    const leaseUntil = new Date(Date.now() + CLAIM_LEASE_MS);

    const rows = await this.db
      .insert(notifications)
      .values({
        dedupeKey: request.dedupeKey ?? null,
        recipientType: request.recipientType,
        recipientId: request.recipientId,
        bookingId: request.bookingId ?? null,
        type: request.type,
        channel: request.channel,
        payload: {},
        attempts: 1,
        claimedUntil: leaseUntil,
      })
      .onConflictDoUpdate({
        target: notifications.dedupeKey,
        targetWhere: sql`dedupe_key IS NOT NULL`,
        set: {
          attempts: sql`${notifications.attempts} + 1`,
          claimedUntil: leaseUntil,
        },
        setWhere: sql`
          ${notifications.sentAt} IS NULL
          AND ${notifications.claimedUntil} < now()
          AND ${notifications.attempts} < ${MAX_ATTEMPTS}
        `,
      })
      .returning({ id: notifications.id, attempts: notifications.attempts });

    return rows[0] ?? null;
  }

  /**
   * Notifications nobody has managed to deliver.
   *
   * Surfaced to the back-office: each one is a traveller who was owed something
   * and did not get it.
   */
  async undelivered(limit = 100): Promise<{ id: string; type: string; error: string | null }[]> {
    return this.db
      .select({
        id: notifications.id,
        type: notifications.type,
        error: notifications.error,
      })
      .from(notifications)
      .where(sql`${notifications.sentAt} IS NULL AND ${notifications.attempts} >= ${MAX_ATTEMPTS}`)
      .limit(limit);
  }
}
