import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

/**
 * The caller's address, as far as it can be trusted.
 *
 * Reads `request.ip`, which Fastify resolves according to the configured proxy
 * hop count — see `API_TRUSTED_PROXY_HOPS`. It is deliberately the only way
 * this codebase obtains a client address: reading `X-Forwarded-For` directly at
 * a call site would bypass that configuration and take a header the client
 * writes, which is how per-IP budgets quietly stop counting anything.
 *
 * Falls back to a constant when there is no socket address at all — some test
 * transports have none. A shared bucket is the safe direction: it throttles
 * more than intended rather than less.
 */
export const UNKNOWN_CLIENT_IP = 'unknown';

export const ClientIp = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    return request.ip || UNKNOWN_CLIENT_IP;
  },
);
