import { partyPrice } from '../catalog/party-price';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { hotelSelections, hotels } from '@aslivo/database';
import { isOriginAllowed, validateRegisterableOrigin, widgetCommission } from '@aslivo/domain';
import type { HotelSelectionInput, WidgetSettings } from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * The white-label widget (EF-239).
 *
 * The widget runs on a domain the platform does not control, calling an API
 * that creates bookings. The origin the browser reports is the only credential
 * in the exchange — and it is the one part of the request the caller cannot
 * forge, because the browser sets it.
 *
 * Everything public here therefore starts by resolving the establishment from
 * the slug **and** checking the origin against that establishment's own list.
 * A single allow-list shared across hotels would let one embed book through
 * another's channel, and the commission follows the channel.
 */

/**
 * Rows the driver returns.
 *
 * Named explicitly rather than inferred: the driver's row type cannot be
 * referenced across package boundaries, so an inferred return here makes the
 * whole service untypeable from a controller.
 */
export interface WidgetOfferRow {
  slot_id: string;
  experience_id: string;
  title: string;
  city: string;
  starts_at: Date;
  duration_minutes: number;
  seats_remaining: number;
  /** The slot's total seats — see the matching field on the traveller site's
      `Departure` (catalog.service.ts) for why the gauge needs it. */
  capacity: number;
  unit_price_cents: string;
  note: string | null;
}

export interface HotelSelectionRow {
  experience_id: string;
  title: string;
  city: string;
  sort_order: number;
  note: string | null;
}

export interface UpcomingBookingRow {
  reference: string;
  title: string;
  starts_at: Date;
  pax: number;
  hotel_commission_cents: number;
}

export interface EstablishmentDashboard {
  month: string;
  bookings: number;
  cancelled: number;
  grossCents: number;
  commissionCents: number;
  upcoming: UpcomingBookingRow[];
}

export interface WidgetContext {
  hotelId: string;
  hotelName: string;
  theme: Record<string, unknown>;
  origin: string;
}

@Injectable()
export class WidgetService {
  private readonly logger = new Logger(WidgetService.name);

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /**
   * Resolves the establishment behind a widget request, or refuses.
   *
   * Refusals are deliberately indistinguishable from the caller's side: an
   * unknown slug, a disabled widget and an unregistered origin all answer the
   * same way. Distinguishing them would let anyone enumerate which
   * establishments have a widget and from where it may be embedded.
   */
  async resolve(slug: string, origin: string | undefined): Promise<WidgetContext> {
    const [hotel] = await this.db
      .select({
        id: hotels.id,
        name: hotels.name,
        status: hotels.status,
        enabled: hotels.widgetEnabled,
        origins: hotels.widgetOrigins,
        theme: hotels.widgetTheme,
      })
      .from(hotels)
      .where(eq(hotels.accessSlug, slug))
      .limit(1);

    const refuse = (): never => {
      throw ApiException.forbidden();
    };

    if (!hotel || hotel.status !== 'ACTIVE' || !hotel.enabled) refuse();

    const verdict = isOriginAllowed(origin, hotel!.origins);

    if (!verdict.ok) {
      // Logged, because a legitimate establishment whose domain changed will
      // see nothing but a blank widget and will ask support why.
      this.logger.warn(
        { slug, origin: origin ?? null, reason: verdict.reason },
        'Widget request refused for its origin',
      );
      refuse();
    }

    return {
      hotelId: hotel!.id,
      hotelName: hotel!.name,
      theme: (hotel!.theme ?? {}) as Record<string, unknown>,
      // Echoed back so the caller can set `Access-Control-Allow-Origin` to this
      // exact value. Never a wildcard: the widget sends credentials, and a
      // wildcard is refused by browsers for credentialed requests anyway.
      origin: origin!,
    };
  }

