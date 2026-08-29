import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import Redis from 'ioredis';
import { DATABASE, type Db } from '../database/database.module';

export type DependencyStatus = 'up' | 'down';

export interface ReadinessReport {
  ready: boolean;
  dependencies: Record<string, DependencyStatus>;
}

/**
 * Liveness answers "is the process alive"; readiness answers "can it serve
 * traffic". Conflating them causes orchestrators to restart a healthy process
 * whose dependency is merely briefly unavailable.
 *
 * Readiness checks **both** Redis and PostgreSQL. Checking only Redis was a
 * real defect: an API pointed at an unreachable database answered `ready: true`
 * and failed every request that touched a row. An orchestrator keeps routing to
 * a replica that says it is ready, and a deployment with a wrong connection
 * string looks perfectly healthy — which is exactly when a probe is supposed to
 * be the thing that tells you otherwise.
 */
@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    const url = process.env['REDIS_URL'] ?? 'redis://localhost:6379';

    this.redis = new Redis(url, {
      // A health check must fail fast rather than hold the request open.
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      // Connected eagerly, during boot, rather than lazily on first probe.
      //
      // With `lazyConnect` the very first readiness call was the one that had
      // to establish the connection — under the tightest timeout in the system,
      // on the coldest possible container. On a loaded machine that is a
      // two-second budget for a TCP connect, a handshake and a PING, and losing
      // it reports a perfectly healthy Redis as down. Readiness then answers
      // 503 for a dependency that was never unavailable.
      lazyConnect: false,
      // A ping issued while the connection is down rejects immediately instead
      // of queueing until it comes back. That is the fail-fast this needs, and
      // it is why the probe below never has to manage the connection itself.
      enableOfflineQueue: false,
    });

    // Without a listener, ioredis emits an unhandled 'error' event and crashes
    // the process when Redis is momentarily unreachable.
    this.redis.on('error', () => undefined);
  }

  async checkReadiness(): Promise<ReadinessReport> {
    // Both are asked at once. Checking them in sequence would make a slow
    // dependency add its latency to the other's, and a probe that takes four
    // seconds is a probe an orchestrator times out on.
    const [redisStatus, databaseStatus] = await Promise.all([
      this.pingRedis(),
      this.pingDatabase(),
    ]);

    return {
      ready: redisStatus === 'up' && databaseStatus === 'up',
      dependencies: { redis: redisStatus, database: databaseStatus },
    };
  }

  /**
   * A ping, and nothing else.
   *
   * The probe deliberately does not manage the connection. Calling `connect()`
   * when the status is not yet `ready` looks defensive and is a race: two
   * probes arriving together leave the second calling `connect()` on a socket
   * that is already connecting, which throws — and a thrown connect is
   * indistinguishable here from an unreachable Redis, so a healthy dependency
   * gets reported as down. ioredis reconnects on its own; this only has to ask
   * a question and believe the answer.
   */
  private async pingRedis(): Promise<DependencyStatus> {
    try {
      return (await this.redis.ping()) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  /**
   * A real round trip, not a pool inspection.
   *
   * `SELECT 1` proves the credentials work, the database accepts a connection
   * and the pool can hand one out. A pool that reports itself connected while
   * every checkout fails is precisely the state this has to catch.
   */
  private async pingDatabase(): Promise<DependencyStatus> {
    try {
      const rows = await this.db.execute<{ ok: number }>(sql`SELECT 1 AS ok`);
      return rows[0]?.ok === 1 ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
