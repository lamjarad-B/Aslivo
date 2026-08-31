import { Module } from '@nestjs/common';
import { loadApiEnv } from '@aslivo/config';
import { AuthModule } from '../auth/auth.module';
import {
  FakePaymentProvider,
  PAYMENT_PROVIDER,
  PAYMENT_PROVIDER_REGISTRY,
  PaymentProviderRegistry,
} from '@aslivo/integrations';
import { PaymentService } from './payment.service';
import { SettlementService } from './settlement.service';
import { InvoicingService } from './invoicing.service';
import { PaymentWebhookController } from './webhook.controller';

/**
 * Payments and the settlement they trigger.
 *
 * Adapters are bound here rather than imported at each call site, so the day
 * CMI is instructed and the international gateway chosen, one factory changes
 * and nothing else does.
 *
 * The **registry**, not a single provider, is what the payment path resolves
 * through. Three methods are settled by three different companies, and one
 * injected adapter could only ever be one of them — fine while a simulator
 * stood in for all three, and wrong the moment one is real: a CMI callback
 * verified against the gateway's secret fails its signature, is filed as
 * forged, and a paid booking never confirms.
 *
 * All three slots hold the simulator today, which is the honest state of
 * things: no merchant account exists yet for any of them. `FakePaymentProvider`
 * refuses to construct when `NODE_ENV` is production — it settles nothing and
 * confirms everything, and the one failure mode that must be impossible is
 * shipping it by accident. That check lives in the provider itself rather than
 * here, so it holds however the class is reached.
 *
 * `PAYMENT_PROVIDER` stays bound to the same instance, because cancellation
 * and settlement refund through the adapter that took the money and are not
 * yet method-aware; they resolve through the registry the day a second real
 * adapter exists.
 */
@Module({
  // For the per-address budget on the webhook, which is public and writes.
  imports: [AuthModule],
  controllers: [PaymentWebhookController],
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      useFactory: () => {
        const env = loadApiEnv();
        return new FakePaymentProvider(env.PAYMENT_WEBHOOK_SECRET, env.NODE_ENV);
      },
    },
    {
      provide: PAYMENT_PROVIDER_REGISTRY,
      useFactory: () => {
        const env = loadApiEnv();

        // One instance across all three names, deliberately: the simulator
        // holds its intents in memory, and three instances would each know
        // only their own — a capture arriving on one for an intent created on
        // another would fail for a reason that has nothing to do with the
        // code being tested.
        const simulator = new FakePaymentProvider(env.PAYMENT_WEBHOOK_SECRET, env.NODE_ENV);

        return new PaymentProviderRegistry({
          CMI: simulator,
          INTL_GATEWAY: simulator,
          WALLET_MA: simulator,
        });
      },
    },
    PaymentService,
    SettlementService,
    InvoicingService,
  ],
  exports: [
    PaymentService,
    SettlementService,
    InvoicingService,
    PAYMENT_PROVIDER,
    PAYMENT_PROVIDER_REGISTRY,
  ],
})
export class PaymentsModule {}
