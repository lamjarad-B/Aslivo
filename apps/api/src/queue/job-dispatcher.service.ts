import { safeErrorMessage } from '../common/database-error';
import { Inject, Injectable, Logger, Optional, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { loadApiEnv } from '@aslivo/config';
import type { AlertSink } from '@aslivo/integrations';
import { ALERT_SINK } from '../alerts/alerts.module';
import { DEFAULT_JOB_OPTIONS, JOB_NAMES, QUEUE_NAMES } from './queues';

/**
 * The API's side of the queue.
 *
 * Until now the worker consumed jobs nobody produced: the voucher delivery
 * handler had been registered since Phase 10 and no code path ever enqueued it,
 * so no confirmed booking ever produced a voucher email. A consumer without a
 * producer looks exactly like working software — the queue is empty, the worker
 * is healthy, and nothing arrives.
 *
 * Producer commands have a deadline. The worker owns a separate blocking connection.
 */
@Injectable()
export class JobDispatcher implements OnApplicationShutdown {
  private readonly logger = new Logger(JobDispatcher.name);
  private readonly connection: IORedis;
  private readonly queues = new Map<string, Queue>();

  constructor(@Optional() @Inject(ALERT_SINK) private readonly alerts?: AlertSink) {
    this.connection = new IORedis(loadApiEnv().REDIS_URL, {
      maxRetriesPerRequest: 1,
      connectTimeout: 1500,
      commandTimeout: 2000,
    });
    this.connection.on('error', () => undefined);
  }

  /**
   * Queues a voucher for delivery.
   *
   * Deduplicated on the booking, so a webhook redelivery or a retried
   * confirmation does not send a second email. BullMQ treats a job id it
   * already holds as a duplicate and discards it, which is the behaviour wanted
   * here — the first job is the one that matters, and `VoucherService.issue` is
   * idempotent behind it anyway.
   */
  async deliverVoucher(bookingId: string): Promise<void> {
    await this.enqueue(
      QUEUE_NAMES.documents,
      JOB_NAMES.renderVoucherPdf,
      { bookingId },
      // Hyphen, not a colon: BullMQ refuses a custom id containing one, and
      // because enqueue failures are deliberately swallowed on the payment
      // path, the rejection would show only as a log line beside a confirmed
      // booking whose voucher never arrived.
      `voucher-${bookingId}`,
    );
  }

  /**
   * Queues a photograph for its responsive renditions.
   *
   * Deduplicated on the media row, so re-registering the same photograph does
   * not encode it twice. Enqueued *after* the row is written and outside the
   * operator's response: the picture is already usable at its original size,
   * and the catalogue falls back to it until the variants land. An operator
   * should not wait several seconds of AVIF encoding to be told their upload
   * was accepted.
   */
  async generateMediaVariants(mediaId: string): Promise<void> {
    await this.enqueue(
      QUEUE_NAMES.media,
      JOB_NAMES.generateMediaVariants,
      { mediaId },
      `media-${mediaId}`,
    );
  }

  private async enqueue(
    queueName: string,
    jobName: string,
    payload: object,
    jobId: string,
  ): Promise<void> {
    let queue = this.queues.get(queueName);

    if (!queue) {
      queue = new Queue(queueName, {
        connection: this.connection,
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      });
      queue.on('error', () => this.logger.warn({ queue: queueName }, 'File Redis indisponible'));
      this.queues.set(queueName, queue);
    }

    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          queue.add(jobName, payload, { jobId }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Redis indisponible')), 2000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      // Never fatal to the caller. This is called from the payment path, and
      // an unreachable Redis must not turn a captured payment into a 500 —
      // the money has moved and the booking is confirmed. The voucher is
      // recoverable; a failed confirmation after a successful charge is not.
      this.logger.error(
        {
          queue: queueName,
          job: jobName,
          jobId,
          err: safeErrorMessage(error),
        },
        'Could not enqueue job',
      );

      // Swallowed for the caller, not for everyone. A voucher that never
      // reaches the queue is a traveller who paid and has nothing to show at
      // the meeting point; until now its only trace was this log line.
      void this.alerts?.report({
        severity: 'ERROR',
        title: `Travail non mis en file : ${queueName}/${jobName}`,
        detail: safeErrorMessage(error),
        context: { jobId },
      });
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(
      [...this.queues.values()].map((queue) => queue.close().catch(() => undefined)),
    );
    await this.connection.quit().catch(() => undefined);
  }
}
