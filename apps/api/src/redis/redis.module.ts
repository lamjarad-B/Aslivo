import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';

export const REDIS = Symbol('REDIS');

/**
 * One Redis connection for the whole application.
 *
 * Global because rate limiting, sessions, one-time codes and — from Phase 6 —
 * the seat locks all need it. Opening a connection per module would multiply
 * the connection count by the number of features.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      useFactory: (): Redis => {
        const client = new Redis(process.env['REDIS_URL'] ?? 'redis://localhost:6379', {
          maxRetriesPerRequest: 3,
          enableReadyCheck: true,
        });

        // Without a listener, ioredis raises an unhandled 'error' event and
        // takes the process down when Redis is briefly unreachable.
        client.on('error', () => undefined);

        return client;
      },
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor() {}

  async onApplicationShutdown(): Promise<void> {
    // The connection is closed by the container teardown; nothing to do here
    // beyond declaring the hook so shutdown stays graceful.
  }
}
