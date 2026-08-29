import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

/**
 * Readiness needs the database handle.
 *
 * An API pointed at an unreachable database used to answer `ready: true` and
 * fail every request that touched a row — the orchestrator keeps sending
 * traffic, and a wrong connection string looks healthy.
 */
@Module({
  imports: [DatabaseModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
