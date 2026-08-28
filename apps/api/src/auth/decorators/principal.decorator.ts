import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AccessTokenClaims } from '@aslivo/contracts';
import type { AuthenticatedRequest } from '../guards/jwt-auth.guard';

/**
 * Injects the verified principal.
 *
 * Handlers read identity from here and never from the request body or a query
 * parameter: an identifier supplied by the client is a claim, not a fact.
 */
export const Principal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AccessTokenClaims => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!request.principal) {
      // Reaching a handler without a principal means the global guard was
      // bypassed — a wiring bug, not a client error.
      throw new Error('No principal on request: the authentication guard did not run');
    }

    return request.principal;
  },
);
