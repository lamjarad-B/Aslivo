import { Module } from '@nestjs/common';
import { HoldReaperJob } from './hold-reaper.job';

/**
 * Inventory: seat holds and their release.
 *
 * The reaper is exposed as a service; the worker owns scheduling. Keeping the
 * two apart is what lets the job be exercised with an explicit clock instead of
 * waiting for wall-clock time to pass.
 */
@Module({
  providers: [HoldReaperJob],
  exports: [HoldReaperJob],
})
export class InventoryModule {}
