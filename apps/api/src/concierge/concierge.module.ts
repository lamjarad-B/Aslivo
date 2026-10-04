import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CashModule } from '../admin/cash.module';
import { PaymentsModule } from '../payments/payments.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { VoucherModule } from '../voucher/voucher.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ConciergeAuthController } from './concierge-auth.controller';
import { ConciergeController } from './concierge.controller';
import { ConciergeService } from './concierge.service';

/**
 * The concierge module.
 *
 * Booking from a hotel desk, under the forty-five seconds acceptance criterion
 * 3 allows. Every query is scoped to the signed-in establishment inside its own
 * WHERE clause: a receptionist must never reach another hotel's guests, and the
 * commission shown at the desk must be that hotel's.
 */
@Module({
  imports: [
    AuthModule,
    VoucherModule,
    NotificationsModule,
    CashModule,
    PaymentsModule,
    CheckoutModule,
  ],
  controllers: [ConciergeAuthController, ConciergeController],
  providers: [ConciergeService],
  exports: [ConciergeService],
})
export class ConciergeModule {}
