import { Global, Module } from '@nestjs/common';
import { loadApiEnv } from '@aslivo/config';
import { NoopAlertSink, WebhookAlertSink, type AlertSink } from '@aslivo/integrations';

/**
 * Where a fault goes so that a person finds out (ENF-03).
 *
 * `main.ts` and `main.worker.ts` already report crashes. This makes the same
 * sink injectable, so the conditions that are not crashes — a refund the
 * provider keeps refusing, a critical incident at a meeting point, a departure
 * nobody checked in — reach somebody too, instead of a log line nobody reads.
 */
export const ALERT_SINK = Symbol('ALERT_SINK');

@Global()
@Module({
  providers: [
    {
      provide: ALERT_SINK,
      useFactory: (): AlertSink => {
        const env = loadApiEnv();
        return env.ALERT_WEBHOOK_URL
          ? new WebhookAlertSink(env.ALERT_WEBHOOK_URL, env.NODE_ENV)
          : new NoopAlertSink();
      },
    },
  ],
  exports: [ALERT_SINK],
})
export class AlertsModule {}
