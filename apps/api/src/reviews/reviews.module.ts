import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ReviewController } from './review.controller';
import { ReviewService } from './review.service';

/**
 * Reviews and reputation.
 *
 * The service is exported because the back-office moderates through it
 * (EF-301): moderation must go through the same path that recomputes the
 * operator's standing, or a rejected review would stop being visible while
 * still counting towards a sanction.
 */
@Module({
  imports: [AuthModule],
  controllers: [ReviewController],
  providers: [ReviewService],
  exports: [ReviewService],
})
export class ReviewsModule {}
