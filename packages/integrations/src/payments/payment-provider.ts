/**
 * Payment provider abstraction.
 *
 * No provider is hard-wired. CMI takes weeks to instruct and the international
 * gateway is not yet chosen, so the interface is defined now and the adapters
 * follow. Committing to one provider's shape in the domain would make the
 * second one a rewrite.
 *
 * Card data never reaches this application. Tokenisation is entirely the
 * provider's: nothing here accepts a PAN, and no method is offered that could.
 */

export type PaymentIntentStatus = 'REQUIRES_ACTION' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED';

export interface PaymentIntent {
  /** Provider-side reference. */
  ref: string;
  status: PaymentIntentStatus;
  /** Where to send the customer, when the provider needs to take over. */
  redirectUrl?: string;
  /** For an embedded form; never a card number. */
  clientSecret?: string;
}

export interface CreateIntentInput {
  orderId: string;
  amountCents: number;
  currency: string;
  /** Required on every financial creation, so a retry cannot double-charge. */
  idempotencyKey: string;
  returnUrl: string;
}

export interface CaptureResult {
  ref: string;
  capturedCents: number;
  status: 'CAPTURED' | 'FAILED';
}

export interface RefundResult {
  ref: string;
  refundedCents: number;
  status: 'REFUNDED' | 'FAILED';
}

export type PaymentEventType =
  'PAYMENT_AUTHORIZED' | 'PAYMENT_CAPTURED' | 'PAYMENT_FAILED' | 'PAYMENT_REFUNDED' | 'UNKNOWN';

export interface PaymentEvent {
  /** Provider event id — the deduplication key for a replayed delivery. */
  eventId: string;
  type: PaymentEventType;
  paymentRef: string;
  amountCents: number;
  currency: string;
}

export interface PaymentProvider {
  readonly name: string;

  createIntent(input: CreateIntentInput): Promise<PaymentIntent>;
  capture(ref: string): Promise<CaptureResult>;
  /**
   * Returns money to the payer.
   *
   * `idempotencyKey` is the platform's refund id. A refund is retried after a
   * timeout whose outcome is unknown, and a provider that honours the key
   * answers the retry with the first result instead of paying twice.
   */
  refund(ref: string, amountCents: number, idempotencyKey?: string): Promise<RefundResult>;

  /**
   * Verifies a webhook signature over the **raw** body.
   *
   * The raw bytes, never a re-serialised object: JSON round-tripping changes
   * key order and whitespace, and the signature then never matches.
   */
  verifyWebhook(rawBody: Buffer, signature: string): boolean;

  parseWebhook(payload: unknown): PaymentEvent;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
