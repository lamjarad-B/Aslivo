import type { PaymentProvider } from './payment-provider';

/**
 * Which adapter settles what.
 *
 * The funnel accepts three methods and they are settled by three different
 * companies: a Moroccan card goes to CMI, an international one to whichever
 * gateway is chosen, a wallet to its own operator. A single injected
 * `PAYMENT_PROVIDER` could only ever be one of them, which was fine while the
 * simulator stood in for all three and stops being fine the moment one is real.
 *
 * Two lookups, because there are two directions.
 *
 * **By method**, on the way out: the traveller picked how to pay, and that
 * decides who takes the money.
 *
 * **By name**, on the way back: a webhook arrives on `/payments/webhooks/cmi`
 * and must be verified with *CMI's* secret. Verifying it against another
 * provider's key rejects a genuine callback — a paid booking that never
 * confirms, which is the worst failure this system has, because the traveller
 * has been charged and holds nothing.
 */

export type PaymentMethodKey = 'CARD_MA' | 'CARD_INTL' | 'WALLET_MA';

/** The `payment_provider` enum values, which are also the webhook path names. */
export type PaymentProviderName = 'CMI' | 'INTL_GATEWAY' | 'WALLET_MA';

export const PROVIDER_FOR_METHOD: Record<PaymentMethodKey, PaymentProviderName> = {
  CARD_MA: 'CMI',
  CARD_INTL: 'INTL_GATEWAY',
  WALLET_MA: 'WALLET_MA',
};

export class PaymentProviderRegistry {
  constructor(private readonly adapters: Partial<Record<PaymentProviderName, PaymentProvider>>) {}

  /** The provider that will take the money for this method. */
  get available(): boolean {
    return Object.values(this.adapters).some(Boolean);
  }
  forMethod(method: PaymentMethodKey): PaymentProvider {
    const provider = this.adapters[PROVIDER_FOR_METHOD[method]];
    if (!provider) throw new Error('Paiement en ligne indisponible');
    return provider;
  }

  providerNameFor(method: PaymentMethodKey): PaymentProviderName {
    return PROVIDER_FOR_METHOD[method];
  }

  /**
   * The provider a stored payment was created with.
   *
   * A refund has to go back through the company that took the money. Reading
   * the name off the payment row rather than re-deriving it from the method
   * means a payment created before a provider was switched still refunds
   * through the one that actually holds it.
   */
  byName(name: string): PaymentProvider | null {
    return this.adapters[name as PaymentProviderName] ?? null;
  }

  /**
   * The provider a webhook path names, or null.
   *
   * Null rather than a default. Falling back to one adapter would verify a
   * CMI callback with the gateway's secret: the signature fails, the payload
   * is filed as forged, and a real payment is never confirmed — a failure that
   * looks like an attack and is actually a routing bug.
   */
  byWebhookPath(segment: string): { name: PaymentProviderName; provider: PaymentProvider } | null {
    const paths: Record<string, PaymentProviderName> = {
      cmi: 'CMI',
      intl: 'INTL_GATEWAY',
      wallet: 'WALLET_MA',
    };

    const name = paths[segment.toLowerCase()];
    if (!name) return null;

    const provider = this.byName(name);
    return provider ? { name, provider } : null;
  }
}

export const PAYMENT_PROVIDER_REGISTRY = Symbol('PAYMENT_PROVIDER_REGISTRY');
