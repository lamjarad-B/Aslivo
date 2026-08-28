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
      dependencies: { redis: 'down' },
    });
    const reply = fakeReply();

    const result = await controller.ready(reply as never);

    expect(result.ready).toBe(false);
    expect(reply.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });
});
