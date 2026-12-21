import { safeErrorMessage } from '../common/database-error';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  PAYMENT_PROVIDER_REGISTRY,
  type AlertSink,
  type PaymentProviderRegistry,
} from '@aslivo/integrations';
import { ALERT_SINK } from '../alerts/alerts.module';
import { DATABASE, type Db } from '../database/database.module';
import { PaymentService } from './payment.service';
import { RefundService } from './refund.service';
import { markWebhookProcessed } from './webhook-processing';

/**
 * Finishes the payment work that did not finish the first time.
 *
 * Two kinds of it. A refund decided but refused by the provider — it stays owed
 * until somebody pays it. And a provider event stored and verified but whose
 * processing failed — a database hiccup during settlement — which the endpoint
 * answered with a 200 so the provider stopped retrying. The payload was kept
 * "for replay", and until this existed nothing ever replayed it: a captured
 * payment stayed captured with no booking behind it.
 *
 * Runs in the API process rather than the worker, on purpose: refunds go
 * through the same provider adapters that created the intents, and the
 * simulator used outside production keeps its state in memory there. Several
 * replicas sweeping at once is safe — every row is claimed under a lock or a
 * guarded update before anything is done with it.
 */

const SWEEP_INTERVAL_MS = 60_000;
const MAX_WEBHOOK_ATTEMPTS = 5;

@Injectable()
export class PaymentRecoveryService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PaymentRecoveryService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(PAYMENT_PROVIDER_REGISTRY) private readonly providers: PaymentProviderRegistry,
    @Inject(ALERT_SINK) private readonly alerts: AlertSink,
    private readonly payments: PaymentService,
    private readonly refunds: RefundService,
  ) {}

  onModuleInit(): void {
    // Not under test: a unit test constructing the module must not leave an
    // interval keeping the process alive.
    if (process.env['NODE_ENV'] === 'test') return;

    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass. Never throws: a failing sweep must not take the API down with it. */
  async sweep(): Promise<void> {
    // A slow provider can make one pass outlast the interval; overlapping
    // passes would only contend for the same rows.
    if (this.running) return;
    this.running = true;

    try {
      const refunds = await this.refunds.executeDue();
      const webhooks = await this.replayFailedWebhooks();

      if (refunds.attempted > 0 || webhooks.replayed > 0) {
        this.logger.log({ refunds, webhooks }, 'Payment recovery sweep');
      }
    } catch (error) {
      this.logger.error({ err: safeErrorMessage(error) }, 'Payment recovery sweep failed');
    } finally {
      this.running = false;
    }
  }

  /** Re-applies verified provider events whose processing failed. */
  async replayFailedWebhooks(limit = 20): Promise<{ replayed: number; recovered: number }> {
    await this.db.execute(sql`INSERT INTO payment_webhook_processing(webhook_id,status,attempts)
     SELECT w.id,'FAILED',1 FROM payment_webhooks w LEFT JOIN payment_webhook_processing p ON p.webhook_id=w.id
     WHERE w.signature_valid AND p.webhook_id IS NULL ON CONFLICT DO NOTHING`);
    const failed = await this.db.execute<{
      webhook_id: string;
      provider: string;
      payload: unknown;
      attempts: number;
    }>(sql`
      SELECT w.id AS webhook_id, w.provider::text AS provider, w.payload, p.attempts
      FROM payment_webhook_processing p
      JOIN payment_webhooks w ON w.id = p.webhook_id
      WHERE p.status IN ('FAILED','PENDING') AND w.signature_valid
        AND (p.status='PENDING' OR p.attempts < ${MAX_WEBHOOK_ATTEMPTS})
        -- Backed off by attempt: one minute, then two, four, eight.
        AND p.updated_at < now() - make_interval(mins => power(2, p.attempts - 1)::int)
      ORDER BY p.updated_at
      LIMIT ${limit}
    `);

    let recovered = 0;

    for (const row of failed) {
      // Claimed before it is touched, so two replicas cannot both apply it.
      const claimed = await this.db.execute<{ attempts: number }>(sql`
        UPDATE payment_webhook_processing
        SET status = 'PENDING', attempts = least(attempts + 1,${MAX_WEBHOOK_ATTEMPTS}), updated_at = now()
        WHERE webhook_id = ${row.webhook_id} AND status IN ('FAILED','PENDING') AND attempts=${row.attempts} AND updated_at<now()-interval '1 minute'
        RETURNING attempts
      `);
      if (claimed.length === 0) continue;

      const attempts = Number(claimed[0]!.attempts);
      const provider = this.providers.byName(row.provider);

      try {
        if (!provider) throw new Error('Prestataire de paiement indisponible');
        const outcome = await this.payments.apply(provider.parseWebhook(row.payload), row.provider);
        await markWebhookProcessed(
          this.db,
          row.webhook_id,
          outcome.handled ? 'PROCESSED' : 'IGNORED',
          null,
        );
        recovered += 1;
      } catch (error) {
        const message = safeErrorMessage(error);
        await markWebhookProcessed(this.db, row.webhook_id, 'FAILED', message);

        if (attempts >= MAX_WEBHOOK_ATTEMPTS) {
          void this.alerts.report({
            severity: 'ERROR',
            title: 'Événement de paiement non traité après plusieurs reprises',
            detail: `L’événement ${row.webhook_id} échoue toujours : ${message}. Un paiement peut être encaissé sans réservation.`,
            context: { webhookId: row.webhook_id, attempts },
          });
        }
      }
    }

    return { replayed: failed.length, recovered };
  }
}
