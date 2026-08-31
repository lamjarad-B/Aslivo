import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { WebhookAlertSink } from './webhook-alert-sink';

/**
 * The properties that decide whether alerting works in an incident, rather
 * than in a demonstration.
 */
describe('webhook alerting (ENF-03)', () => {
  let clock = 0;
  const now = (): number => clock;
  let posted: unknown[];

  beforeEach(() => {
    clock = 1_000_000;
    posted = [];

    vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
      posted.push(JSON.parse(init.body));
      return Promise.resolve(new Response(null, { status: 204 }));
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  const sink = () => new WebhookAlertSink('https://hooks.example/aslivo', 'production', now);

  it('sends a fault', async () => {
    await sink().report({ severity: 'FATAL', title: 'Database unreachable' });

    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      severity: 'FATAL',
      environment: 'production',
      title: 'Database unreachable',
    });
  });

  /**
   * The failure this exists for. A database that stops answering produces one
   * fault per request — hundreds a minute — and sending all of them is a muted
   * channel, which is the same as no alerting reached more expensively.
   */
  it('sends a repeated fault once per window, then reports what it held', async () => {
    const alerter = sink();
    const alert = { severity: 'ERROR' as const, title: 'Database unreachable' };

    for (let i = 0; i < 200; i += 1) await alerter.report(alert);
    expect(posted).toHaveLength(1);

    clock += 6 * 60_000;
    await alerter.report(alert);

    expect(posted).toHaveLength(2);
    // Nothing is silently lost: the next message says how many it stands for.
    expect(posted[1]).toMatchObject({ alsoSuppressed: 199 });
  });

  it('caps distinct faults, because ten failures are one incident', async () => {
    const alerter = sink();

    for (let i = 0; i < 40; i += 1) {
      await alerter.report({ severity: 'ERROR', title: `Fault ${i}` });
    }

    expect(posted).toHaveLength(10);
  });

  /**
   * An alerter that can fail the request it is reporting on turns a handled
   * error into an outage — precisely backwards.
   */
  it('never rejects when the webhook is down', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('ECONNREFUSED')));

    await expect(
      sink().report({ severity: 'FATAL', title: 'Anything' }),
    ).resolves.toBeUndefined();
  });

  it('carries a one-line summary every receiver can render', async () => {
    await sink().report({ severity: 'FATAL', title: 'Redis unreachable' });

    expect(posted[0]).toMatchObject({ text: '[FATAL] production: Redis unreachable' });
  });
});
