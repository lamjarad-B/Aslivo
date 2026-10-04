import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  CaptureResult,
  CreateIntentInput,
  PaymentEvent,
  PaymentIntent,
  PaymentProvider,
  RefundResult,
} from './payment-provider';

/**
 * Local payment simulator.
 *
 * Behaves like a real provider in the ways that matter for correctness —
 * idempotency, signed webhooks, refusals, partial refunds — so the whole
 * financial cycle can be exercised end to end while the CMI application is
 * being instructed and the international gateway chosen.
 *
 * It is a simulator and says so. Nothing here ever claims a real integration
 * is working: the adapters for actual providers are separate, and the
 * difference must stay visible.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';

  /** Keyed by idempotency key, so a retry returns the original intent. */
  private readonly intents = new Map<string, PaymentIntent>();
  private readonly amounts = new Map<string, number>();
  private readonly refunded = new Map<string, number>();
  private readonly refundsByKey = new Map<string, RefundResult>();

  constructor(
    private readonly webhookSecret: string,
    nodeEnv: string = 'development',
  ) {
    if (nodeEnv === 'production') {
      throw new Error(
        'FakePaymentProvider must never run in production: it settles nothing and confirms everything.',
      );
    }
  }

  createIntent(input: CreateIntentInput): Promise<PaymentIntent> {
    const existing = this.intents.get(input.idempotencyKey);
    if (existing) {
      // A retried request must return the same intent, not a second charge.
      return Promise.resolve(existing);
    }

    const intent: PaymentIntent = {
      ref: `fake_${randomUUID()}`,
      status: 'REQUIRES_ACTION',
      redirectUrl: `${input.returnUrl}?intent=simulated`,
    };

    this.intents.set(input.idempotencyKey, intent);
    this.amounts.set(intent.ref, input.amountCents);

    return Promise.resolve(intent);
  }

  capture(ref: string): Promise<CaptureResult> {
    const amount = this.amounts.get(ref);

    if (amount === undefined) {
      return Promise.resolve({ ref, capturedCents: 0, status: 'FAILED' });
    }

    return Promise.resolve({ ref, capturedCents: amount, status: 'CAPTURED' });
  }

  refund(ref: string, amountCents: number, idempotencyKey?: string): Promise<RefundResult> {
    // A retried refund answers with its first result, as a real provider does.
    const replayed = idempotencyKey ? this.refundsByKey.get(idempotencyKey) : undefined;
    if (replayed) return Promise.resolve(replayed);

    const result = this.refundOnce(ref, amountCents);
    if (idempotencyKey && result.status === 'REFUNDED')
      this.refundsByKey.set(idempotencyKey, result);
    return Promise.resolve(result);
  }

  private refundOnce(ref: string, amountCents: number): RefundResult {
    const captured = this.amounts.get(ref);
    if (captured === undefined) {
      return { ref, refundedCents: 0, status: 'FAILED' };
    }

    const already = this.refunded.get(ref) ?? 0;

    // Refunding more than was captured must fail here rather than produce a
    // ledger entry the money cannot back.
    if (already + amountCents > captured) {
      return { ref, refundedCents: 0, status: 'FAILED' };
    }

    this.refunded.set(ref, already + amountCents);
    return { ref, refundedCents: amountCents, status: 'REFUNDED' };
  }

  /**
   * HMAC-SHA256 over the raw body, compared in constant time.
   *
   * Real providers sign this way, so the local flow exercises the same failure
   * modes: a mismatched signature must be rejected before anything is parsed.
   */
  verifyWebhook(rawBody: Buffer, signature: string): boolean {
    const expected = createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');

    const provided = Buffer.from(signature, 'utf8');
    const computed = Buffer.from(expected, 'utf8');

    // Length is checked first: timingSafeEqual throws on a mismatch, and the
    // throw would itself be a timing signal.
    if (provided.length !== computed.length) return false;

    return timingSafeEqual(provided, computed);
  }

  parseWebhook(payload: unknown): PaymentEvent {
    // A malformed body must never crash the webhook endpoint. Providers retry
    // on a non-2xx response, so a crash here becomes a retry storm on the
    // payment path — and the raw payload has already been stored, so nothing
    // is lost by returning an event that reads as UNKNOWN.
    const body: Record<string, unknown> =
      typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};

    return {
      eventId: String(body['id'] ?? ''),
      type: this.mapType(String(body['type'] ?? '')),
      paymentRef: String(body['paymentRef'] ?? ''),
      amountCents: Number(body['amountCents'] ?? 0),
      currency: String(body['currency'] ?? 'MAD'),
    };
  }

  /** Signs a payload the way the simulator expects, for use in tests. */
  signPayload(rawBody: Buffer): string {
    return createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
  }

  private mapType(raw: string): PaymentEvent['type'] {
    switch (raw) {
      case 'payment.authorized':
        return 'PAYMENT_AUTHORIZED';
      case 'payment.captured':
        return 'PAYMENT_CAPTURED';
      case 'payment.failed':
        return 'PAYMENT_FAILED';
      case 'payment.refunded':
        return 'PAYMENT_REFUNDED';
      default:
        // An unrecognised event is stored and ignored, never guessed at: acting
        // on a misread event moves money for the wrong reason.
        return 'UNKNOWN';
    }
  }
}
