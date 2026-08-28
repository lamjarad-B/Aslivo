import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export type DependencyStatus = 'up' | 'down';

export interface ReadinessReport {
  ready: boolean;
  dependencies: Record<string, DependencyStatus>;
}

/**
 * Liveness answers "is the process alive"; readiness answers "can it serve
 * traffic". Conflating them causes orchestrators to restart a healthy process
 * whose dependency is merely briefly unavailable.
 */
@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor() {
    const url = process.env['REDIS_URL'] ?? 'redis://localhost:6379';

    this.redis = new Redis(url, {
      // A health check must fail fast rather than hold the request open.
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      lazyConnect: true,
      enableOfflineQueue: false,
    });

    // Without a listener, ioredis emits an unhandled 'error' event and crashes
    // the process when Redis is momentarily unreachable.
    this.redis.on('error', () => undefined);
  }

  async checkReadiness(): Promise<ReadinessReport> {
    const redisStatus = await this.pingRedis();

    return {
      ready: redisStatus === 'up',
      dependencies: { redis: redisStatus },
    };
  }

  private async pingRedis(): Promise<DependencyStatus> {
    try {
      if (this.redis.status !== 'ready') {
        await this.redis.connect();
      }
      const reply = await this.redis.ping();
      return reply === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
