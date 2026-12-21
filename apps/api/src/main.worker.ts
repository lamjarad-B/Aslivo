import { safeErrorMessage, safeErrorStack } from './common/database-error';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { loadApiEnv } from '@aslivo/config';
import { createLogger } from '@aslivo/observability';
import { NoopAlertSink, WebhookAlertSink, type AlertSink } from '@aslivo/integrations';
import { PinoLoggerService } from './common';
import { WorkerModule } from './worker.module';
import { ComplianceJob } from './compliance/compliance.job';
import { HoldReaperJob } from './inventory/hold-reaper.job';
import { UnscannedSweepJob } from './inventory/unscanned-sweep.job';
import { ReminderJob } from './notifications/reminder.job';
import { PrearrivalService } from './hotel-network/prearrival.service';
import { CashReconciliationJob } from './admin/cash-reconciliation.job';
import { VoucherDeliveryJob } from './voucher/voucher-delivery.job';
import { MediaVariantsJob } from './media/media-variants.job';
import { DEFAULT_JOB_OPTIONS, JOB_NAMES, QUEUE_NAMES, SCHEDULES } from './queue/queues';

/**
 * Background worker entrypoint.
 *
 * It shares the API codebase and Docker image deliberately: workers need the
 * same domain services as the HTTP layer, and duplicating them into a separate
 * application would guarantee divergence over time. Only the entrypoint and the
 * container command differ.
 *
 * The jobs themselves are plain injectable services that take an explicit clock
 * and hold no queue knowledge. That separation is what lets expiry behaviour be
 * tested on a date of the test's choosing rather than on the days it happens to
 * be true — and lets the back-office trigger the same sweep on demand.
 */
