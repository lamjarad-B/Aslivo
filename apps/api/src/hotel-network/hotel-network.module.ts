import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EstablishmentController, WidgetController } from './widget.controller';
import { WidgetService } from './widget.service';

/**
 * The extended hotel network: the white-label widget, the establishment
 * dashboard and the house selection.
 */
@Module({
  imports: [AuthModule],
  controllers: [WidgetController, EstablishmentController],
  providers: [WidgetService],
  exports: [WidgetService],
})
export class HotelNetworkModule {}
