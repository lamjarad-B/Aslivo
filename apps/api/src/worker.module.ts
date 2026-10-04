import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { AlertsModule } from './alerts/alerts.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.module';
import { ComplianceModule } from './compliance/compliance.module';
import { InventoryModule } from './inventory/inventory.module';
import { NotificationsModule } from './notifications/notifications.module';
import { VoucherModule } from './voucher/voucher.module';
import { PrearrivalModule } from './hotel-network/prearrival.module';
import { CashModule } from './admin/cash.module';
import { MediaModule } from './media/media.module';

/**
 * What the worker needs, and nothing more.
 *
 * Deliberately not `AppModule`: the worker has no HTTP surface, so importing
 * the controllers, guards and rate limiters would mean booting an
 * authentication stack that will never see a request — and would make a
 * misconfigured JWT secret crash a process that has no use for one.
 *
 * Jobs are shared with the API through their own modules, so the back-office
 * can trigger the same sweep on demand rather than waiting for a schedule.
 */
@Module({
  imports: [
    AlertsModule,
    DatabaseModule,
    RedisModule,
    // The voucher job archives the rendered PDF, so the worker needs storage
    // just as the API does.
    StorageModule,
    ComplianceModule,
    InventoryModule,
    NotificationsModule,
    VoucherModule,
    PrearrivalModule,
    CashModule,
    // Responsive image renditions. Worker-only: the API enqueues, nothing more.
    MediaModule,
  ],
})
export class WorkerModule {}
