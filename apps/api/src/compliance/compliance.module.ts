import { Module } from '@nestjs/common';
import { ComplianceJob } from './compliance.job';

/**
 * Regulatory compliance for operators and their listings.
 *
 * The sweep is exposed as a service rather than being wired to a scheduler
 * here: the worker owns scheduling, and keeping the two apart means the job can
 * be run on demand — from the back-office, or from a test — without a clock.
 */
@Module({
  providers: [ComplianceJob],
  exports: [ComplianceJob],
})
export class ComplianceModule {}
