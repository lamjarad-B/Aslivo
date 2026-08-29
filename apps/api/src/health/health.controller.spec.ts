import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller';
import { HealthService, type ReadinessReport } from './health.service';

function fakeReply() {
  return { status: vi.fn() };
}

async function buildController(report: ReadinessReport) {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      {
        provide: HealthService,
        useValue: { checkReadiness: vi.fn().mockResolvedValue(report) },
      },
    ],
  }).compile();

  return moduleRef.get(HealthController);
}

describe('HealthController', () => {
  it('reports liveness without touching dependencies', async () => {
    const controller = await buildController({ ready: true, dependencies: {} });

    expect(controller.live()).toEqual({ status: 'ok' });
  });

  it('returns the report unchanged when every dependency is up', async () => {
    const controller = await buildController({
      ready: true,
      dependencies: { redis: 'up' },
    });
    const reply = fakeReply();

    const result = await controller.ready(reply as never);

    expect(result.ready).toBe(true);
    expect(reply.status).not.toHaveBeenCalled();
  });

  it('answers 503 when a dependency is down', async () => {
    const controller = await buildController({
      ready: false,
      dependencies: { redis: 'down', database: 'up' },
    });
    const reply = fakeReply();

    const result = await controller.ready(reply as never);

    expect(result.ready).toBe(false);
    expect(reply.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });

  it('answers 503 when the database is unreachable', async () => {
    // The case that was missed: readiness checked only Redis, so an API
    // pointed at an unreachable database reported itself ready and failed every
    // request that touched a row. An orchestrator keeps routing to a replica
    // that says it is ready, and a wrong connection string looks healthy.
    const controller = await buildController({
      ready: false,
      dependencies: { redis: 'up', database: 'down' },
    });
    const reply = fakeReply();

    const result = await controller.ready(reply as never);

    expect(result.ready).toBe(false);
    expect(result.dependencies['database']).toBe('down');
    expect(reply.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });
});

describe('HealthService readiness', () => {
  /** Redis answers, the database does not. */
  function serviceWith(databaseThrows: boolean) {
    const db = {
      execute: vi.fn(() =>
        databaseThrows ? Promise.reject(new Error('unreachable')) : Promise.resolve([{ ok: 1 }]),
      ),
    };

    const service = new HealthService(db as never);

    // Redis is stubbed to answer: the point of these two cases is the database.
    (service as unknown as { redis: unknown }).redis = {
      status: 'ready',
      ping: vi.fn(() => Promise.resolve('PONG')),
      quit: vi.fn(() => Promise.resolve('OK')),
      on: vi.fn(),
    };

    return service;
  }

  it('is ready when both dependencies answer', async () => {
    await expect(serviceWith(false).checkReadiness()).resolves.toEqual({
      ready: true,
      dependencies: { redis: 'up', database: 'up' },
    });
  });

  it('is not ready when the database refuses a round trip', async () => {
    await expect(serviceWith(true).checkReadiness()).resolves.toEqual({
      ready: false,
      dependencies: { redis: 'up', database: 'down' },
    });
  });
});
