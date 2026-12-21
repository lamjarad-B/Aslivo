import { isIP } from 'node:net';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

/**
 * The caller's address, as far as it can be trusted.
 *
 * Reads `request.ip`, which Fastify resolves according to the configured
 * trusted proxies — see `API_TRUSTED_PROXIES`. It is deliberately the only way
 * this codebase obtains a client address: reading `X-Forwarded-For` directly at
 * a call site would bypass that configuration and take a header the client
 * writes, which is how per-IP budgets quietly stop counting anything.
 *
 * Falls back to a constant when there is no socket address at all — some test
 * transports have none. A shared bucket is the safe direction: it throttles
 * more than intended rather than less.
 */
export const UNKNOWN_CLIENT_IP = 'unknown';

/**
 * Headers the render tier uses to say who it is acting for.
 *
 * The traveller site renders catalogue pages **on the server**, so every one of
 * its API calls arrives from one address — the web container's. Left alone,
 * every visitor in the world would share a single per-address budget, and the
 * site would rate-limit itself the moment more than one person browsed at once.
 *
 * So the renderer identifies itself with a shared secret and states the visitor
 * it is rendering for. The secret matters: without it the visitor header is
 * just something a caller writes, and any client could reset its own budget by
 * inventing an address per request — which is precisely the failure the hop
 * count above exists to prevent.
 */
export const INTERNAL_CALLER_HEADER = 'x-internal-token';
export const FORWARDED_VISITOR_HEADER = 'x-visitor-ip';

export const ClientIp = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    const socketIp = request.ip || UNKNOWN_CLIENT_IP;
    const expected = process.env['INTERNAL_API_TOKEN'];

    // No secret configured means no trusted renderer. The socket address is the
    // answer, and the header is ignored — an unset variable must never widen
    // what is believed.
    if (!expected) return socketIp;

    const presented = request.headers[INTERNAL_CALLER_HEADER];
    if (typeof presented !== 'string' || presented !== expected) return socketIp;

    const visitor = request.headers[FORWARDED_VISITOR_HEADER];

    // A trusted renderer that names nobody is still the renderer. Falling back
    // to its own address means its calls share one bucket, which throttles more
    // than intended rather than less.
    return typeof visitor === 'string' && isIP(visitor) > 0 ? visitor : socketIp;
  },
);
