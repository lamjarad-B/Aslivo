import { Module } from '@nestjs/common';
import { CashReconciliationJob } from './cash-reconciliation.job';

/**
 * Cash reconciliation, in a module of its own.
 *
 * Separate from `AdminModule` for the same reason `PrearrivalModule` is: the
 * back office imports `AuthModule`, and the worker must not. Booting an
 * authentication stack that will never see a request makes a misconfigured JWT
 * secret crash a process with no use for one.
 *
 * Shared by both so the back office can trigger the sweep on demand rather than
 * waiting for four in the morning.
 */
@Module({
  providers: [CashReconciliationJob],
  exports: [CashReconciliationJob],
})
export class CashModule {}
