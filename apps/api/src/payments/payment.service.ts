import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { StartPayment } from '@aslivo/contracts';
import {
  PAYMENT_PROVIDER_REGISTRY,
  type PaymentEvent,
  type PaymentProviderRegistry,
} from '@aslivo/integrations';
import { loadApiEnv } from '@aslivo/config';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { SettlementService } from './settlement.service';

/**
 * Taking a traveller's money.
 *
 * Card details never reach this application: the provider tokenises, and there
 * is deliberately no method here that could accept a number. What this holds is
 * the record of an attempt, its provider reference, and the rule that a
 * captured payment confirms exactly one order.
 */

export interface PaymentStart {
  paymentId: string;
  status: string;
  /** Where to send the traveller, when the provider takes over. */
  redirectUrl: string | null;
  clientSecret: string | null;
  amountCents: number;
}

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);
  private readonly publicWebUrl: string;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    // The registry, not one adapter: the three methods the funnel accepts are
    // settled by three different companies (EF-163, EF-164), and which one
    // takes the money follows the method the traveller chose.
    @Inject(PAYMENT_PROVIDER_REGISTRY) private readonly providers: PaymentProviderRegistry,
    private readonly settlement: SettlementService,
  ) {
    this.publicWebUrl = loadApiEnv().PUBLIC_WEB_URL;
  }

  async start(orderId: string, input: StartPayment): Promise<PaymentStart> {
    const orders = await this.db.execute<{
      id: string;
      status: string;
      gross_amount_cents: string;
      discount_amount_cents: string;
      held: number;
    }>(sql`
      SELECT o.id, o.status, o.gross_amount_cents, o.discount_amount_cents,
             (SELECT count(*) FROM capacity_holds h
              WHERE h.order_id = o.id AND h.released_at IS NULL) AS held
      FROM orders o WHERE o.id = ${orderId}
    `);

    const order = orders[0];
    if (!order) throw ApiException.notFound('Order');

    if (order.status !== 'PENDING') {
      throw ApiException.conflict('This order is no longer awaiting payment');
    }

    // The seats are gone: the traveller took longer than the hold window. Far
    // better to refuse here than to take the money and discover it during
    // settlement, where the only remedy is a refund.
    if (Number(order.held) === 0) {
      throw ApiException.capacityUnavailable();
    }

    const amountCents = Number(order.gross_amount_cents) - Number(order.discount_amount_cents);

    // A zero total cannot be charged, and pretending otherwise would send the
    // provider an intent it will refuse. A fully discounted order is confirmed
    // directly — the ledger still records the sale and the discount that paid
    // for it.
    if (amountCents === 0) {
      await this.settlement.confirmOrder(orderId);
      return {
        paymentId: 'none',
        status: 'CAPTURED',
        redirectUrl: null,
        clientSecret: null,
        amountCents: 0,
      };
    }

    const existing = await this.db.execute<{
      id: string;
      status: string;
      provider_ref: string | null;
      attempts: string;
    }>(sql`
      SELECT id, status, provider_ref,
             (SELECT count(*) FROM payments WHERE order_id = ${orderId}) AS attempts
      FROM payments
      WHERE order_id = ${orderId} AND status IN ('PENDING', 'AUTHORIZED')
      ORDER BY created_at DESC LIMIT 1
    `);

    // An attempt still in flight is resumed rather than duplicated. A traveller
    // who reloads the payment page must land back on the same intent, not open
    // a second one that could also be captured.
    const inFlight = existing[0];
    const attempt = Number(existing[0]?.attempts ?? 0);

    const idempotencyKey = inFlight ? `${orderId}:${inFlight.id}` : `${orderId}:${attempt}`;

    // `WALLET_MA` (EF-164) settles through the same intent-redirect-callback
    // shape as a card, which is why it needs no separate path through the
    // ledger — only a different company capturing it.
    const intent = await this.providers.forMethod(input.method).createIntent({
      orderId,
      amountCents,
      currency: 'MAD',
      idempotencyKey,
      returnUrl: this.safeReturnUrl(input.returnUrl, orderId),
    });

    if (inFlight) {
      await this.db.execute(sql`
        UPDATE payments SET provider_ref = ${intent.ref}, updated_at = now()
        WHERE id = ${inFlight.id}
      `);

      return {
        paymentId: inFlight.id,
        status: inFlight.status,
        redirectUrl: intent.redirectUrl ?? null,
        clientSecret: intent.clientSecret ?? null,
        amountCents,
      };
    }

    const inserted = await this.db.execute<{ id: string }>(sql`
      INSERT INTO payments (order_id, provider, provider_ref, method, amount_cents,
                            currency, status, idempotency_key)
      VALUES (${orderId}, ${this.providers.providerNameFor(input.method)}::payment_provider,
              ${intent.ref},
              ${input.method}::payment_method, ${amountCents}, 'MAD', 'PENDING',
              ${idempotencyKey})
      RETURNING id
    `);

    const payment = inserted[0]!;

    await this.db.execute(sql`
      UPDATE orders SET payment_method = ${input.method}::payment_method, updated_at = now()
      WHERE id = ${orderId}
    `);

    this.logger.log({ orderId, paymentId: payment.id, amountCents }, 'Payment intent created');

    return {
      paymentId: payment.id,
      status: 'PENDING',
      redirectUrl: intent.redirectUrl ?? null,
      clientSecret: intent.clientSecret ?? null,
      amountCents,
    };
  }

  /**
   * Records a provider event and acts on it.
   *
   * The raw payload has already been stored by the controller before this runs,
   * so a failure here loses nothing: the evidence survives and the event can be
   * replayed. That ordering is the reason the two are separate steps.
   */
  async apply(event: PaymentEvent): Promise<{ handled: boolean }> {
    if (event.type === 'UNKNOWN' || !event.paymentRef) {
      // Stored and ignored, never guessed at. Acting on a misread event moves
      // money for the wrong reason, and the payload is on file either way.
      this.logger.warn({ type: event.type }, 'Unrecognised payment event ignored');
      return { handled: false };
    }

    const rows = await this.db.execute<{
      id: string;
      order_id: string;
      status: string;
      method: string;
      amount_cents: string;
    }>(sql`
      SELECT id, order_id, status, method::text AS method, amount_cents
      FROM payments WHERE provider_ref = ${event.paymentRef}
    `);

    const payment = rows[0];

    if (!payment) {
      this.logger.warn({ paymentRef: event.paymentRef }, 'Event for an unknown payment');
      return { handled: false };
    }

    switch (event.type) {
      case 'PAYMENT_AUTHORIZED':
        await this.setStatus(payment.id, 'AUTHORIZED');
        return { handled: true };

      case 'PAYMENT_CAPTURED': {
        // The amount is checked against what was asked for. A capture for less
        // than the order confirms bookings the traveller has not fully paid
        // for, and nothing downstream would ever notice.
        if (Number(event.amountCents) !== Number(payment.amount_cents)) {
          this.logger.error(
            {
              paymentId: payment.id,
              expected: Number(payment.amount_cents),
              captured: Number(event.amountCents),
            },
            'Captured amount does not match the order — not confirming',
          );
          return { handled: false };
        }

        // Settled only if the payment actually moved. A capture arriving after
        // a refund is refused above, and confirming the order on the back of it
        // would hand out vouchers for money that is no longer held.
        if (!(await this.setStatus(payment.id, 'CAPTURED', true))) {
          return { handled: false };
        }

        await this.settlement.confirmOrder(payment.order_id, { paymentId: payment.id });
        return { handled: true };
      }

      case 'PAYMENT_FAILED':
        await this.setStatus(payment.id, 'FAILED');
        // The order stays PENDING and its seats stay held. A traveller whose
        // card is declined has until the hold expires to try another one, and
        // releasing the seats on the first refusal would lose the booking to
        // the fix.
        this.logger.log({ orderId: payment.order_id }, 'Payment failed; order still pending');
        return { handled: true };

      case 'PAYMENT_REFUNDED':
        await this.setStatus(payment.id, 'REFUNDED');
        return { handled: true };

      default:
        return { handled: false };
    }
  }

  /**
   * Moves a payment, unless the money has already gone back.
   *
   * Providers redeliver and they reorder, and the webhook table deduplicates on
   * the provider's event id — so two *different* events about one payment can
   * arrive in the wrong order. Without a guard here, a capture landing after a
   * refund rewrites REFUNDED back to CAPTURED.
   *
   * That is not a cosmetic wrong status. `cancellation.service` joins on
   * `p.status = 'CAPTURED'` to decide what is owed back, so a refunded payment
   * restored to CAPTURED becomes eligible for a second refund.
   *
   * Refund states are therefore terminal here: nothing but another refund state
   * may follow them. Returns whether the row actually moved, because the caller
   * must not settle an order on the strength of an update that did not happen.
   */
  private async setStatus(paymentId: string, status: string, captured = false): Promise<boolean> {
    const isRefund = status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED';

    const moved = await this.db.execute<{ id: string }>(sql`
      UPDATE payments
      SET status = ${status}::payment_status,
          captured_at = CASE WHEN ${captured} THEN coalesce(captured_at, now()) ELSE captured_at END,
          updated_at = now()
      WHERE id = ${paymentId}
        AND (${isRefund} OR status NOT IN ('REFUNDED', 'PARTIALLY_REFUNDED'))
      RETURNING id
    `);

    if (moved.length === 0) {
      this.logger.error(
        { paymentId, attempted: status },
        'Refused to move a refunded payment — event ignored',
      );
    }

    return moved.length > 0;
  }

  /**
   * The return URL, checked against the platform's own origin.
   *
   * An unchecked redirect target is an open redirect on the one page where a
   * traveller has just entered payment details and is primed to trust whatever
   * appears next — which is exactly the page a phishing flow wants to own. A
   * URL that is not ours is replaced rather than refused: the payment is
   * legitimate and there is no reason to fail it over a query parameter.
   */
  private safeReturnUrl(requested: string, orderId: string): string {
    const fallback = `${this.publicWebUrl}/fr/commande/${orderId}/`;

    try {
      const url = new URL(requested);
      const allowed = new URL(this.publicWebUrl);

      if (url.origin !== allowed.origin) {
        this.logger.warn({ requested: url.origin }, 'Return URL outside our origin; replaced');
        return fallback;
      }

      return url.toString();
    } catch {
      return fallback;
    }
  }
}
