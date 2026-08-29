import { Module } from '@nestjs/common';
import { loadApiEnv } from '@aslivo/config';
import { AuthModule } from '../auth/auth.module';
import { FakePaymentProvider, PAYMENT_PROVIDER } from '@aslivo/integrations';
import { PaymentService } from './payment.service';
import { SettlementService } from './settlement.service';
import { InvoicingService } from './invoicing.service';
import { PaymentWebhookController } from './webhook.controller';

/**
 * Payments and the settlement they trigger.
 *
 * The provider is bound here rather than imported at each call site, so the day
 * CMI is instructed and the international gateway chosen, one factory changes
 * and nothing else does.
 *
 * `FakePaymentProvider` refuses to construct when `NODE_ENV` is production — it
 * settles nothing and confirms everything, and the one failure mode that must
 * be impossible is shipping it by accident. That check lives in the provider
 * itself rather than here, so it holds however the class is reached.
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
    PaymentService,
    SettlementService,
    InvoicingService,
  ],
  exports: [PaymentService, SettlementService, InvoicingService, PAYMENT_PROVIDER],
})
export class PaymentsModule {}
