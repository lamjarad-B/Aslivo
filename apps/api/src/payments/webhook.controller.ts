import { safeErrorMessage } from '../common/database-error';
import { randomUUID } from 'node:crypto';
import { Controller, Headers, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { PAYMENT_PROVIDER_REGISTRY, type PaymentProviderRegistry } from '@aslivo/integrations';
import { Logger } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { ClientIp } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { PaymentService } from './payment.service';
import { markWebhookProcessed } from './webhook-processing';

/**
 * Provider callbacks.
 *
 * The most dangerous endpoint in the API: unauthenticated, publicly reachable,
 * and it moves money. Four rules, in this order, and the order is the design.
 *
 * 1. **Verify the signature over the raw bytes, before parsing.** JSON
 *    round-tripping changes key order and whitespace, so a signature computed
 *    over a re-serialised object never matches. Verifying after parsing would
 *    also mean parsing attacker-controlled input on an unauthenticated route.
 * 2. **Store the payload before acting on it.** `payment_webhooks` is
 *    append-only: whatever happens downstream, what the provider actually sent
 *    survives. A failure after this point loses nothing.
 * 3. **Deduplicate on the provider's event id.** Every provider redelivers, and
 *    a redelivered capture that confirmed an order twice would write a second
 *    set of entries into an append-only ledger.
 * 4. **Answer 200 to anything already stored.** A non-2xx makes a provider
 *    retry, so returning an error for a duplicate turns a redelivery into a
 *    retry storm on the payment path.
 */
@ApiTags('payments')
@Controller('payments')
export class PaymentWebhookController {
  private readonly logger = new Logger(PaymentWebhookController.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(PAYMENT_PROVIDER_REGISTRY) private readonly providers: PaymentProviderRegistry,
    private readonly payments: PaymentService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('webhooks/:provider')
  @HttpCode(200)
  // Kept out of the published surface: a documented webhook shape is of more
  // use to somebody forging one than to the provider, who has our integration
  // guide already.
  @ApiExcludeEndpoint()
  async receive(
    @Param('provider') providerName: string,
    @Headers('x-signature') signature: string | undefined,
    @Req() request: FastifyRequest & { rawBody?: Buffer },
    @ClientIp() clientIp: string,
  ): Promise<{ received: true }> {
    // Budgeted before anything is stored.
    //
    // This route writes a row per call by design — an invalid signature is
    // evidence of an attempt, and discarding it would leave the one thing worth
    // investigating unrecorded. That same property, unbudgeted, is a way to
    // fill an append-only evidence table with junk indefinitely.
    await this.rateLimit.consume('payment-webhook', clientIp, RATE_LIMITS.paymentWebhook);

    const raw = request.rawBody;

    if (!raw || !signature) {
      // Deliberately a 200 with nothing done. A 400 tells whoever is probing
      // that they got the URL right and only the signature wrong.
      this.logger.warn({ providerName }, 'Webhook without a raw body or signature');
      return { received: true };
    }

    // Resolved from the path, so a CMI callback is verified with CMI's own
    // secret. Verifying against whichever adapter happened to be injected
    // would reject a genuine callback the moment two providers hold different
    // keys — a traveller charged, holding nothing, and an audit trail saying
    // the provider forged its own message.
    const routed = this.providers.byWebhookPath(providerName);

    if (!routed) {
      // Same 200-and-nothing as an absent signature, and for the same reason:
      // an unrecognised path is somebody probing, and telling them which
      // segments exist is the only thing a distinct status would achieve.
      this.logger.warn({ providerName }, 'Webhook for an unknown provider path');
      return { received: true };
    }

    const valid = routed.provider.verifyWebhook(raw, signature);
    const payload: unknown = safeParse(raw);
    const event = routed.provider.parseWebhook(payload);

    // Stored whether or not the signature held, and the verdict stored with it.
    // An invalid signature is evidence of an attempt, and discarding it would
    // leave the one thing worth investigating unrecorded.
    //
    // Only a correctly signed event may claim its event id. Deduplication runs
    // on that id, so an unsigned forgery carrying the id of a real capture —
    // stored first — would have turned the genuine delivery into a "duplicate"
    // and left a paid traveller with no booking. A rejected event is stored
    // under an id of its own; the id it claimed is still in the payload.
    const eventKey = valid && event.eventId ? event.eventId : `invalid:${randomUUID()}`;

    const webhookId = await this.db.transaction(async (tx) => {
      const stored = await tx.execute<{ id: string }>(sql`
      INSERT INTO payment_webhooks (provider, event_id, payload, signature_valid)
      VALUES (${routed.name}::payment_provider,
              ${eventKey},
              ${JSON.stringify(payload ?? {})}::jsonb,
              ${valid})
      ON CONFLICT (provider, event_id) DO NOTHING
      RETURNING id
    `);

      // Already seen. The first delivery did the work; this one is a redelivery
      // and gets a 200 so the provider stops.
      if (stored.length === 0) {
        this.logger.log({ eventId: event.eventId }, 'Duplicate webhook ignored');
        return null;
      }

      const webhookId = stored[0]!.id;

      await tx.execute(sql`
      INSERT INTO payment_webhook_processing (webhook_id, status, attempts)
      VALUES (${webhookId}, 'PENDING', 1)
      ON CONFLICT (webhook_id) DO UPDATE SET attempts = payment_webhook_processing.attempts + 1
    `);
      return webhookId;
    });
    if (!webhookId) return { received: true };

    if (!valid) {
      await this.markProcessed(webhookId, 'IGNORED', 'signature invalid');
      this.logger.error({ providerName, eventId: event.eventId }, 'Webhook signature rejected');
      return { received: true };
    }

    try {
      const outcome = await this.payments.apply(event, routed.name);
      await this.markProcessed(webhookId, outcome.handled ? 'PROCESSED' : 'IGNORED', null);
    } catch (error) {
      // Recorded and swallowed. The payload is on file and can be replayed;
      // throwing would make the provider retry a delivery whose processing is
      // not idempotent-by-luck but by design, and the retry would add nothing.
      await this.markProcessed(webhookId, 'FAILED', safeErrorMessage(error));
      this.logger.error(
        { eventId: event.eventId, err: safeErrorMessage(error) },
        'Webhook processing failed; payload retained for replay',
      );
    }

    return { received: true };
  }

  private async markProcessed(
    webhookId: string,
    status: 'PROCESSED' | 'FAILED' | 'IGNORED',
    error: string | null,
  ): Promise<void> {
    await markWebhookProcessed(this.db, webhookId, status, error);
  }
}

/** A malformed body must never crash an endpoint a provider retries on failure. */
function safeParse(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
}
