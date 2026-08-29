import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrearrivalService } from './prearrival.service';

/**
 * The pre-arrival service, on its own.
 *
 * Separate from `HotelNetworkModule` so the worker can run the send and the
 * purge without importing the controllers, guards and rate limiters that come
 * with the HTTP surface. The worker has no requests to authenticate, and
 * booting an authentication stack it will never use is how a misconfigured JWT
 * secret crashes a process that has no need of one.
 */
@Module({
  imports: [NotificationsModule],
  providers: [PrearrivalService],
  exports: [PrearrivalService],
})
export class PrearrivalModule {}
