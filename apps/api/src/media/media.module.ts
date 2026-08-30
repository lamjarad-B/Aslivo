import { Module } from '@nestjs/common';
import { MediaVariantsJob } from './media-variants.job';

/**
 * Image processing.
 *
 * No controller. Nothing here is reachable over HTTP: the only producer is the
 * upload path, which enqueues, and the only consumer is the worker. Exposing a
 * route that re-encodes an arbitrary photograph would hand any caller a way to
 * spend the platform's CPU.
 *
 * `DATABASE` and `OBJECT_STORAGE` come from the global database and storage
 * modules, so nothing is imported here.
 */
@Module({
  providers: [MediaVariantsJob],
  exports: [MediaVariantsJob],
})
export class MediaModule {}
