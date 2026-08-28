import 'reflect-metadata';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { loadApiEnv } from '@aslivo/config';
import { createLogger } from '@aslivo/observability';
import { QUEUE_NAMES } from './queue/queues';

/**
 * Background worker entrypoint.
 *
 * It shares the API codebase and Docker image deliberately: workers need the
 * same domain services as the HTTP layer, and duplicating them into a separate
 * application would guarantee divergence over time. Only the entrypoint and the
 * container command differ.
 */
async function bootstrap(): Promise<void> {
  const env = loadApiEnv();

  const logger = createLogger({
    service: 'worker',
    level: env.LOG_LEVEL,
    environment: env.NODE_ENV,
    pretty: env.LOG_PRETTY,
  });

  const connection = new IORedis(env.REDIS_URL, {
    // BullMQ requires this to be null: it blocks on commands by design.
    maxRetriesPerRequest: null,
  });

  const worker = new Worker(
    QUEUE_NAMES.system,
    async (job) => {
      logger.info({ jobId: job.id, name: job.name }, 'processing job');
      return { processedAt: new Date().toISOString() };
    },
    { connection, concurrency: 5 },
  );

  worker.on('failed', (job, error) => {
    logger.error({ jobId: job?.id, err: error.message }, 'job failed');
  });

  worker.on('ready', () => {
    logger.info({ queue: QUEUE_NAMES.system }, 'worker ready');
  });

  // Graceful shutdown: finish in-flight jobs instead of abandoning them
  // mid-transaction, which for financial jobs would be unacceptable.
  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down worker');
    await worker.close();
    await connection.quit().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((error: unknown) => {
  console.error('Worker failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
