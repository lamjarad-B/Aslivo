import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { PrivacyController } from './privacy.controller';
import { PrivacyService } from './privacy.service';

/** Access and erasure for a data subject (ENF-09). */
@Module({
  imports: [DatabaseModule, AuthModule, NotificationsModule],
  controllers: [PrivacyController],
  providers: [PrivacyService],
})
export class PrivacyModule {}
