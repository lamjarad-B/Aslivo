import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AdminRole, PrincipalType } from '@aslivo/contracts';
import { ApiException } from '../../common/api-exception';
import { ADMIN_ROLES_KEY, PRINCIPAL_TYPES_KEY } from '../decorators/roles.decorator';
import type { AuthenticatedRequest } from './jwt-auth.guard';

/**
 * Enforces principal type and, for internal routes, role.
 *
 * Runs after JwtAuthGuard, so the principal is already verified. This layer
 * only answers "is this identity allowed on this route" — never "is this
 * identity real".
 *
 * Ownership of a specific resource is a separate concern, checked in the
 * handler against the resource itself. A role check alone would let one
 * operator read another operator's bookings.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowedTypes = this.reflector.getAllAndOverride<PrincipalType[]>(PRINCIPAL_TYPES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const allowedRoles = this.reflector.getAllAndOverride<AdminRole[]>(ADMIN_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // No constraint declared: authentication alone is the requirement.
    if (!allowedTypes && !allowedRoles) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = request.principal;

    if (!principal) {
      throw new ApiException('UNAUTHENTICATED', 'Authentication is required');
    }

    if (allowedTypes && !allowedTypes.includes(principal.typ)) {
      throw ApiException.forbidden();
    }

    if (allowedRoles) {
      // A role constraint is meaningless outside an internal account, so an
      // operator token reaching here is refused rather than silently allowed.
      if (principal.typ !== 'ADMIN' || !principal.role) {
        throw ApiException.forbidden();
      }

      if (!allowedRoles.includes(principal.role)) {
        throw ApiException.forbidden();
      }
    }

    return true;
  }
}
