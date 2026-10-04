import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AlertSink } from '@aslivo/integrations';
import { ALERT_SINK } from '../alerts/alerts.module';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Departures that ended with a paid traveller nobody checked in.
 *
 * A payout follows execution, and execution is the scan. A guide who forgets
 * to scan — no signal in the gorge, a flat phone, a new driver — leaves the
 * booking CONFIRMED for ever: the operator is never paid for a trip they ran,
 * and nothing tells anyone. The cash sweep catches this for cash bookings;
 * nothing caught it for card ones.
 *
 * This does not decide what happened. It raises the list once a day, and a
 * person settles each booking from the back office — executed, or no-show —
 * after a phone call. Two days' grace, as for cash: a guide without signal
 * scans when they get back to the riad.
 */

export const UNSCANNED_GRACE_HOURS = 48;

export interface UnscannedSummary {
  count: number;
  operators: number;
  oldest: string | null;
}

@Injectable()
export class UnscannedSweepJob {
  private readonly logger = new Logger(UnscannedSweepJob.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ALERT_SINK) private readonly alerts: AlertSink,
  ) {}

  async run(): Promise<UnscannedSummary> {
    const [row] = await this.db.execute<{
      count: string;
      operators: string;
      oldest: string | null;
    }>(sql`
      SELECT count(*)::text AS count,
             count(DISTINCT b.operator_id)::text AS operators,
             min(s.starts_at)::text AS oldest
      FROM bookings b
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      WHERE b.status = 'CONFIRMED'
        AND s.starts_at + make_interval(mins => e.duration_minutes)
            < now() - make_interval(hours => ${UNSCANNED_GRACE_HOURS})
    `);

    const summary = {
      count: Number(row?.count ?? 0),
      operators: Number(row?.operators ?? 0),
      oldest: row?.oldest ?? null,
    };

    if (summary.count > 0) {
      this.logger.warn(summary, 'Confirmed bookings past their departure were never checked in');

      await this.alerts.report({
        severity: 'ERROR',
        title: 'Réservations passées jamais pointées',
        detail:
          `${summary.count} réservation(s) chez ${summary.operators} opérateur(s) sont parties ` +
          `depuis plus de ${UNSCANNED_GRACE_HOURS} h sans pointage : leurs opérateurs ne seront ` +
          `pas réglés tant qu’elles ne sont pas tranchées (back-office → Réservations).`,
        context: { count: summary.count, oldest: summary.oldest },
      });
    }

    return summary;
  }
}
