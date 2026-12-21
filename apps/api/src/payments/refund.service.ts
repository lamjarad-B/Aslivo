import { safeErrorMessage } from '../common/database-error';
import { ApiException } from '../common';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { TransactionScope } from '@aslivo/database';
import {
  PAYMENT_PROVIDER_REGISTRY,
  type AlertSink,
  type PaymentMethodKey,
  type PaymentProviderRegistry,
} from '@aslivo/integrations';
import { ALERT_SINK } from '../alerts/alerts.module';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Money owed back to a traveller, decided in one place and paid in another.
 *
 * A refund is two facts with different failure modes. The **decision** — this
 * much is owed, for this reason — belongs to the transaction that cancelled
 * the line or settled the dispute, and must commit or roll back with it. The
 * **payment** is a call to a company outside this database that can time out,
 * refuse, or be down for an hour.
 *
 * Asking the provider first and recording afterwards, as cancellation used to,
 * gets both wrong: two concurrent cancellations both reach the provider before
 * either takes the row lock, and a provider that answers after the transaction
 * rolled back has paid money nobody recorded. So the decision is a `refunds`
 * row written inside the caller's transaction with `executed_at` null, and
 * this service executes pending rows — immediately after the commit, then
 * again on a sweep until the provider accepts.
 */

export interface ScheduledRefund {
  paymentId: string;
  bookingId: string | null;
  amountCents: number;
  reason: string;
  /**
   * What makes the decision impossible to take twice: one per cancelled line,
   * one per orphaned capture, one per dispute. Unique in the table.
   */
  idempotencyKey: string;
}

export interface RefundExecution {
  refundId: string;
  executed: boolean;
}

/** After this many refusals the refund stops being retried on its own and a person is told. */
const MAX_ATTEMPTS = 8;

@Injectable()
export class RefundService {
  private readonly logger = new Logger(RefundService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(PAYMENT_PROVIDER_REGISTRY) private readonly providers: PaymentProviderRegistry,
    @Inject(ALERT_SINK) private readonly alerts: AlertSink,
  ) {}

  /**
   * Records that money is owed, inside the caller's transaction.
   *
   * Returns the refund id, or null when this exact decision was already taken —
   * a redelivered webhook, a replayed settlement.
   */
  async manualWithin(
    tx: TransactionScope,
    refund: { bookingId: string; amountCents: number; reason: string; idempotencyKey: string },
  ) {
    if (refund.amountCents <= 0) return;
    if (
      (
        await tx.execute(
          sql`SELECT id FROM manual_refunds WHERE idempotency_key=${refund.idempotencyKey}`,
        )
      ).length
    )
      return;
    await this.checkBalance(tx, refund.bookingId, refund.amountCents);
    const [task] = await tx.execute(
      sql`INSERT INTO manual_refunds(booking_id,amount_cents,reason,idempotency_key) VALUES(${refund.bookingId},${refund.amountCents},${refund.reason},${refund.idempotencyKey}) ON CONFLICT DO NOTHING RETURNING id`,
    );
    if (task && refund.reason !== 'dispute GOODWILL')
      await this.credit(tx, refund.bookingId, refund.idempotencyKey, refund.amountCents);
  }
  private async checkBalance(tx: TransactionScope, id: string, amount: number) {
    await tx.execute(sql`SELECT id FROM bookings WHERE id=${id} FOR UPDATE`);
    const [row] = await tx.execute<{ remaining: string }>(
      sql`SELECT remaining FROM booking_payments WHERE booking_id=${id}`,
    );
    if (!row || amount > Number(row.remaining))
      throw ApiException.conflict('Le montant dépasse le solde remboursable.');
  }
  private async credit(tx: TransactionScope, id: string, key: string, amount: number) {
    await tx.execute(sql`INSERT INTO credit_notes(invoice_id,refund_key,number,amount_cents,vat_cents)
     SELECT i.id,${key},'AV-'||i.number||'-'||(1+(SELECT count(*) FROM credit_notes WHERE invoice_id=i.id)),
     round((i.amount_cents-coalesce((SELECT sum(amount_cents) FROM credit_notes WHERE invoice_id=i.id),0))*ratio),round((coalesce(i.vat_cents,0)-coalesce((SELECT sum(vat_cents) FROM credit_notes WHERE invoice_id=i.id),0))*ratio)
     FROM invoices i JOIN booking_payments bp ON bp.booking_id=i.booking_id
     CROSS JOIN LATERAL (SELECT ${amount}::numeric/nullif(bp.remaining+${amount},0) AS ratio) q
     WHERE i.booking_id=${id} ON CONFLICT DO NOTHING`);
  }
  async scheduleWithin(tx: TransactionScope, refund: ScheduledRefund): Promise<string | null> {
    if (refund.amountCents <= 0) return null;

    if (refund.bookingId) {
      const [existing] = await tx.execute(
        sql`SELECT id FROM refunds WHERE idempotency_key=${refund.idempotencyKey}`,
      );
      if (existing) return null;
      await this.checkBalance(tx, refund.bookingId, refund.amountCents);
    }
    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO refunds (payment_id, booking_id, amount_cents, reason, idempotency_key)
      VALUES (${refund.paymentId}, ${refund.bookingId}, ${refund.amountCents},
              ${refund.reason}, ${refund.idempotencyKey})
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id
    `);

    if (inserted[0] && refund.bookingId && refund.reason !== 'dispute GOODWILL')
      await this.credit(tx, refund.bookingId, refund.idempotencyKey, refund.amountCents);
    return inserted[0]?.id ?? null;
  }

  /**
   * Pays the given refunds now, after the transaction that decided them has
   * committed. Never throws: a refusal leaves the row pending for the sweep,
   * and the caller's cancellation has already happened.
   */
  async executeNow(refundIds: string[]): Promise<RefundExecution[]> {
    const results: RefundExecution[] = [];

    for (const refundId of refundIds) {
      results.push({ refundId, executed: await this.execute(refundId).catch(() => false) });
    }

    return results;
  }

  /** Retries every pending refund that is due. Run on a short interval. */
  async executeDue(limit = 20): Promise<{ attempted: number; executed: number }> {
    const due = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM refunds
      WHERE executed_at IS NULL AND next_attempt_at <= now() AND attempts < ${MAX_ATTEMPTS}
      ORDER BY next_attempt_at
      LIMIT ${limit}
    `);

