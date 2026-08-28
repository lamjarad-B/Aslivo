import { SetMetadata } from '@nestjs/common';
import type { AdminRole, PrincipalType } from '@aslivo/contracts';

export const PRINCIPAL_TYPES_KEY = 'auth:principalTypes';
export const ADMIN_ROLES_KEY = 'auth:adminRoles';

/**
 * Restricts a route to one or more principal types.
 *
 * Type separation matters more than role separation here: an operator token
 * must never reach a back-office route, whatever roles it might claim.
 */
export const AllowPrincipals = (...types: PrincipalType[]) =>
  SetMetadata(PRINCIPAL_TYPES_KEY, types);

/** Restricts an admin route to specific internal roles. */
export const RequireRoles = (...roles: AdminRole[]) => SetMetadata(ADMIN_ROLES_KEY, roles);
