import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_CODES, type ApiError, type ErrorCode, type FieldError } from '@aslivo/contracts';
import { ApiException } from './api-exception';

/**
 * Turns every failure into the single documented error shape.
 *
 * Two rules drive the design:
 *
 *   - **Nothing internal escapes.** Stack traces, SQL fragments and driver
 *     messages stay in the logs. An error body is read by an attacker as
 *     readily as by a developer, and a leaked constraint name describes the
 *     schema for free.
 *   - **Every response is traceable.** The correlation id is returned to the
 *     caller, so a support request maps to exactly one log entry without
 *     needing the customer to reproduce anything.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();

    const correlationId = String(request.id ?? 'unknown');
    const { status, code, message, fields } = this.classify(exception);

    // Server-side faults are unexpected by definition and get the full detail;
    // client errors are routine and would otherwise flood the logs.
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        {
          correlationId,
          code,
          method: request.method,
          url: request.url,
          err: exception instanceof Error ? exception.stack : String(exception),
        },
        'Unhandled error',
      );
    } else {
      this.logger.debug({ correlationId, code, status }, 'Request rejected');
    }

    const body: ApiError = {
      error: {
        code,
        message,
        ...(fields ? { fields } : {}),
        correlationId,
      },
    };

    void reply.status(status).send(body);
  }

  private classify(exception: unknown): {
    status: number;
    code: ErrorCode;
    message: string;
    fields?: FieldError[];
  } {
    if (exception instanceof ApiException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        fields: exception.fields,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return {
        status,
        code: this.codeForStatus(status),
        message: exception.message,
      };
    }

    // Anything else is a bug. The caller gets a generic message and the
    // correlation id; the detail is in the log line written above.
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ERROR_CODES.INTERNAL_ERROR,
      message: 'An unexpected error occurred',
    };
  }

  private codeForStatus(status: number): ErrorCode {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return ERROR_CODES.VALIDATION_FAILED;
      case HttpStatus.UNAUTHORIZED:
        return ERROR_CODES.UNAUTHENTICATED;
      case HttpStatus.FORBIDDEN:
        return ERROR_CODES.FORBIDDEN;
      case HttpStatus.NOT_FOUND:
        return ERROR_CODES.NOT_FOUND;
      case HttpStatus.CONFLICT:
        return ERROR_CODES.CONFLICT;
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return ERROR_CODES.VALIDATION_FAILED;
      case HttpStatus.TOO_MANY_REQUESTS:
        return ERROR_CODES.RATE_LIMITED;
      case HttpStatus.SERVICE_UNAVAILABLE:
        return ERROR_CODES.SERVICE_UNAVAILABLE;
      default:
        return ERROR_CODES.INTERNAL_ERROR;
    }
  }
}
