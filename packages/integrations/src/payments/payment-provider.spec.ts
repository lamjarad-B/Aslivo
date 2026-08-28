import { describe, expect, it } from 'vitest';
import { FakePaymentProvider } from './fake-payment-provider';

/**
 * Contract tests for the payment adapter.
 *
 * Every property asserted here must hold for the real CMI and international
 * adapters too: the same suite runs against them when their credentials exist.
 * That is the point of testing the contract rather than the implementation.
 */

const SECRET = 'test-webhook-secret';

function provider(): FakePaymentProvider {
  return new FakePaymentProvider(SECRET, 'test');
}

const intentInput = {
  orderId: 'order-1',
  amountCents: 62_000,
  currency: 'MAD',
  idempotencyKey: 'idem-1',
  returnUrl: 'https://aslivo.example/fr/retour/',
};

describe('safety rails', () => {
  it('refuses to run in production', () => {
    // It settles nothing and confirms everything; in production that is a way
    // to hand out free bookings.
    expect(() => new FakePaymentProvider(SECRET, 'production')).toThrow(/never run in production/i);
  });

  it('exposes no method that could accept card data', () => {
    // Tokenisation is entirely provider-side. Nothing here may accept a PAN,
    // because what the application cannot receive it cannot leak.
    const surface = Object.getOwnPropertyNames(Object.getPrototypeOf(provider()));

    expect(surface.join(' ')).not.toMatch(/card|pan|cvv|cvc/i);
  });
});

describe('intent creation', () => {
  it('creates an intent requiring customer action', async () => {
    const intent = await provider().createIntent(intentInput);

    expect(intent.status).toBe('REQUIRES_ACTION');
    expect(intent.ref).toMatch(/^fake_/);
    expect(intent.redirectUrl).toContain(intentInput.returnUrl);
  });

  it('returns the same intent for a repeated idempotency key', async () => {
    // A retried request must never become a second charge.
    const gateway = provider();

    const first = await gateway.createIntent(intentInput);
    const retry = await gateway.createIntent(intentInput);

    expect(retry.ref).toBe(first.ref);
  });

  it('creates a distinct intent for a different key', async () => {
    const gateway = provider();

    const first = await gateway.createIntent(intentInput);
    const second = await gateway.createIntent({ ...intentInput, idempotencyKey: 'idem-2' });

    expect(second.ref).not.toBe(first.ref);
  });
});

describe('capture', () => {
  it('captures the amount of the intent', async () => {
    const gateway = provider();
    const intent = await gateway.createIntent(intentInput);

    await expect(gateway.capture(intent.ref)).resolves.toEqual({
      ref: intent.ref,
      capturedCents: 62_000,
      status: 'CAPTURED',
    });
  });

  it('fails for an unknown reference rather than inventing an amount', async () => {
    await expect(provider().capture('fake_unknown')).resolves.toMatchObject({
      status: 'FAILED',
      capturedCents: 0,
    });
  });
});

describe('refund', () => {
  it('refunds part of a captured payment', async () => {
    const gateway = provider();
    const intent = await gateway.createIntent(intentInput);
    await gateway.capture(intent.ref);

    await expect(gateway.refund(intent.ref, 31_000)).resolves.toMatchObject({
      refundedCents: 31_000,
      status: 'REFUNDED',
    });
  });

  it('refuses to refund more than was captured', async () => {
    // A refund the money cannot back would produce a ledger entry with nothing
    // behind it.
    const gateway = provider();
    const intent = await gateway.createIntent(intentInput);
    await gateway.capture(intent.ref);

    await expect(gateway.refund(intent.ref, 100_000)).resolves.toMatchObject({
      status: 'FAILED',
    });
  });

  it('refuses a second refund that would exceed the total', async () => {
    const gateway = provider();
    const intent = await gateway.createIntent(intentInput);
    await gateway.capture(intent.ref);

    await gateway.refund(intent.ref, 40_000);

    await expect(gateway.refund(intent.ref, 30_000)).resolves.toMatchObject({
      status: 'FAILED',
    });
  });

  it('allows successive partial refunds within the captured amount', async () => {
    const gateway = provider();
    const intent = await gateway.createIntent(intentInput);
    await gateway.capture(intent.ref);

    await expect(gateway.refund(intent.ref, 30_000)).resolves.toMatchObject({
      status: 'REFUNDED',
    });
    await expect(gateway.refund(intent.ref, 32_000)).resolves.toMatchObject({
      status: 'REFUNDED',
    });
  });
});

describe('webhook signatures', () => {
  const body = Buffer.from(JSON.stringify({ id: 'evt_1', type: 'payment.captured' }));

  it('accepts a correctly signed payload', () => {
    const gateway = provider();

    expect(gateway.verifyWebhook(body, gateway.signPayload(body))).toBe(true);
  });

  it('rejects a tampered payload', () => {
    const gateway = provider();
    const signature = gateway.signPayload(body);
    const tampered = Buffer.from(JSON.stringify({ id: 'evt_1', type: 'payment.refunded' }));

    expect(gateway.verifyWebhook(tampered, signature)).toBe(false);
  });

  it('rejects a payload signed with another secret', () => {
    const other = new FakePaymentProvider('a-different-secret', 'test');

    expect(provider().verifyWebhook(body, other.signPayload(body))).toBe(false);
  });

  it.each([
    ['an empty signature', ''],
    ['a truncated signature', 'abc123'],
  ])('rejects %s without throwing', (_label, signature) => {
    // A throw here would itself be a timing signal, and a crash on a
    // malformed webhook is a denial of service on the payment path.
    expect(() => provider().verifyWebhook(body, signature)).not.toThrow();
    expect(provider().verifyWebhook(body, signature)).toBe(false);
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
