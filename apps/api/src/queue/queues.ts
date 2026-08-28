/**
 * Queue registry. Every asynchronous job in the platform is declared here so
 * the set of background work stays visible in one place.
 *
 * Phase 1 defines only the plumbing. Real jobs arrive with their phases:
 *   - hold expiry reaper (Phase 6)
 *   - compliance expiry checks (Phase 4)
 *   - notifications and PDF generation (Phase 10)
 *   - daily financial reconciliation (Phase 13)
 */
export const QUEUE_NAMES = {
  /** Smoke queue proving the worker plumbing end to end. Removed in Phase 4. */
  system: 'system',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/**
 * Shared defaults. Retries use exponential backoff so a transient dependency
 * failure does not turn into a thundering herd, and completed jobs are trimmed
 * so Redis memory stays bounded.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 1000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
} as const;
