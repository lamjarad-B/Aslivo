/**
 * Where a fault goes so a person finds out (ENF-03).
 *
 * "Disponibilité en haute saison ≥ 99,7 % — supervision configurée + alertes."
 * 99.7 % over a month is a little over two hours of downtime. Nobody hits that
 * by watching a dashboard: the difference between two hours and two days is
 * entirely whether somebody was told, at four in the morning, without looking.
 *
 * Logs alone are not that. A structured log line is where you look *once you
 * know*; the whole cost of an outage is the interval before anybody knows.
 *
 * An interface rather than an SDK, and deliberately. Sentry is the obvious
 * choice and remains available behind this same interface — it needs an
 * account, a dependency and a data-processing decision about what leaves the
 * country, none of which should be a precondition for a platform being able to
 * tell somebody it is down. The webhook implementation beside this needs
 * nothing but a URL, and every chat tool this company might use accepts one.
 */

export type AlertSeverity = 'FATAL' | 'ERROR';

export interface Alert {
  severity: AlertSeverity;
  /**
   * What went wrong, in a form that groups.
   *
   * Two occurrences of the same fault must produce the same title, or
   * deduplication cannot work and a single failing dependency becomes a
   * thousand messages nobody reads — which is the same outcome as no alerting
   * at all, arrived at more expensively.
   */
  title: string;
  detail?: string;
  /** Never PII. This is read by whoever is on call, on whatever device. */
  context?: Record<string, string | number | boolean | null>;
}

export interface AlertSink {
  /**
   * Reports a fault. Never throws and never rejects.
   *
   * An alerter that can fail the request it was reporting on turns a handled
   * error into an outage, which is precisely backwards.
   */
  report(alert: Alert): Promise<void>;
}

/**
 * The default: alerting is off, and the logs still have everything.
 *
 * Chosen rather than throwing on a missing configuration, because a developer
 * running this on a laptop has no webhook and should not need one — and
 * because an alerting failure must never be the reason an API will not start.
 */
export class NoopAlertSink implements AlertSink {
  async report(): Promise<void> {
    /* Logged by the caller; nothing further to do. */
  }
}