  /**
   * Whether a page may embed this establishment's widget, as a plain answer.
   *
   * Used by the CORS delegate, which runs before any route and cannot throw:
   * a rejected promise there produces a response with no allow header at all,
   * which a browser reports as a generic network failure rather than as a
   * refusal anybody can diagnose.
   */
  async isEmbedAllowed(slug: string, origin: string | undefined): Promise<boolean> {
    try {
      await this.resolve(slug, origin);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * What the widget offers.
   *
   * The establishment's own selection when they have curated one (EF-238),
   * otherwise nothing. Falling back to the whole city catalogue would put
   * competitors' experiences on a riad's own booking page, which is not what
   * embedding a widget means.
   */
  async offer(hotelId: string, horizonDays: number, pax: number): Promise<WidgetOfferRow[]> {
    return this.db.execute<{
      slot_id: string;
      experience_id: string;
      title: string;
      city: string;
      starts_at: Date;
      duration_minutes: number;
      seats_remaining: number;
      capacity: number;
      unit_price_cents: string;
      note: string | null;
    }>(sql`
      SELECT s.id                                        AS slot_id,
             e.id                                        AS experience_id,
             coalesce(i.title, '')                       AS title,
             e.city                                      AS city,
             s.starts_at                                 AS starts_at,
             e.duration_minutes                          AS duration_minutes,
             s.capacity_total                            AS capacity,
             (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
                                                         AS seats_remaining,
             party.total::text                   AS unit_price_cents,
             sel.note                                    AS note
      FROM hotel_selections sel
      JOIN experiences e ON e.id = sel.experience_id
      JOIN availability_slots s ON s.experience_id = e.id
      LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = 'fr'
      JOIN LATERAL (
        SELECT pr.id,pr.pricing_mode,pr.price_group_cents,pr.price_adult_cents
        FROM pricing_rules pr
        WHERE pr.experience_id = e.id AND pr.audience = 'STANDARD'
          AND (pr.valid_from IS NULL
               OR pr.valid_from <= (s.starts_at AT TIME ZONE 'Africa/Casablanca')::date)
          AND (pr.valid_to IS NULL
               OR pr.valid_to   >= (s.starts_at AT TIME ZONE 'Africa/Casablanca')::date)
        ORDER BY pr.priority DESC
        LIMIT 1
      ) r ON true ${partyPrice(pax)}
      WHERE sel.hotel_id = ${hotelId}
        AND e.status = 'ACTIVE'
        AND s.status = 'OPEN' AND s.starts_at>now()+make_interval(mins=>s.cutoff_minutes) AND party.total IS NOT NULL
        AND s.starts_at >= now()
        AND s.starts_at <  now() + make_interval(days => ${horizonDays})
        AND (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external) >= ${pax}
        AND e.min_pax <= ${pax} AND e.max_pax >= ${pax}
      ORDER BY sel.sort_order, s.starts_at
      LIMIT 60
    `);
  }

  /**
   * What a widget booking earns.
   *
   * Standard online rate, no rebate — whatever the establishment's billing
   * model. Under a subscription that is obvious; under commission-and-rebate it
   * is the part worth stating, because a rebate pays a receptionist for
   * recommending something and nobody recommended anything here.
   */
  quoteCommission(grossAmountCents: number, billingModel: 'COMMISSION_REBATE' | 'SUBSCRIPTION') {
    return widgetCommission({
      grossAmountCents,
      standardRateBps: 2000,
      billingModel,
      // Passed for completeness and deliberately ignored by the rule.
      rebateRateBps: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // Configuration, from the establishment's own session
  // ---------------------------------------------------------------------------

  /**
   * The establishment's current widget configuration, `accessSlug` included.
   *
   * `updateSettings` below writes but never returned what it wrote, which left
   * the settings screen with nothing to reopen with — every visit looked reset
   * even after a hotel had already configured a domain. `accessSlug` is read
   * here too because it is what the embed script and this page's own copy of
   * it are built from; it never changes, but the settings screen is where a
   * hotelier would look for it.
   */
  async requireManager(userId: string, hotelId: string) {
    const [manager] = await this.db.execute(
      sql`SELECT 1 FROM hotel_users WHERE id=${userId} AND hotel_id=${hotelId} AND role='MANAGER' AND status='ACTIVE' AND deleted_at IS NULL`,
    );
    if (!manager) throw ApiException.forbidden();
  }
  async getSettings(hotelId: string): Promise<{
    accessSlug: string;
    enabled: boolean;
    origins: string[];
    theme: Record<string, unknown>;
  }> {
    const [hotel] = await this.db
      .select({
        accessSlug: hotels.accessSlug,
        enabled: hotels.widgetEnabled,
        origins: hotels.widgetOrigins,
        theme: hotels.widgetTheme,
      })
      .from(hotels)
      .where(eq(hotels.id, hotelId))
      .limit(1);

    if (!hotel) throw ApiException.notFound('Hotel');

    return {
      accessSlug: hotel.accessSlug,
      enabled: hotel.enabled,
      origins: hotel.origins,
      theme: (hotel.theme ?? {}) as Record<string, unknown>,
    };
  }

  async updateSettings(hotelId: string, input: WidgetSettings, nodeEnv: string) {
    const normalised: string[] = [];

    for (const candidate of input.origins) {
      const verdict = validateRegisterableOrigin(candidate, nodeEnv);

      if (!verdict.ok) {
        throw ApiException.validation([
          {
            path: 'origins',
            message:
              verdict.reason === 'INSECURE'
                ? `« ${candidate} » n’est pas en HTTPS. Le widget transporte le nom d’un voyageur.`
                : `« ${candidate} » n’est pas une origine valide (schéma et domaine attendus).`,
          },
        ]);
      }

      // Deduplicated after normalisation, so https://x.ma and https://x.ma/
      // do not both occupy a slot in a list capped at ten.
      if (!normalised.includes(verdict.origin)) normalised.push(verdict.origin);
    }

    if (input.enabled && normalised.length === 0) {
      throw ApiException.validation([
        {
          path: 'origins',
          message: 'Indiquez au moins une origine avant d’activer le widget.',
        },
      ]);
    }

    await this.db
      .update(hotels)
      .set({
        widgetEnabled: input.enabled,
        widgetOrigins: normalised,
        widgetTheme: input.theme,
      })
      .where(eq(hotels.id, hotelId));

    return { enabled: input.enabled, origins: normalised };
  }

  // ---------------------------------------------------------------------------
  // House selection (EF-238)
  // ---------------------------------------------------------------------------

  async addToSelection(hotelId: string, input: HotelSelectionInput) {
    await this.db
      .insert(hotelSelections)
      .values({
        hotelId,
        experienceId: input.experienceId,
        sortOrder: input.sortOrder,
        note: input.note ?? null,
      })
      .onConflictDoUpdate({
        target: [hotelSelections.hotelId, hotelSelections.experienceId],
        set: { sortOrder: input.sortOrder, note: input.note ?? null },
      });

    return { selected: true as const };
  }

  async removeFromSelection(hotelId: string, experienceId: string) {
    await this.db
      .delete(hotelSelections)
      .where(
        and(eq(hotelSelections.hotelId, hotelId), eq(hotelSelections.experienceId, experienceId)),
      );

    return { removed: true as const };
  }

  async listSelection(hotelId: string): Promise<HotelSelectionRow[]> {
    return this.db.execute<{
      experience_id: string;
      title: string;
      city: string;
      sort_order: number;
      note: string | null;
    }>(sql`
      SELECT sel.experience_id, coalesce(i.title, '') AS title, e.city,
             sel.sort_order, sel.note
      FROM hotel_selections sel
      JOIN experiences e ON e.id = sel.experience_id
      LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = 'fr'
      WHERE sel.hotel_id = ${hotelId}
      ORDER BY sel.sort_order, i.title
    `);
  }

  // ---------------------------------------------------------------------------
  // Dashboard (EF-237)
  // ---------------------------------------------------------------------------

  /**
   * What the establishment earned, and when it lands.
   *
   * Read from the bookings rather than from the ledger: an establishment wants
   * to see their own month, and the ledger is the platform's view of it. The
   * two are reconciled daily by the back-office, which is where a disagreement
   * belongs — not on a hotelier's screen.
   */
  async dashboard(hotelId: string, month: string): Promise<EstablishmentDashboard> {
    const [totals] = await this.db.execute<{
      bookings: number;
      gross_cents: string;
      commission_cents: string;
      cancelled: number;
    }>(sql`
      SELECT count(*) FILTER (WHERE b.status NOT IN (
               'CANCELLED_CUSTOMER','CANCELLED_OPERATOR','CANCELLED_MINPAX','CANCELLED_TIMEOUT'
             ))::int                                                  AS bookings,
             coalesce(sum(b.gross_amount_cents) FILTER (WHERE b.status NOT IN (
               'CANCELLED_CUSTOMER','CANCELLED_OPERATOR','CANCELLED_MINPAX','CANCELLED_TIMEOUT'
             )), 0)::text                                             AS gross_cents,
             coalesce(sum(b.hotel_commission_cents) FILTER (WHERE b.status NOT IN (
               'CANCELLED_CUSTOMER','CANCELLED_OPERATOR','CANCELLED_MINPAX','CANCELLED_TIMEOUT'
             )), 0)::text                                             AS commission_cents,
             count(*) FILTER (WHERE b.status IN (
               'CANCELLED_CUSTOMER','CANCELLED_OPERATOR','CANCELLED_MINPAX','CANCELLED_TIMEOUT'
             ))::int                                                  AS cancelled
      FROM bookings b
      JOIN orders o ON o.id = b.order_id
      WHERE o.hotel_id = ${hotelId}
        AND to_char(b.confirmed_at AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM') = ${month}
    `);

    const upcoming = await this.db.execute<{
      reference: string;
      title: string;
      starts_at: Date;
      pax: number;
      hotel_commission_cents: number;
    }>(sql`
      SELECT b.reference, coalesce(i.title, '') AS title, s.starts_at,
             (b.pax_adult + b.pax_child) AS pax, b.hotel_commission_cents
      FROM bookings b
      JOIN orders o ON o.id = b.order_id
      JOIN availability_slots s ON s.id = b.slot_id
      LEFT JOIN experience_i18n i ON i.experience_id = b.experience_id AND i.lang = 'fr'
      WHERE o.hotel_id = ${hotelId}
        AND s.starts_at >= now()
        AND b.status = 'CONFIRMED'
      ORDER BY s.starts_at
      LIMIT 50
    `);

    return {
      month,
      bookings: Number(totals?.bookings ?? 0),
      cancelled: Number(totals?.cancelled ?? 0),
      grossCents: Number(totals?.gross_cents ?? 0),
      // What the establishment is owed for the month. Zero on widget bookings
      // by design — that channel is paid for by the subscription.
      commissionCents: Number(totals?.commission_cents ?? 0),
      upcoming,
    };
  }
}
