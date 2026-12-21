import { PaymentsModule } from '../payments/payments.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  OperatorResourceController,
  OperatorSurchargeController,
  TravellerChangeController,
} from './resource.controller';
import { ResourceService } from './resource.service';

/**
 * Shared resources, date surcharges, promotional codes and date changes.
 *
 * Exported because the back-office creates campaigns through the same service:
 * a second path would eventually skip the checks that keep a discount's funding
 * split coherent.
 */
@Module({
  imports: [AuthModule, PaymentsModule, CheckoutModule],
  controllers: [OperatorResourceController, OperatorSurchargeController, TravellerChangeController],
  providers: [ResourceService],
  exports: [ResourceService],
})
export class ResourcesModule {}