    let executed = 0;
    for (const row of due) {
      if (await this.execute(row.id).catch(() => false)) executed += 1;
    }

    return { attempted: due.length, executed };
  }

  /**
   * One refund, under its row lock.
   *
   * `SKIP LOCKED` lets two API replicas sweep at once without both paying the
   * same row, and the lock is held across the provider call for exactly that
   * reason. The provider also receives the refund id as its idempotency key,
   * which covers the case the lock cannot: a call that reached the provider and
   * whose answer was lost.
   */
  private async execute(refundId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx.execute<{
        id: string;
        amount_cents: string;
        attempts: number;
        payment_id: string;
        provider_ref: string | null;
        method: string;
        payment_amount_cents: string;
      }>(sql`
        SELECT r.id, r.amount_cents, r.attempts, r.payment_id,
               p.provider_ref, p.method::text AS method, p.amount_cents AS payment_amount_cents
        FROM refunds r
        JOIN payments p ON p.id = r.payment_id
        WHERE r.id = ${refundId} AND r.executed_at IS NULL
        FOR UPDATE OF r SKIP LOCKED
      `);

      const refund = rows[0];
      if (!refund) return false;

      const amountCents = Number(refund.amount_cents);
      let failure: string | null = null;

      if (!refund.provider_ref) {
        failure = 'payment has no provider reference';
      } else {
        try {
          const provider = this.providers.forMethod(refund.method as PaymentMethodKey);
          const result = await provider.refund(refund.provider_ref, amountCents, refund.id);
          if (result.status !== 'REFUNDED') failure = 'refused by the provider';
        } catch (error) {
          failure = safeErrorMessage(error);
        }
      }

      if (failure) {
        const attempts = Number(refund.attempts) + 1;

        // Backed off exponentially, capped at six hours: a provider that is down
        // is asked again soon, one that keeps refusing is not asked every minute.
        await tx.execute(sql`
          UPDATE refunds
          SET attempts = ${attempts}, last_error = ${failure},
              next_attempt_at = now() + make_interval(mins => least(360, power(2, ${attempts})::int)),
              updated_at = now()
          WHERE id = ${refund.id}
        `);

        this.logger.error({ refundId, attempts, failure }, 'Refund not executed; will retry');

        if (attempts >= MAX_ATTEMPTS) {
          void this.alerts.report({
            severity: 'ERROR',
            title: 'Remboursement abandonné après plusieurs refus',
            detail: `Le remboursement ${refund.id} (${amountCents / 100} MAD) n’a pas été accepté par le prestataire : ${failure}. À traiter à la main.`,
            context: { refundId: refund.id, paymentId: refund.payment_id, attempts },
          });
        }

        return false;
      }

      await tx.execute(sql`
        UPDATE refunds
        SET executed_at = now(), attempts = attempts + 1, last_error = NULL, updated_at = now()
        WHERE id = ${refund.id}
      `);

      // The payment's status follows what has actually gone back. Full when the
      // executed refunds cover the capture, partial otherwise.
      await tx.execute(sql`
        UPDATE payments p
        SET status = CASE
              WHEN (SELECT coalesce(sum(amount_cents), 0) FROM refunds
                    WHERE payment_id = p.id AND executed_at IS NOT NULL) >= p.amount_cents
              THEN 'REFUNDED'::payment_status
              ELSE 'PARTIALLY_REFUNDED'::payment_status
            END,
            updated_at = now()
        WHERE p.id = ${refund.payment_id}
      `);

      this.logger.log({ refundId, amountCents }, 'Refund executed');
      return true;
    });
  }
}
