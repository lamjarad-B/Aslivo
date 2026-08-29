import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ComplianceJob } from './compliance.job';

/**
 * Regulatory compliance for operators and their listings.
 *
 * The sweep is exposed as a service rather than being wired to a scheduler
 * here: the worker owns scheduling, and keeping the two apart means the job can
 * be run on demand — from the back-office, or from a test — without a clock.
 */
@Module({
  // Acceptance criterion 7 is "unpublished **with notification**": an operator
  // whose listing leaves sale silently finds out from bookings that stop
  // arriving, days later.
  imports: [NotificationsModule],
  providers: [ComplianceJob],
  exports: [ComplianceJob],
})
export class ComplianceModule {}
