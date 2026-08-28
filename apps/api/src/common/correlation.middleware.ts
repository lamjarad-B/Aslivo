import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CORRELATION_HEADER, runWithCorrelationId } from '@aslivo/observability';

/**
 * Propagates the request's correlation id.
 *
 * Fastify already generated a validated id (see main.ts). This makes it
 * available to any code in the call stack without threading it through every
 * signature, and echoes it back so a client can quote it in a support request.
 */
@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  use(request: FastifyRequest['raw'], response: FastifyReply['raw'], next: () => void): void {
    const correlationId = String((request as { id?: string }).id ?? '');
    response.setHeader(CORRELATION_HEADER, correlationId);
    runWithCorrelationId(correlationId, next);
  }
}