async function bootstrap(): Promise<void> {
  const env = loadApiEnv();

  const logger = createLogger({
    service: 'worker',
    level: env.LOG_LEVEL,
    environment: env.NODE_ENV,
    pretty: env.LOG_PRETTY,
  });

  // The worker is the half of this platform nobody is looking at: it sends
  // vouchers, writes payouts and runs the nightly sweeps, all without a screen
  // in front of anyone. A job that quietly stops running is the failure that
  // takes longest to notice, so it is the one that most needs to be told
  // (ENF-03).
  const alerts: AlertSink = env.ALERT_WEBHOOK_URL
    ? new WebhookAlertSink(env.ALERT_WEBHOOK_URL, env.NODE_ENV)
    : new NoopAlertSink();

  process.on('uncaughtException', (error: Error) => {
    logger.fatal({ err: safeErrorStack(error) }, 'Uncaught exception');
    const stop = setTimeout(() => process.exit(1), 3000);
    stop.unref();
    void alerts
      .report({
        severity: 'FATAL',
        title: `Worker — exception non capturée : ${error.name}`,
        detail: safeErrorMessage(error),
      })
      .finally(() => process.exit(1));
  });

  process.on('unhandledRejection', (reason: unknown) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    logger.fatal({ err: safeErrorStack(error) }, 'Unhandled promise rejection');
    const stop = setTimeout(() => process.exit(1), 3000);
    stop.unref();
    void alerts
      .report({
        severity: 'FATAL',
        title: `Worker — rejet non traité : ${error.name}`,
        detail: safeErrorMessage(error),
      })
      .finally(() => process.exit(1));
  });

  // A standalone Nest context: dependency injection and lifecycle without an
  // HTTP server, which the worker has no use for.
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    // The pino instance built above, not a level list against Nest's default
    // console. The jobs are the half of the platform nobody is watching, so
    // theirs are the lines most likely to be read long after the fact and from
    // an aggregator — which wants structured output, not a formatted console.
    logger: new PinoLoggerService(logger),
  });

  const holdReaper = app.get(HoldReaperJob);
  const compliance = app.get(ComplianceJob);
  const reminders = app.get(ReminderJob);
  const voucherDelivery = app.get(VoucherDeliveryJob);
  const prearrival = app.get(PrearrivalService);
  const cash = app.get(CashReconciliationJob);
  const mediaVariants = app.get(MediaVariantsJob);
  const unscanned = app.get(UnscannedSweepJob);

  const connection = new IORedis(env.REDIS_URL, {
    // BullMQ requires this to be null: it blocks on commands by design.
    maxRetriesPerRequest: null,
  });

  const handlers: Record<string, (job: Job) => Promise<unknown>> = {
    [JOB_NAMES.releaseExpiredHolds]: () => holdReaper.run(),
    [JOB_NAMES.complianceSweep]: () => compliance.run(),
    [JOB_NAMES.departureReminders]: () => Promise.all([reminders.run(), voucherDelivery.recover()]),
    [JOB_NAMES.prearrivalMessages]: () => prearrival.sendDue(),
    // Deleting personal data is not something to run only when somebody
    // remembers to.
    [JOB_NAMES.prearrivalPurge]: () => prearrival.purge(),
    // Settles the cash collections that agree with the scan and the ledger, so
    // the queue a person opens holds only the ones that do not (EF-211b).
    [JOB_NAMES.cashReconciliation]: () => cash.run(),
    // Paid bookings whose departure ended without a check-in: unpaid operators otherwise.
    [JOB_NAMES.unscannedSweep]: () => unscanned.run(),
    // Enqueued on confirmation rather than scheduled: it is about one booking,
    // and the traveller is waiting for it.
    [JOB_NAMES.renderVoucherPdf]: (job) =>
      voucherDelivery.run((job.data as { bookingId: string }).bookingId),
    // Enqueued when a photograph is registered. On its own queue, because
    // encoding five widths in two formats takes seconds and a voucher is what
    // somebody who has just paid is waiting for.
    [JOB_NAMES.generateMediaVariants]: (job) =>
      mediaVariants.run((job.data as { mediaId: string }).mediaId),
  };

  const queues = new Map<string, Queue>();
  const workers: Worker[] = [];

  for (const queueName of Object.values(QUEUE_NAMES)) {
    queues.set(
      queueName,
      new Queue(queueName, { connection, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
    );

    const worker = new Worker(
      queueName,
      async (job) => {
        const handler = handlers[job.name];

        // An unrecognised job name means a deploy where a producer is ahead of
        // its consumer. Failing loudly is right: silently acknowledging it
        // would discard work with no trace.
        if (!handler) throw new Error(`No handler registered for job "${job.name}"`);

        const started = Date.now();
        const result = await handler(job);

        logger.info(
          { queue: queueName, job: job.name, ms: Date.now() - started, result },
          'job done',
        );
        return result;
      },
      {
        connection,
        // One at a time per queue. Every scheduled job here sweeps a shared
        // table, and the value of running two copies concurrently is nil while
        // the cost — contention on the same rows — is real. Correctness does
        // not depend on this: each job is independently safe to run twice.
        concurrency: 1,
      },
    );

    worker.on('failed', (job, error) => {
      logger.error(
        {
          queue: queueName,
          jobId: job?.id,
          name: job?.name,
          attempt: job?.attemptsMade,
          err: safeErrorMessage(error),
        },
        'job failed',
      );

      // Only once the retries are spent (ENF-03). A first attempt that fails is
      // ordinary — a transient SMTP timeout, a webhook redelivery — and
      // alerting on it would bury the case that matters: a job that has now
      // exhausted every attempt and will never run again, which is a voucher
      // never sent or a payout never written, silently.
      const attempts = job?.opts.attempts ?? 1;
      if (job && job.attemptsMade >= attempts) {
        void alerts.report({
          severity: 'ERROR',
          // Grouped by queue and job name, never by job id: a failing
          // dependency produces one alert rather than one per job.
          title: `Job abandonné : ${queueName}/${job.name}`,
          detail: safeErrorMessage(error),
          context: { attempts: job.attemptsMade },
        });
      }
    });

    workers.push(worker);
  }

  await installSchedules(queues, logger);

  logger.info({ queues: Object.values(QUEUE_NAMES), schedules: SCHEDULES.length }, 'worker ready');

  // Graceful shutdown: finish in-flight jobs instead of abandoning them
  // mid-transaction, which for financial jobs would be unacceptable.
  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down worker');

    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all([...queues.values()].map((queue) => queue.close()));
    await app.close();
    await connection.quit().catch(() => undefined);

    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

/**
 * Registers the recurring schedules, removing any that no longer exist.
 *
 * The cleanup matters more than it looks. BullMQ keys a repeatable job by its
 * id and pattern together, so changing an interval without removing the old
 * entry leaves both running — the job then fires on two schedules at once, and
 * nothing in the logs says why.
 */
async function installSchedules(
  queues: Map<string, Queue>,
  logger: { info: (o: object, m: string) => void },
): Promise<void> {
  const wanted = new Set<string>(SCHEDULES.map((schedule) => schedule.jobId));

  for (const queue of queues.values()) {
    for (const existing of await queue.getJobSchedulers()) {
      if (existing.key && !wanted.has(existing.key)) {
        await queue.removeJobScheduler(existing.key);
        logger.info({ scheduler: existing.key }, 'removed stale schedule');
      }
    }
  }

  for (const schedule of SCHEDULES) {
    const queue = queues.get(schedule.queue);
    if (!queue) throw new Error(`Schedule references unknown queue "${schedule.queue}"`);

    await queue.upsertJobScheduler(
      schedule.jobId,
      {
        pattern: schedule.pattern,
        ...('timezone' in schedule ? { tz: schedule.timezone } : {}),
      },
      { name: schedule.name, opts: DEFAULT_JOB_OPTIONS },
    );
  }
}

bootstrap().catch((error: unknown) => {
  console.error('Worker failed to start:', safeErrorMessage(error));
  process.exit(1);
});
