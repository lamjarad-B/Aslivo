import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { GeocodingService } from './geocoding.service';

/**
 * The public catalogue.
 *
 * Exports its service because the checkout needs to resolve pricing rules the
 * same way the catalogue displays them — one loader, so a price shown and a
 * price charged cannot come from two implementations that drift.
 */
@Module({
  // For the per-address budget on the widest anonymous surface in the product.
  imports: [AuthModule],
  controllers: [CatalogController],
  // The geocoder is private to the catalogue: nothing else resolves an
  // address, and exporting it would invite a second caller onto a budget sized
  // for one.
  providers: [CatalogService, GeocodingService],
  exports: [CatalogService],
})
export class CatalogModule {}
