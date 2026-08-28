import { pino, type Logger, type LoggerOptions } from 'pino';
import { REDACTED_PATHS, REDACTION_PLACEHOLDER } from './redaction.js';

export type { Logger };

export interface LoggerConfig {
  /** Service name, attached to every line so multi-service logs stay sortable. */
  service: string;
  level?: string;
  environment?: string;
  /** Pretty output is for humans only; production always emits structured JSON. */
  pretty?: boolean;
}

export function createLogger(config: LoggerConfig): Logger {
  const { service, level = 'info', environment = 'development', pretty = false } = config;

  const options: LoggerOptions = {
    level,
    base: { service, env: environment },
    redact: {
      paths: [...REDACTED_PATHS],
      censor: REDACTION_PLACEHOLDER,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      // Emit the level as a word rather than a number: log aggregators and
      // humans both read `"level":"error"` more reliably than `"level":50`.
      level: (label) => ({ level: label }),
    },
  };

  if (pretty) {
    try {
      return pino({
        ...options,
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' },
        },
      });
    } catch {
      // pino-pretty is a development-only dependency and is pruned from
      // production images. Falling back to JSON is strictly better than
      // refusing to start: readable logs are a convenience, logs are not.
      const logger = pino(options);
      logger.warn('pino-pretty unavailable — falling back to structured JSON output');
      return logger;
    }
  }

  return pino(options);
}
