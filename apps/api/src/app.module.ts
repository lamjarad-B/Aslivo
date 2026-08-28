import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';

/**
 * Root module of the modular monolith. Feature modules are added here with
 * explicit boundaries: no module reaches into another module's internals.
 */
@Module({
  imports: [HealthModule],
})
export class AppModule {}
