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

  static capacityUnavailable(): ApiException {
    return new ApiException('CAPACITY_UNAVAILABLE', 'Not enough seats remain for this departure');
  }

  static validation(fields: FieldError[]): ApiException {
    return new ApiException('VALIDATION_FAILED', 'The request payload is invalid', fields);
  }
}
