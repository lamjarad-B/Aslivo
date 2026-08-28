import { Inject, Injectable, Logger } from '@nestjs/common';
import { AvailabilityRepository } from '@aslivo/database';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Releases seats held by abandoned checkouts.
 *
 * Without it an abandoned checkout starves a departure permanently: the seats
 * are neither booked nor available, and the operator watches a full-looking
 * departure leave half empty.
 *
 * Runs on a short interval — a seat held by someone who closed their browser
 * should come back in under a minute, not at the end of the day.
 */
@Injectable()
export class HoldReaperJob {
  private readonly logger = new Logger(HoldReaperJob.name);
  private readonly repository: AvailabilityRepository;

  constructor(@Inject(DATABASE) db: Db) {
    this.repository = new AvailabilityRepository(db);
  }

  /**
   * Idempotent and safe to run concurrently: each release is guarded inside its
   * own locked transaction, so two workers cannot both return the same seats.
   */
  async run(now: Date = new Date()): Promise<{ released: number }> {
    const released = await this.repository.releaseExpiredHolds(now);

    if (released > 0) {
      this.logger.log({ released }, 'Expired holds released');
    }

    return { released };
  }
}
