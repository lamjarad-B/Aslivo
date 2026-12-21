import { HttpException } from '@nestjs/common';
import { ERROR_STATUS, type ErrorCode, type FieldError } from '@aslivo/contracts';

/**
 * The only exception type the application throws deliberately.
 *
 * Carrying the error code rather than a bare status means the HTTP mapping is
 * decided once, in the contracts package, and cannot drift between endpoints.
 */
export class ApiException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly fields?: FieldError[],
  ) {
    super(message, ERROR_STATUS[code]);
  }

  static notFound(resource: string): ApiException {
    // The message never says *why* a lookup failed: distinguishing "does not
    // exist" from "not yours" would leak the existence of other tenants' data.
    return new ApiException('NOT_FOUND', `${resource} not found`);
  }

  static forbidden(): ApiException {
    return new ApiException('FORBIDDEN', 'You do not have access to this resource');
  }

  /**
   * Deliberately vague, and identical for every cause.
   *
   * A sign-in failure that distinguishes "no such account" from "wrong code"
   * hands an attacker a way to enumerate registered phone numbers, which is the
   * target list for every subsequent attempt.
   */
  static unauthorized(message = 'Connexion requise'): ApiException {
    return new ApiException('UNAUTHENTICATED', message);
  }

  static conflict(message: string): ApiException {
    return new ApiException('CONFLICT', message);
  }

  static capacityUnavailable(): ApiException {
    return new ApiException('CAPACITY_UNAVAILABLE', 'Pas assez de places pour ce départ.');
  }

  static validation(fields: FieldError[]): ApiException {
    return new ApiException(
      'VALIDATION_FAILED',
      fields[0]?.message ?? 'Vérifiez les champs du formulaire.',
      fields,
    );
  }
}
