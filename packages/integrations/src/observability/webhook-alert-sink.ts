import type { Alert, AlertSink } from './alert-sink';

/**
 * Alerts to an HTTP endpoint (ENF-03).
 *
 * One POST of JSON to a URL. Slack, Mattermost, Teams, a pager, or a twenty-line
 * script somebody wrote — all of them take this, and none of them needs an
 * account created before the platform can say it is down.
 *
 * Three properties matter more than the transport, and each is a way alerting
 * fails in practice rather than in theory.
 *
 * **It never throws.** An alerter that can fail the request it is reporting on
 * turns a handled error into an outage. Every failure here is swallowed after
 * one line on the console, because the fault is already in the logs and the
 * alert was the redundant copy.
 *
 * **It deduplicates.** A database that stops answering produces one fault per
 * request, which is hundreds a minute. Sent unthrottled that is a thousand
 * identical messages, a muted channel, and an outage nobody sees — the same
 * outcome as no alerting, reached more expensively. The same title is sent once
 * per window, with the suppressed count attached to the next one so nothing is
 * silently lost.
 *
 * **It has a ceiling.** Distinct titles are capped per window too. Ten
 * different faults are an incident, not ten incidents, and a burst of unique
 * messages drowns the one that mattered just as effectively as repeats do.
 */

/** How long the same fault stays deduplicated. */
const DEDUPE_WINDOW_MS = 5 * 60_000;

/** How many distinct faults may be sent in one window before the rest are held. */
const MAX_DISTINCT_PER_WINDOW = 10;

/** A slow webhook must not hold a request open. */
const TIMEOUT_MS = 3_000;

interface Seen {
  firstSentAt: number;
  suppressed: number;
}

export class WebhookAlertSink implements AlertSink {
  private readonly seen = new Map<string, Seen>();
  private windowStartedAt = 0;
  private distinctThisWindow = 0;

  constructor(
    private readonly url: string,
    private readonly environment: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async report(alert: Alert): Promise<void> {
    const decision = this.admit(alert.title);
    if (!decision.send) return;

    const payload = {
      severity: alert.severity,
      environment: this.environment,
      title: alert.title,
      ...(alert.detail ? { detail: alert.detail } : {}),
      ...(alert.context ? { context: alert.context } : {}),
      ...(decision.suppressed > 0 ? { alsoSuppressed: decision.suppressed } : {}),
      // Every receiver renders something different; a plain sentence is the one
      // field all of them show, and it is what a phone notification displays.
      text: `[${alert.severity}] ${this.environment}: ${alert.title}${
        decision.suppressed > 0 ? ` (+${decision.suppressed} identiques)` : ''
      }`,
      sentAt: new Date(this.now()).toISOString(),
    };

    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      this.seen.delete(alert.title);
      this.distinctThisWindow = Math.max(0, this.distinctThisWindow - 1);
      // Console, not the application logger: this module has no logger, and a
      // failure to alert is itself only worth one line — the fault it was about
      // is already recorded by whoever called this.
      console.warn(
        `Alerte non transmise : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Whether this alert goes out, and how many it stands for.
   *
   * Windows are per-title for deduplication and global for the ceiling, because
   * they answer different questions: "have we already said this" and "are we
   * about to become the noise".
   */
  private admit(title: string): { send: boolean; suppressed: number } {
    const now = this.now();

    if (now - this.windowStartedAt >= DEDUPE_WINDOW_MS) {
      this.windowStartedAt = now;
      this.distinctThisWindow = 0;
    }

    const previous = this.seen.get(title);

    if (previous && now - previous.firstSentAt < DEDUPE_WINDOW_MS) {
      previous.suppressed += 1;
      return { send: false, suppressed: 0 };
    }

    // A title coming back after its window carries what was held meanwhile, so
    // the count is visible rather than merely absent.
    const suppressed = previous?.suppressed ?? 0;

    if (this.distinctThisWindow >= MAX_DISTINCT_PER_WINDOW) {
      // Recorded but not sent: it will go out with its count when the window
      // rolls, rather than disappearing.
      this.seen.set(title, { firstSentAt: 0, suppressed: suppressed + 1 });
      return { send: false, suppressed: 0 };
    }

    this.distinctThisWindow += 1;
    this.seen.set(title, { firstSentAt: now, suppressed: 0 });

    // Bounded, so a fault whose title contains something unbounded — a URL, an
    // id — cannot grow this map without limit on the way to alerting about it.
    if (this.seen.size > 500) {
      const oldest = [...this.seen.entries()].sort(
        (a, b) => a[1].firstSentAt - b[1].firstSentAt,
      )[0];
      if (oldest) this.seen.delete(oldest[0]);
    }

    return { send: true, suppressed };
  }
}
