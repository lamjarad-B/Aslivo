import { Global, Module } from '@nestjs/common';
import { JobDispatcher } from './job-dispatcher.service';

/**
 * Producing background work from the HTTP layer.
 *
 * Global because confirmation, cancellation and the back office all enqueue,
 * and a queue client per module would multiply Redis connections by the number
 * of features that ever need one.
 */
@Global()
@Module({
  providers: [JobDispatcher],
  exports: [JobDispatcher],
})
export class QueueModule {}
