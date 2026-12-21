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
import { ALERT_SINK } from '../alerts/alerts.module';
import type { AlertSink } from '@aslivo/integrations';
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
    @Inject(ALERT_SINK) private readonly alerts: AlertSink,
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
      lines: number;
    }>(sql`
      SELECT o.id, o.status, o.gross_amount_cents, o.discount_amount_cents,
             (SELECT count(*) FROM capacity_holds h
              JOIN availability_slots s ON s.id=h.slot_id WHERE h.order_id = o.id AND h.released_at IS NULL AND h.expires_at>now() AND s.status='OPEN' AND s.starts_at>now()+make_interval(mins=>s.cutoff_minutes)) AS held,(SELECT count(*) FROM bookings b WHERE b.order_id=o.id AND b.status='PENDING') AS lines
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
    if (Number(order.held) === 0 || Number(order.held) !== Number(order.lines)) {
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

    if (!this.providers.byName(this.providers.providerNameFor(input.method)))
      throw ApiException.conflict('Le paiement en ligne n’est pas encore ouvert.');
    const payment = await this.db.transaction(async (tx) => {
      const [current] = await tx.execute<{ status: string }>(
        sql`SELECT status FROM orders WHERE id=${orderId} FOR UPDATE`,
      );
      if (current?.status !== 'PENDING') throw ApiException.conflict('Commande déjà traitée.');
      const [pending] = await tx.execute<{
        id: string;
        method: string;
        idempotency_key: string;
        status: string;
      }>(
        sql`SELECT id,method,status,idempotency_key FROM payments WHERE order_id=${orderId} AND status IN ('PENDING','AUTHORIZED','CAPTURED') ORDER BY created_at DESC LIMIT 1`,
      );
      // A traveller who started with one method and comes back to choose
      // another abandons the first attempt: it is closed so the new one can
      // start. Only an attempt the provider has not yet accepted; an
      // authorised or captured one holds money. Should the abandoned attempt
      // still be captured later, settlement refunds whichever capture does not
      // pay for the order.
      if (pending?.status === 'PENDING' && pending.method !== input.method) {
        await tx.execute(
          sql`UPDATE payments SET status='FAILED',updated_at=now() WHERE id=${pending.id} AND status='PENDING'`,
        );
      } else if (pending) {
        if (
          pending.method !== input.method ||
          pending.status === 'CAPTURED' ||
          !pending.idempotency_key
        )
          throw ApiException.conflict('Un paiement est déjà en cours.');
        return pending;
      }
      const [created] = await tx.execute<{
        id: string;
        idempotency_key: string;
        status: string;
      }>(sql`INSERT INTO payments(order_id,provider,method,amount_cents,currency,status,idempotency_key)
       VALUES(${orderId},${this.providers.providerNameFor(input.method)}::payment_provider,${input.method}::payment_method,${amountCents},'MAD','PENDING',gen_random_uuid()::text) RETURNING id,idempotency_key,status`);
      await tx.execute(
        sql`UPDATE orders SET payment_method=${input.method}::payment_method,updated_at=now() WHERE id=${orderId}`,
      );
      return created!;
    });
    const intent = await this.providers.forMethod(input.method).createIntent({
      orderId,
      amountCents,
      currency: 'MAD',
      idempotencyKey: payment.idempotency_key,
      returnUrl: this.safeReturnUrl(input.returnUrl, orderId),
    });
    await this.db.execute(
      sql`UPDATE payments SET provider_ref=${intent.ref},updated_at=now() WHERE id=${payment.id}`,
    );
    this.logger.log({ orderId, paymentId: payment.id, amountCents }, 'Payment intent created');

    return {
      paymentId: payment.id,
      status: payment.status,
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
  async apply(event: PaymentEvent, provider?: string): Promise<{ handled: boolean }> {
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
      FROM payments WHERE provider_ref = ${event.paymentRef} ${provider ? sql`AND provider=${provider}::payment_provider` : sql``}
    `);

    const payment = rows[0];

    if (!payment) {
      this.logger.warn({ paymentRef: event.paymentRef }, 'Event for an unknown payment');
      throw new Error('Référence de paiement encore inconnue');
    }

    switch (event.type) {
      case 'PAYMENT_AUTHORIZED':
        await this.setStatus(payment.id, 'AUTHORIZED');
        return { handled: true };

      case 'PAYMENT_CAPTURED': {
        // The amount is checked against what was asked for. A capture for less
        // than the order confirms bookings the traveller has not fully paid
        // for, and nothing downstream would ever notice.
        if (
          event.currency !== 'MAD' ||
          Number(event.amountCents) !== Number(payment.amount_cents)
        ) {
          await this.alerts.report({
            severity: 'ERROR',
            title: 'Montant de paiement incohérent',
            detail: `Paiement ${payment.id} : attendu ${payment.amount_cents}, reçu ${event.amountCents} centimes.`,
          });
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
        AND (${isRefund} OR (status <> 'CAPTURED' OR ${captured}) AND status NOT IN ('REFUNDED', 'PARTIALLY_REFUNDED'))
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
