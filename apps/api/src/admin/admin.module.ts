import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { DisputesModule } from '../disputes/disputes.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { AdminController } from './admin.controller';
import { BookingAdminController } from './booking-admin.controller';
import { CatalogReviewController } from './catalog-review.controller';
import { OperatorReviewController } from './operator-review.controller';
import { AdminAuthController } from './admin-auth.controller';
import { OperatorModule } from '../operator/operator.module';
import { ResourcesModule } from '../resources/resources.module';
import { PayoutBatchService } from './payout-batch.service';
import { ReconciliationService } from './reconciliation.service';
import { CashModule } from './cash.module';

/**
 * The back-office.
 *
 * Roles are declared per route rather than per module: reading a reconciliation
 * and releasing a payout are different powers, and a support agent needs the
 * first without ever holding the second.
 */
@Module({
  // The back-office moderates reviews and resolves disputes through those
  // modules' services rather than with its own queries: both recompute
  // something afterwards — an operator's standing, a ledger entry — and a
  // second path would eventually skip it.
  imports: [
    AuthModule,
    NotificationsModule,
    ReviewsModule,
    DisputesModule,
    CashModule,
    OperatorModule,
    CheckoutModule,
    ResourcesModule,
  ],
  controllers: [
    AdminAuthController,
    AdminController,
    CatalogReviewController,
    OperatorReviewController,
    BookingAdminController,
  ],
  providers: [ReconciliationService, PayoutBatchService],
  exports: [ReconciliationService],
})
export class AdminModule {}
