import { partyPrice } from '../catalog/party-price';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { AvailabilityRepository, hotels } from '@aslivo/database';
import { computeCommission } from '@aslivo/domain';
import type { ConciergeHorizon } from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * What a receptionist can sell right now, nearest first.
 *
 * Acceptance criterion 3 gives them forty-five seconds with a guest at the
 * desk, and most of that budget is the conversation. So this answers in one
 * query: which departures still have room today or tomorrow, how far each is
 * from the establishment, and what it costs — no second round trip to price
 * anything, no client-side assembly.
 *
 * Distance is computed in PostGIS against the hotel's own point rather than the
 * guest's phone. The guest is standing in the lobby; the hotel's location is
 * both known and stable, and asking a browser for geolocation costs a
 * permission prompt and several seconds of the budget.
 */

export interface ConciergeResult {
  slotId: string;
  experienceId: string;
  title: string;
  city: string;
  startsAt: Date;
  durationMinutes: number;
  seatsRemaining: number;
  distanceMeters: number | null;
  /** Price for the requested party, already resolved. */
  totalCents: number;
  currency: string;
  /** What the establishment earns, shown live at the desk (RG-232). */
  hotelCommissionCents: number;
}

@Injectable()
export class ConciergeService {
  private readonly logger = new Logger(ConciergeService.name);
  private readonly availability: AvailabilityRepository;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    this.availability = new AvailabilityRepository(db);
  }

  /**
   * Departures bookable within the horizon, nearest first.
   *
   * Written as one SQL statement rather than assembled in TypeScript. The
   * distance sort has to happen in the database — PostGIS uses the GIST index
   * for it, and sorting a fetched list in the API would mean fetching every
   * departure in the city to sort thirty of them.
   */
  async search(input: {
    hotelId: string;
    horizon: ConciergeHorizon;
    pax: number;
    query?: string;
  }): Promise<ConciergeResult[]> {
    const [hotel] = await this.db
      .select({
        id: hotels.id,
        rebateRateBps: hotels.rebateRateBps,
        billingModel: hotels.billingModel,
      })
      .from(hotels)
      .where(eq(hotels.id, input.hotelId))
      .limit(1);

    if (!hotel) throw ApiException.notFound('Hotel');

    // The horizon is resolved in Moroccan local time. "Today" for a guest in a
    // Marrakech lobby is a Moroccan day; a UTC boundary would drop the evening
    // departures they are most likely to want.
    const dayOffset = input.horizon === 'TOMORROW' ? 1 : 0;

    const rows = await this.db.execute<{
      slot_id: string;
      experience_id: string;
      title: string;
      city: string;
      starts_at: Date;
      duration_minutes: number;
      seats_remaining: number;
      distance_meters: number | null;
      total_cents: string;
    }>(sql`
      WITH horizon AS (
        SELECT
          (date_trunc('day', now() AT TIME ZONE 'Africa/Casablanca')
            + make_interval(days => ${dayOffset})) AT TIME ZONE 'Africa/Casablanca' AS day_start,
          (date_trunc('day', now() AT TIME ZONE 'Africa/Casablanca')
            + make_interval(days => ${dayOffset + 1})) AT TIME ZONE 'Africa/Casablanca' AS day_end
      )
      SELECT
        s.id                                              AS slot_id,
        e.id                                              AS experience_id,
        coalesce(i.title, '')                             AS title,
        e.city                                            AS city,
        s.starts_at                                       AS starts_at,
        e.duration_minutes                                AS duration_minutes,
        (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
                                                          AS seats_remaining,
        CASE
          WHEN h.geog IS NULL OR e.meeting_point_geog IS NULL THEN NULL
          ELSE ST_Distance(h.geog, e.meeting_point_geog)
        END                                               AS distance_meters,
        -- Resolved from the same rules the traveller site uses, so the desk
        -- never quotes a price the website would not honour.
        party.total::text        AS total_cents
      FROM availability_slots s
      JOIN experiences e ON e.id = s.experience_id
      JOIN hotels h ON h.id = ${input.hotelId}
      LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = 'fr'
      JOIN LATERAL (
        SELECT pr.id,pr.pricing_mode,pr.price_group_cents,pr.price_adult_cents
        FROM pricing_rules pr
        WHERE pr.experience_id = e.id
          AND pr.audience = 'STANDARD'
          -- Open-ended bounds are the common case: a rule with no end date
          -- applies until one is set, and NULL must not exclude it.
          AND (pr.valid_from IS NULL
               OR pr.valid_from <= (s.starts_at AT TIME ZONE 'Africa/Casablanca')::date)
          AND (pr.valid_to IS NULL
               OR pr.valid_to   >= (s.starts_at AT TIME ZONE 'Africa/Casablanca')::date)
        -- Higher priority wins; the exclusion constraint guarantees no tie.
        ORDER BY pr.priority DESC
        LIMIT 1
      ) r ON true ${partyPrice(input.pax)}
      CROSS JOIN horizon
      WHERE e.status = 'ACTIVE'
        AND s.status = 'OPEN' AND s.starts_at>now()+make_interval(mins=>s.cutoff_minutes) AND party.total IS NOT NULL
        AND s.starts_at >= GREATEST(horizon.day_start, now())
        AND s.starts_at <  horizon.day_end
        -- Excludes departures that cannot take the party. Showing one and
        -- refusing it at checkout costs the whole forty-five seconds.
        AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
              >= ${input.pax}
        AND e.min_pax <= ${input.pax}
        AND e.max_pax >= ${input.pax}
        ${
          input.query
            ? sql`AND (i.title ILIKE ${'%' + input.query + '%'} OR e.city ILIKE ${'%' + input.query + '%'})`
            : sql``
        }
      ORDER BY distance_meters NULLS LAST, s.starts_at
      LIMIT 40
    `);

    return rows.map((row) => {
      const totalCents = Number(row.total_cents);

      // The rate follows the channel, not the person: a booking taken at a desk
      // is a concierge booking whatever link was used (RG-203, RG-232).
      const commission = computeCommission({
        grossAmountCents: totalCents,
        channel: 'CONCIERGE',
        standardRateBps: 2000,
        conciergeRateBps: 2200,
        // A subscription establishment already pays for the channel; adding a
        // rebate would pay twice for the same acquisition.
        hotelRebateBps: hotel.billingModel === 'SUBSCRIPTION' ? 0 : hotel.rebateRateBps,
        viaOperatorOwnLink: false,
      });

      return {
        slotId: row.slot_id,
        experienceId: row.experience_id,
        title: row.title,
        city: row.city,
        startsAt: row.starts_at,
        durationMinutes: row.duration_minutes,
        seatsRemaining: row.seats_remaining,
        distanceMeters: row.distance_meters === null ? null : Math.round(row.distance_meters),
        totalCents,
        currency: 'MAD',
        hotelCommissionCents: commission.hotelCommissionCents,
      };
    });
  }
}
