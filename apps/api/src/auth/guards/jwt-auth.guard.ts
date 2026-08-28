import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import type { AccessTokenClaims } from '@aslivo/contracts';
import { ApiException } from '../../common/api-exception';
import { TokenService } from '../token.service';
import { SessionRevocationService } from '../session-revocation.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/** The authenticated principal, attached to the request after verification. */
export interface AuthenticatedRequest extends FastifyRequest {
  principal?: AccessTokenClaims;
}

/**
 * Registered globally, so every route is authenticated **unless** explicitly
 * marked public.
 *
 * The inverse — opt-in protection — fails silently: a new endpoint added
 * without the decorator would be open, and nothing would report it.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly revocations: SessionRevocationService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(request.headers.authorization);

    if (!token) {
      throw new ApiException('UNAUTHENTICATED', 'Authentication is required');
    }

    const claims = await this.tokens.verifyAccessToken(token);

    if (!claims) {
      throw new ApiException('UNAUTHENTICATED', 'The session is invalid or has expired');
    }

    // A valid signature is not enough. A principal suspended two minutes ago
    // still holds a token that verifies for another thirteen, and an operator
    // suspended for cause must stop checking travellers in immediately.
    if (await this.revocations.isRevoked(claims.sub)) {
      throw new ApiException('UNAUTHENTICATED', 'The session is invalid or has expired');
    }

    request.principal = claims;
    return true;
  }
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;

  const [scheme, value] = header.split(' ');
  // Case-insensitive scheme, per RFC 7235.
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !value) return null;

  return value;
}
