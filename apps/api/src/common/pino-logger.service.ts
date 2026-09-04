import type { LoggerService } from '@nestjs/common';
import type { Logger as PinoLogger } from '@aslivo/observability';

/**
 * Nest's logging, routed into pino.
 *
 * `main.ts` builds a pino logger — structured JSON, a service and environment
 * on every line, and the redaction list from `@aslivo/observability` — and then
 * used it for four calls of its own. Every `new Logger(SomeService)` in the
 * application went to Nest's default ConsoleLogger instead, so none of that
 * reached the logs the platform actually runs on.
 *
 * Two consequences, and the second is the one that matters.
 *
 * The services here all call the logger the way pino is called, fields first:
 * `log({ orderId }, 'Order created')`. ConsoleLogger reads its *last* string
 * argument as the context, so it printed the object as the message and put
 * "Order created" where the class name belongs — the text was unsearchable and
 * the service unfilterable.
 *
 * And redaction is configured on the pino instance, deliberately at the logger
 * rather than at each call site "because a single forgotten call site is enough
 * to leak". A logger that is never installed cannot redact anything. Nothing
 * secret is passed today — the call sites log ids, not values — but the control
 * was not in the path to catch the day one does.
 *
 * The adapter is what lets both calling conventions coexist: the application's
 * pino-shaped calls pass straight through, and Nest's own
 * `(message, ...context)` internals become a message with its context as a
 * field.
 */
export class PinoLoggerService implements LoggerService {
  constructor(private readonly logger: PinoLogger) {}

  log(message: unknown, ...params: unknown[]): void {
    this.write('info', message, params);
  }

  error(message: unknown, ...params: unknown[]): void {
    this.write('error', message, params);
  }

  warn(message: unknown, ...params: unknown[]): void {
    this.write('warn', message, params);
  }

  debug(message: unknown, ...params: unknown[]): void {
    this.write('debug', message, params);
  }

  verbose(message: unknown, ...params: unknown[]): void {
    this.write('trace', message, params);
  }

  fatal(message: unknown, ...params: unknown[]): void {
    this.write('fatal', message, params);
  }

  private write(
    level: 'info' | 'error' | 'warn' | 'debug' | 'trace' | 'fatal',
    message: unknown,
    params: unknown[],
  ): void {
    // pino's own shape, which is how every service in this application calls
    // it: an object of fields, then the line of text.
    if (typeof message === 'object' && message !== null) {
      const text = params.find((param): param is string => typeof param === 'string');
      this.logger[level](message as Record<string, unknown>, text);
      return;
    }

    // Nest's shape. `log` passes a context; `error` passes a stack and then a
    // context. Both become fields rather than being dropped or concatenated
    // into the message.
    const strings = params.filter((param): param is string => typeof param === 'string');
    const context = strings.length > 0 ? strings[strings.length - 1] : undefined;
    const stack = strings.length > 1 ? strings[0] : undefined;

    this.logger[level](
      { ...(context ? { context } : {}), ...(stack ? { stack } : {}) },
      String(message),
    );
  }
}
