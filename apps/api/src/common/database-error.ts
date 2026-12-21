/**
 * Reading a failed statement without repeating what was in it.
 *
 * Drizzle wraps the driver's error, and the wrapper's message is the whole
 * statement followed by its parameters — the traveller's name, address and
 * telephone number among them. That message must never reach a log, an alert or
 * a stored `last_error`. The driver's own error, one level down, carries the
 * code and the constraint, which is everything a developer needs.
 */

interface DriverError {
  code?: unknown;
  constraint_name?: unknown;
  constraint?: unknown;
  message?: unknown;
}

function driverError(error: unknown): DriverError | null {
  let current: unknown = error;

  // Bounded: a cause chain can be circular, and this runs while reporting a
  // failure, which is no time to hang.
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const code = (current as DriverError).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return current as DriverError;
    current = (current as { cause?: unknown }).cause;
  }

  return null;
}

export const UNIQUE_VIOLATION = '23505';
export const EXCLUSION_VIOLATION = '23P01';

/** The PostgreSQL SQLSTATE, whatever wrapped it, or null when it was not the database. */
export function databaseErrorCode(error: unknown): string | null {
  const found = driverError(error);
  return typeof found?.code === 'string' ? found.code : null;
}

/** Whether a statement broke this constraint. */
export function violates(error: unknown, constraint: string): boolean {
  const found = driverError(error);
  if (!found) return false;

  const name = found.constraint_name ?? found.constraint;
  if (typeof name === 'string') return name === constraint;

  return typeof found.message === 'string' && found.message.includes(constraint);
}

/** A wrapper built by the query builder: its message is the statement and its values. */
function isQueryWrapper(error: Error): boolean {
  return error.message.startsWith('Failed query:') || 'params' in error;
}

/**
 * What may be written down about a failure.
 *
 * SQLSTATE and the constraint name are sufficient for troubleshooting.
 * The driver's message and detail can include customer data.
 */
export function safeErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return typeof error === 'string' ? error : 'Unknown error';

  const driver = driverError(error);
  if (driver) {
    const name = driver.constraint_name ?? driver.constraint;
    return [
      `Database error ${String(driver.code)}`,
      typeof name === 'string' ? `constraint ${name}` : null,
    ]
      .filter(Boolean)
      .join(' — ');
  }

  if (isQueryWrapper(error)) {
    return 'Database query failed';
  }

  return error.message;
}

/** The stack with its first line replaced: the frames are ours, the message may not be. */
export function safeErrorStack(error: unknown): string {
  if (!(error instanceof Error)) return safeErrorMessage(error);

  const frames = (error.stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .join('\n');

  return `${error.name}: ${safeErrorMessage(error)}${frames ? `\n${frames}` : ''}`;
}
