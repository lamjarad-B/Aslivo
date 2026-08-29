import { Controller, Headers, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { PAYMENT_PROVIDER, type PaymentProvider } from '@aslivo/integrations';
import { Logger } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { ClientIp } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { PaymentService } from './payment.service';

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
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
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

    const valid = this.provider.verifyWebhook(raw, signature);
    const payload: unknown = safeParse(raw);
    const event = this.provider.parseWebhook(payload);

    // Stored whether or not the signature held, and the verdict stored with it.
    // An invalid signature is evidence of an attempt, and discarding it would
    // leave the one thing worth investigating unrecorded.
    const stored = await this.db.execute<{ id: string }>(sql`
      INSERT INTO payment_webhooks (provider, event_id, payload, signature_valid)
      VALUES (${mapProvider(providerName)}::payment_provider,
              ${event.eventId || `unsigned:${Date.now()}`},
              ${JSON.stringify(payload ?? {})}::jsonb,
              ${valid})
      ON CONFLICT (provider, event_id) DO NOTHING
      RETURNING id
    `);

    // Already seen. The first delivery did the work; this one is a redelivery
    // and gets a 200 so the provider stops.
    if (stored.length === 0) {
      this.logger.log({ eventId: event.eventId }, 'Duplicate webhook ignored');
      return { received: true };
    }

    const webhookId = stored[0]!.id;

    await this.db.execute(sql`
      INSERT INTO payment_webhook_processing (webhook_id, status, attempts)
      VALUES (${webhookId}, 'PENDING', 1)
      ON CONFLICT (webhook_id) DO UPDATE SET attempts = payment_webhook_processing.attempts + 1
    `);

    if (!valid) {
      await this.markProcessed(webhookId, 'IGNORED', 'signature invalid');
      this.logger.error({ providerName, eventId: event.eventId }, 'Webhook signature rejected');
      return { received: true };
    }

    try {
      const outcome = await this.payments.apply(event);
      await this.markProcessed(webhookId, outcome.handled ? 'PROCESSED' : 'IGNORED', null);
    } catch (error) {
      // Recorded and swallowed. The payload is on file and can be replayed;
      // throwing would make the provider retry a delivery whose processing is
      // not idempotent-by-luck but by design, and the retry would add nothing.
      await this.markProcessed(
        webhookId,
        'FAILED',
        error instanceof Error ? error.message : 'unknown error',
      );
      this.logger.error(
        { eventId: event.eventId, err: error instanceof Error ? error.message : error },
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
    await this.db.execute(sql`
      UPDATE payment_webhook_processing
      SET status = ${status}::webhook_processing_status,
          last_error = ${error}, processed_at = now(), updated_at = now()
      WHERE webhook_id = ${webhookId}
    `);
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

/**
 * The path segment, mapped to the enum.
 *
 * Anything unrecognised is stored under the gateway rather than rejected: the
 * payload still has to be kept, and inventing an enum value from a URL is how a
 * path parameter becomes a database error on a public endpoint.
 */
function mapProvider(name: string): string {
  const known: Record<string, string> = {
    cmi: 'CMI',
    intl: 'INTL_GATEWAY',
    wallet: 'WALLET_MA',
  };

  return known[name.toLowerCase()] ?? 'INTL_GATEWAY';
}
