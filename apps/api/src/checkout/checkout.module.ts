import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { PaymentsModule } from '../payments/payments.module';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { CheckoutPricingService } from './pricing.service';
import { CancellationService } from './cancellation.service';
import { DepartureCancellationService } from './departure-cancellation.service';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * The traveller funnel.
 *
 * Depends on the catalogue for pricing rules and on payments for settlement,
 * and on nothing else. The dependency runs one way on purpose: the catalogue
 * must stay deployable without the funnel, because the marketing plan publishes
 * SEO pages in month 4 for a commercial opening in month 6.
 */
@Module({
  imports: [AuthModule, CatalogModule, PaymentsModule, NotificationsModule],
  controllers: [CheckoutController],
  providers: [
    CheckoutPricingService,
    CheckoutService,
    CancellationService,
    DepartureCancellationService,
  ],
  exports: [
    CheckoutPricingService,
    CheckoutService,
    CancellationService,
    DepartureCancellationService,
  ],
})
export class CheckoutModule {}
