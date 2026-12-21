/**
 * Queue registry. Every asynchronous job in the platform is declared here so
 * the set of background work stays visible in one place.
 */
export const QUEUE_NAMES = {
  /** Releases seats held by abandoned checkouts. */
  inventory: 'inventory',
  /** Licence and insurance expiry sweep — acceptance criteria 7 and 8. */
  compliance: 'compliance',
  /** Departure reminders and any other outbound message. */
  notifications: 'notifications',
  /** Voucher PDF rendering, kept off the request path. */
  documents: 'documents',
  /**
   * Responsive image renditions.
   *
   * Its own queue rather than sharing `documents`, because the two have
   * opposite urgencies and the worker runs one job at a time per queue.
   * Encoding five widths in two formats takes seconds of CPU; a voucher is
   * what a traveller who has just paid is waiting for. Sharing a queue would
   * put the second behind the first.
   */
  media: 'media',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const JOB_NAMES = {
  releaseExpiredHolds: 'release-expired-holds',
  complianceSweep: 'compliance-sweep',
  departureReminders: 'departure-reminders',
  renderVoucherPdf: 'render-voucher-pdf',
  prearrivalMessages: 'prearrival-messages',
  prearrivalPurge: 'prearrival-purge',
  cashReconciliation: 'cash-reconciliation',
  generateMediaVariants: 'generate-media-variants',
  unscannedSweep: 'unscanned-sweep',
} as const;

/**
 * Shared defaults. Retries use exponential backoff so a transient dependency
 * failure does not turn into a thundering herd, and completed jobs are trimmed
 * so Redis memory stays bounded.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 60000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
} as const;

/**
 * Recurring work, and why each runs when it does.
 *
 * Every schedule carries an explicit job id. BullMQ keys repeatable jobs by it,
 * so changing an interval replaces the schedule instead of leaving the old one
 * running beside the new — which is how a job silently ends up firing twice.
 */
export const SCHEDULES = [
  {
    queue: QUEUE_NAMES.inventory,
    name: JOB_NAMES.releaseExpiredHolds,
    jobId: 'inventory:release-expired-holds',
    // Every minute. A seat held by someone who closed their browser should come
    // back while the next visitor is still looking at the page, not at the end
    // of the day — and the reaper is a cheap indexed delete.
    pattern: '* * * * *',
  },
  {
    queue: QUEUE_NAMES.notifications,
    name: JOB_NAMES.departureReminders,
    jobId: 'notifications:departure-reminders',
    // Every fifteen minutes. The J-0 reminder targets three hours before
    // departure; a quarter-hour of drift is invisible to a traveller, and
    // sweeping more often buys nothing.
    pattern: '*/15 * * * *',
  },
  {
    queue: QUEUE_NAMES.compliance,
    name: JOB_NAMES.complianceSweep,
    jobId: 'compliance:daily-sweep',
    // 03:15 Africa/Casablanca. Expiry is a date, not an instant, so it only
    // needs checking once a day — and running it in the quiet hours keeps a
    // sweep that unpublishes experiences away from peak booking traffic.
    pattern: '15 3 * * *',
    timezone: 'Africa/Casablanca',
  },
  {
    queue: QUEUE_NAMES.notifications,
    name: JOB_NAMES.prearrivalMessages,
    jobId: 'notifications:prearrival-messages',
    // 09:00 Africa/Casablanca. A message about a trip five days out is read in
    // the morning; sending it at three would tell the recipient more about our
    // cron than about their stay.
    pattern: '0 9 * * *',
    timezone: 'Africa/Casablanca',
  },
  {
    queue: QUEUE_NAMES.compliance,
    name: JOB_NAMES.prearrivalPurge,
    jobId: 'compliance:prearrival-purge',
    // 03:30, right after the compliance sweep. Deleting personal data is not
    // something to run only when somebody remembers.
    pattern: '30 3 * * *',
    timezone: 'Africa/Casablanca',
  },
  {
    queue: QUEUE_NAMES.compliance,
    name: JOB_NAMES.cashReconciliation,
    jobId: 'compliance:cash-reconciliation',
    // 04:00 Africa/Casablanca, after the day's last departures have been
    // scanned and their guides have got back to signal. Running it in the
    // evening would raise every departure still out on the road.
    pattern: '0 4 * * *',
    timezone: 'Africa/Casablanca',
  },
  {
    queue: QUEUE_NAMES.inventory,
    name: JOB_NAMES.unscannedSweep,
    jobId: 'inventory:unscanned-sweep',
    // 07:00 Africa/Casablanca, once the night's sweeps are done and someone is
    // at a desk to pick up the phone to the operators it names.
    pattern: '0 7 * * *',
    timezone: 'Africa/Casablanca',
  },
] as const;
