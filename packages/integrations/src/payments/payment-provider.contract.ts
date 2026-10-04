import { describe, expect, it } from 'vitest';
import type { PaymentProvider } from './payment-provider';

/**
 * The suite every payment adapter must pass.
 *
 * Exported as a function rather than written as a spec, so the day CMI or an
 * international gateway is instructed, its adapter is held to exactly these
 * properties by calling this — not by someone rereading the fake's spec and
 * reimplementing a subset of it. That is what "contractual tests" in EF-164's
 * verification column has to mean to be worth anything.
 *
 * Nothing here asserts an implementation detail: no reference prefix, no
 * transport, no internal state. Every case is a property a caller depends on
 * and would be harmed by losing — a retry that double-charges, a refund
 * exceeding a capture, a signature checked over re-serialised JSON.
 *
 * `sign` is how the suite produces a valid signature for a body. A real
 * adapter's is computed by the provider, so its test supplies the provider's
 * own documented algorithm here — which is itself the thing most worth
 * pinning down, since a signature scheme implemented from a misread
 * specification passes every unit test written alongside it.
 */
export function describePaymentProviderContract(config: {
  name: string;
  /** A fresh adapter per case: the suite must not depend on shared state. */
  create: () => PaymentProvider;
  /** A valid signature over `body`, as the provider would compute it. */
  sign: (provider: PaymentProvider, body: Buffer) => string;
  /** An adapter holding a different secret, for the cross-secret case. */
  createWithOtherSecret: () => PaymentProvider;
  /** A payload the adapter parses as a capture of `amountCents`. */
  captureEvent: (input: { eventId: string; paymentRef: string; amountCents: number }) => unknown;
}): void {
  const intentInput = {
    orderId: 'order-1',
    amountCents: 62_000,
    currency: 'MAD',
    idempotencyKey: 'idem-1',
    returnUrl: 'https://aslivo.example/fr/retour/',
  };

  describe(`${config.name} — payment provider contract`, () => {
    describe('card data', () => {
      it('exposes no method that could accept a card number', () => {
        // Tokenisation is entirely provider-side (ENF-08). What the
        // application cannot receive, it cannot leak or have to store.
        const surface = Object.getOwnPropertyNames(Object.getPrototypeOf(config.create()));

        expect(surface.join(' ')).not.toMatch(/card|pan|cvv|cvc/i);
      });
    });

    describe('intent creation', () => {
      it('returns a reference and a status the caller can act on', async () => {
        const intent = await config.create().createIntent(intentInput);

        expect(intent.ref).toBeTruthy();
        expect(['REQUIRES_ACTION', 'AUTHORIZED', 'CAPTURED']).toContain(intent.status);
      });

      it('returns the same intent for a repeated idempotency key', async () => {
        // A traveller whose connection drops as they submit presses the button
        // again. Without this the second press is a second charge.
        const gateway = config.create();

        const first = await gateway.createIntent(intentInput);
        const retry = await gateway.createIntent(intentInput);

        expect(retry.ref).toBe(first.ref);
      });

      it('creates a distinct intent for a different key', async () => {
        const gateway = config.create();

        const first = await gateway.createIntent(intentInput);
        const second = await gateway.createIntent({ ...intentInput, idempotencyKey: 'idem-2' });

        expect(second.ref).not.toBe(first.ref);
      });
    });

    describe('capture', () => {
      it('captures the amount of the intent', async () => {
        const gateway = config.create();
        const intent = await gateway.createIntent(intentInput);

        await expect(gateway.capture(intent.ref)).resolves.toMatchObject({
          capturedCents: 62_000,
          status: 'CAPTURED',
        });
      });

      it('fails for an unknown reference rather than inventing an amount', async () => {
        await expect(config.create().capture('definitely-not-a-reference')).resolves.toMatchObject({
          status: 'FAILED',
          capturedCents: 0,
        });
      });
    });

    describe('refund', () => {
      it('refunds part of a captured payment', async () => {
        const gateway = config.create();
        const intent = await gateway.createIntent(intentInput);
        await gateway.capture(intent.ref);

        await expect(gateway.refund(intent.ref, 31_000)).resolves.toMatchObject({
          refundedCents: 31_000,
          status: 'REFUNDED',
        });
      });

      it('refuses to refund more than was captured', async () => {
        // A refund the money cannot back writes a ledger entry with nothing
        // behind it, into a table that can never be corrected.
        const gateway = config.create();
        const intent = await gateway.createIntent(intentInput);
        await gateway.capture(intent.ref);

        await expect(gateway.refund(intent.ref, 100_000)).resolves.toMatchObject({
          status: 'FAILED',
        });
      });

      it('refuses a second refund that would exceed the total', async () => {
        const gateway = config.create();
        const intent = await gateway.createIntent(intentInput);
        await gateway.capture(intent.ref);

        await gateway.refund(intent.ref, 40_000);

        await expect(gateway.refund(intent.ref, 30_000)).resolves.toMatchObject({
          status: 'FAILED',
        });
      });

      it('allows successive partial refunds within the captured amount', async () => {
        const gateway = config.create();
        const intent = await gateway.createIntent(intentInput);
        await gateway.capture(intent.ref);

        await expect(gateway.refund(intent.ref, 30_000)).resolves.toMatchObject({
          status: 'REFUNDED',
        });
        await expect(gateway.refund(intent.ref, 32_000)).resolves.toMatchObject({
          status: 'REFUNDED',
        });
      });

      it('pays a refund retried under the same key only once', async () => {
        // The platform retries a refund whose answer it never received. Paid
        // twice, the second half comes out of the operator's next payout.
        const gateway = config.create();
        const intent = await gateway.createIntent(intentInput);
        await gateway.capture(intent.ref);

        await gateway.refund(intent.ref, 40_000, 'refund-1');
        await expect(gateway.refund(intent.ref, 40_000, 'refund-1')).resolves.toMatchObject({
          status: 'REFUNDED',
          refundedCents: 40_000,
        });

        // Had the retry been paid, 80 000 would be gone and this would fail.
        await expect(gateway.refund(intent.ref, 22_000)).resolves.toMatchObject({
          status: 'REFUNDED',
        });
      });
    });

    describe('webhook signatures', () => {
      const body = Buffer.from(
        JSON.stringify(
          config.captureEvent({ eventId: 'evt_1', paymentRef: 'ref_1', amountCents: 62_000 }),
        ),
      );

      it('accepts a correctly signed payload', () => {
        const gateway = config.create();

        expect(gateway.verifyWebhook(body, config.sign(gateway, body))).toBe(true);
      });

      it('rejects a tampered payload', () => {
        const gateway = config.create();
        const signature = config.sign(gateway, body);
        const tampered = Buffer.from(
          JSON.stringify(
            config.captureEvent({ eventId: 'evt_1', paymentRef: 'ref_1', amountCents: 620_000 }),
          ),
        );

        expect(gateway.verifyWebhook(tampered, signature)).toBe(false);
      });

      it('rejects a payload signed with another secret', () => {
        const other = config.createWithOtherSecret();

        expect(config.create().verifyWebhook(body, config.sign(other, body))).toBe(false);
      });

      it.each([
        ['an empty signature', ''],
        ['a truncated signature', 'abc123'],
      ])('rejects %s without throwing', (_label, signature) => {
        // A throw is itself a timing signal, and a crash on a malformed
        // webhook takes down the endpoint the provider retries against.
        expect(() => config.create().verifyWebhook(body, signature)).not.toThrow();
        expect(config.create().verifyWebhook(body, signature)).toBe(false);
      });
    });

    describe('webhook parsing', () => {
      it('carries the event id, which is the deduplication key', () => {
        // Providers redeliver by design; without the id the same capture is
        // applied twice, into an append-only ledger.
        const parsed = config
          .create()
          .parseWebhook(
            config.captureEvent({ eventId: 'evt_42', paymentRef: 'ref_1', amountCents: 62_000 }),
          );

        expect(parsed.eventId).toBe('evt_42');
      });

      it('reads a capture as a capture, with its amount', () => {
        const parsed = config
          .create()
          .parseWebhook(
            config.captureEvent({ eventId: 'evt_1', paymentRef: 'ref_9', amountCents: 62_000 }),
          );

        expect(parsed.type).toBe('PAYMENT_CAPTURED');
        expect(parsed.paymentRef).toBe('ref_9');
        expect(parsed.amountCents).toBe(62_000);
      });

      it('does not throw on a malformed payload', () => {
        // This runs on an unauthenticated endpoint, over input nobody controls.
        expect(() => config.create().parseWebhook({})).not.toThrow();
        expect(() => config.create().parseWebhook(null)).not.toThrow();
      });
    });
  });
}
