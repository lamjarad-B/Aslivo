import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { AlertsModule } from './alerts/alerts.module';
import { AuthModule } from './auth/auth.module';
import { RedisModule } from './redis/redis.module';
import { DatabaseModule } from './database/database.module';
import { ComplianceModule } from './compliance/compliance.module';
import { InventoryModule } from './inventory/inventory.module';
import { NotificationsModule } from './notifications/notifications.module';
import { VoucherModule } from './voucher/voucher.module';
import { PrivacyModule } from './privacy/privacy.module';
import { OperatorModule } from './operator/operator.module';
import { ConciergeModule } from './concierge/concierge.module';
import { AdminModule } from './admin/admin.module';
import { ReviewsModule } from './reviews/reviews.module';
import { DisputesModule } from './disputes/disputes.module';
import { ResourcesModule } from './resources/resources.module';
import { HotelNetworkModule } from './hotel-network/hotel-network.module';
import { EditorialModule } from './editorial/editorial.module';
import { CatalogModule } from './catalog/catalog.module';
import { CheckoutModule } from './checkout/checkout.module';
import { PaymentsModule } from './payments/payments.module';
import { QueueModule } from './queue/queue.module';
import { StorageModule } from './storage/storage.module';
import { CorrelationMiddleware } from './common';

/**
 * Root module of the modular monolith.
 *
 * Feature modules are added here with explicit boundaries: a module never
 * reaches into another module's internals. That constraint is what keeps the
 * monolith modular rather than merely large, and what would make a module
 * extractable later if it ever needed to be.
 */
@Module({
  imports: [
    AlertsModule,
    DatabaseModule,
    RedisModule,
    QueueModule,
    StorageModule,
    AuthModule,
    CatalogModule,
    PaymentsModule,
    CheckoutModule,
    ComplianceModule,
    InventoryModule,
    NotificationsModule,
    VoucherModule,
    PrivacyModule,
    OperatorModule,
    ConciergeModule,
    AdminModule,
    ReviewsModule,
    DisputesModule,
    ResourcesModule,
    HotelNetworkModule,
    EditorialModule,
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Every route, including health probes: an incident during a probe should
    // still be traceable.
    consumer.apply(CorrelationMiddleware).forRoutes('*');
  }
}
