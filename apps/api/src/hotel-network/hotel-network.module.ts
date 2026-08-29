import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrearrivalController } from './prearrival.controller';
import { PrearrivalModule } from './prearrival.module';
import { EstablishmentController, WidgetController } from './widget.controller';
import { WidgetService } from './widget.service';

/**
 * The extended hotel network: the white-label widget, the establishment
 * dashboard and the house selection.
 */
@Module({
  imports: [AuthModule, PrearrivalModule],
  controllers: [WidgetController, EstablishmentController, PrearrivalController],
  providers: [WidgetService],
  exports: [WidgetService],
})
export class HotelNetworkModule {}
