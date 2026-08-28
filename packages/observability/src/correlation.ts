import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface RequestContext {
  /** Follows a single request across API, workers and logs. */
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const CORRELATION_HEADER = 'x-correlation-id';

export function runWithCorrelationId<T>(correlationId: string, callback: () => T): T {
  return storage.run({ correlationId }, callback);
}

export function getCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

/**
 * Accepts an inbound correlation id only if it looks like one we issued.
 * An unvalidated header would let a caller inject arbitrary content into
 * every log line of the request — a log-forging vector.
 */
const CORRELATION_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export function resolveCorrelationId(inbound: unknown): string {
  if (typeof inbound === 'string' && CORRELATION_ID_PATTERN.test(inbound)) {
    return inbound;
  }
  return randomUUID();
}
