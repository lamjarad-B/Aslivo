import { describe, expect, it } from 'vitest';
import { FakePaymentProvider } from './fake-payment-provider';
import { describePaymentProviderContract } from './payment-provider.contract';

/**
 * The simulator, held to the shared adapter contract plus the properties only
 * it has.
 *
 * The contract suite lives in `payment-provider-contract.ts` and is called
 * rather than duplicated, so a real CMI or gateway adapter is held to exactly
 * the same properties by one call — not by someone rereading this file and
 * reimplementing whichever subset they noticed.
 */

const SECRET = 'test-webhook-secret';

function provider(): FakePaymentProvider {
  return new FakePaymentProvider(SECRET, 'test');
}

describePaymentProviderContract({
  name: 'FakePaymentProvider',
  create: provider,
  createWithOtherSecret: () => new FakePaymentProvider('a-different-secret', 'test'),
  sign: (gateway, body) => (gateway as FakePaymentProvider).signPayload(body),
  captureEvent: ({ eventId, paymentRef, amountCents }) => ({
    id: eventId,
    type: 'payment.captured',
    paymentRef,
    amountCents,
  }),
});

describe('safety rails', () => {
  it('refuses to run in production', () => {
    // It settles nothing and confirms everything; in production that is a way
    // to hand out free bookings.
    expect(() => new FakePaymentProvider(SECRET, 'production')).toThrow(/never run in production/i);
  });
});

describe('simulator specifics', () => {
  it('creates an intent requiring customer action, returning to the caller’s URL', async () => {
    const intent = await provider().createIntent({
      orderId: 'order-1',
      amountCents: 62_000,
      currency: 'MAD',
      idempotencyKey: 'idem-1',
      returnUrl: 'https://aslivo.example/fr/retour/',
    });

    expect(intent.status).toBe('REQUIRES_ACTION');
    expect(intent.ref).toMatch(/^fake_/);
    expect(intent.redirectUrl).toContain('https://aslivo.example/fr/retour/');
  });

  it('signs the raw bytes, not a re-serialised object', () => {
    // JSON round-tripping changes key order and whitespace, and the signature
    // then never matches — a real and easily-missed integration failure.
    const gateway = provider();
    const original = Buffer.from('{"id":"evt_1","type":"payment.captured"}');
    const reordered = Buffer.from('{"type":"payment.captured","id":"evt_1"}');

    expect(gateway.verifyWebhook(reordered, gateway.signPayload(original))).toBe(false);
  });
});

describe('webhook parsing', () => {
  it.each([
    ['payment.authorized', 'PAYMENT_AUTHORIZED'],
    ['payment.captured', 'PAYMENT_CAPTURED'],
    ['payment.failed', 'PAYMENT_FAILED'],
    ['payment.refunded', 'PAYMENT_REFUNDED'],
  ])('maps %s to %s', (raw, expected) => {
    const event = provider().parseWebhook({
      id: 'evt_1',
      type: raw,
      paymentRef: 'fake_1',
      amountCents: 62_000,
    });

    expect(event.type).toBe(expected);
  });

  it('reports an unrecognised event as UNKNOWN rather than guessing', () => {
    // Acting on a misread event moves money for the wrong reason. It is stored
    // and ignored, and someone looks at it.
    expect(provider().parseWebhook({ id: 'evt_1', type: 'payment.disputed' }).type).toBe('UNKNOWN');
  });

  it('carries the event id, which is the deduplication key', () => {
    // Providers redeliver; without the id the same capture is processed twice.
    expect(provider().parseWebhook({ id: 'evt_42', type: 'payment.captured' }).eventId).toBe(
      'evt_42',
    );
  });

  it('does not throw on a malformed payload', () => {
    expect(() => provider().parseWebhook({})).not.toThrow();
    expect(() => provider().parseWebhook(null)).not.toThrow();
  });
});
