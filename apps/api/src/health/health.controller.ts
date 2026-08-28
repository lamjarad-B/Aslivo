import { Controller, Get, HttpCode, HttpStatus, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { HealthService, type ReadinessReport } from './health.service';
import { Public } from '../auth/decorators/public.decorator';

// Probes are called by the orchestrator, which holds no credentials.
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * Liveness: the process is running and the event loop responds.
   * Must never touch a dependency — a slow database would otherwise cause
   * the orchestrator to kill an otherwise healthy container.
   */
  @Get('live')
  @HttpCode(HttpStatus.OK)
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Readiness: dependencies are reachable, so traffic can be routed here.
   * Returns 503 when not ready, which is what load balancers act on.
   */
  @Get('ready')
  async ready(@Res({ passthrough: true }) reply: FastifyReply): Promise<ReadinessReport> {
    const report = await this.health.checkReadiness();

    if (!report.ready) {
      reply.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return report;
  }
}
