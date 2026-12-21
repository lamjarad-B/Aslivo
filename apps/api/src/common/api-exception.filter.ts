import { safeErrorMessage, safeErrorStack } from './database-error';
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
import { NoopAlertSink, type AlertSink } from '@aslivo/integrations';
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

  /**
   * Defaulted, so a filter constructed in a test or a script needs nothing.
   * Alerting is an addition to logging here, never a replacement for it.
   */
  constructor(private readonly alerts: AlertSink = new NoopAlertSink()) {}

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
          url: this.routeOf(request),
          err: safeErrorStack(exception),
        },
        'Unhandled error',
      );

      // Told to somebody, not merely recorded (ENF-03). The title is the route
      // and the error class, so a hundred failures of the same endpoint group
      // into one alert rather than a hundred — deduplication depends entirely
      // on this being stable, which is why the URL is not in it.
      void this.alerts.report({
        severity: 'ERROR',
        title: `${request.method} ${this.routeOf(request)} — ${
          exception instanceof Error ? exception.name : 'unknown'
        }`,
        // The message, never the stack and never the body: an alert is read on
        // a phone, and the detail is already in the log this correlates to.
        detail: safeErrorMessage(exception),
        context: { correlationId, code, status },
      });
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

  /**
   * The route pattern, not the URL.
   *
   * `/api/v1/catalog/experiences/riad-lunch` and the next slug are the same
   * fault; grouping on the raw path would make every one of them a distinct
   * alert, which is how a deduplicating alerter stops deduplicating.
   */
  private routeOf(request: FastifyRequest): string {
    const route = (request as FastifyRequest & { routeOptions?: { url?: string } }).routeOptions;
    const path = request.url.split('?')[0] ?? 'unknown';
    // A long opaque segment is an identifier, not a route.
    return route?.url ?? path.replace(/\/[^/]{16,}/g, '/:id');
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
