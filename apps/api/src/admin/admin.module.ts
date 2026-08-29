import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { AdminController } from './admin.controller';
import { ReconciliationService } from './reconciliation.service';

/**
 * The back-office.
 *
 * Roles are declared per route rather than per module: reading a reconciliation
 * and releasing a payout are different powers, and a support agent needs the
 * first without ever holding the second.
 */
@Module({
  imports: [AuthModule, ReviewsModule],
  controllers: [AdminController],
  providers: [ReconciliationService],
  exports: [ReconciliationService],
})
export class AdminModule {}
