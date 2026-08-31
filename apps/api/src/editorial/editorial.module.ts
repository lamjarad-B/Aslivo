import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EditorialAdminController, EditorialController } from './editorial.controller';
import { EditorialService } from './editorial.service';

/**
 * Destination and theme pages (EF-143, EF-298).
 *
 * Both surfaces in one module because they are one thing read two ways — but
 * on separate controllers, so the public routes cannot grow a parameter that
 * exposes a draft.
 */
@Module({
  imports: [AuthModule],
  controllers: [EditorialController, EditorialAdminController],
  providers: [EditorialService],
  exports: [EditorialService],
})
export class EditorialModule {}
