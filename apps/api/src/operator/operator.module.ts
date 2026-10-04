import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { VoucherModule } from '../voucher/voucher.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { OperatorAuthController } from './operator-auth.controller';
import { OperatorController } from './operator.controller';
import { RoadsheetController } from './roadsheet.controller';
import { ExperienceController } from './experience.controller';
import { ExperienceService } from './experience.service';
import { MediaStorageService } from './media-storage.service';
import { DocumentStorageService } from './document-storage.service';

/**
 * The operator space.
 *
 * Everything an operator does with their own business: signing in, onboarding,
 * publishing experiences, and running departures. Every route is scoped to the
 * signed-in operator inside its own query rather than by a check afterwards —
 * one operator must never reach another's departures, and the WHERE clause is
 * the only place that cannot be forgotten.
 */
@Module({
  imports: [AuthModule, VoucherModule, CheckoutModule],
  controllers: [
    OperatorAuthController,
    OperatorController,
    RoadsheetController,
    ExperienceController,
  ],
  providers: [ExperienceService, MediaStorageService, DocumentStorageService],
  exports: [ExperienceService],
})
export class OperatorModule {}
