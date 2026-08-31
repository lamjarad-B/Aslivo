import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  AvailabilityRepository,
  dateSurcharges,
  experienceResources,
  experiences,
  promotions,
  resources,
} from '@aslivo/database';
import {
  DEFAULT_POLICY,
  applyPromotion,
  evaluateReschedule,
  type Promotion,
  type PromotionRefusal,
  type RescheduleRefusal,
} from '@aslivo/domain';
import type {
  PromotionCreate,
  PromotionQuote,
  ResourceAssignment,
  ResourceCreate,
  SurchargeCreate,
} from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * The operator's fleet and roster, the campaigns, and date changes.
 *
 * Every refusal below is named. "Invalid" tells a traveller nothing they can
 * act on, and the reason is nearly always something they can: the code started
 * yesterday, the basket is below the floor, the departure they want is dearer.
 */

const PROMOTION_MESSAGES: Record<PromotionRefusal, string> = {
  UNKNOWN_CODE: 'Ce code n’existe pas.',
  INACTIVE: 'Ce code n’est plus actif.',
  NOT_STARTED: 'Ce code n’est pas encore valable.',
  EXPIRED: 'Ce code a expiré.',
  EXHAUSTED: 'Ce code a atteint son nombre maximal d’utilisations.',
  BELOW_MINIMUM: 'Le montant de la réservation est inférieur au minimum requis.',
  WRONG_EXPERIENCE: 'Ce code ne s’applique pas à cette expérience.',
};

const RESCHEDULE_MESSAGES: Record<RescheduleRefusal, string> = {
  NOT_CONFIRMED: 'Cette réservation n’est pas active.',
  ALREADY_EXECUTED: 'Cette prestation a déjà eu lieu.',
  DEPARTED: 'Le départ initial est passé.',
  SAME_SLOT: 'C’est le départ déjà réservé.',
  TARGET_IN_PAST: 'Ce départ est passé.',
  TOO_LATE: 'Il est trop tard pour changer de date. Contactez le prestataire.',
  LIMIT_REACHED:
    'Cette réservation a déjà été déplacée une fois. Contactez le prestataire pour un ' +
    'nouveau changement.',
  PRICE_INCREASED:
    'Ce départ est plus cher que celui réservé. Annulez et réservez à nouveau, ou ' +
    'contactez le prestataire.',
  DIFFERENT_EXPERIENCE: 'Un changement de date ne peut pas changer d’expérience.',
};

/**
 * One committed departure, from a resource's point of view.
 *
 * Named explicitly rather than inferred: the driver's row type cannot be
 * referenced across package boundaries, and an inferred return here would make
 * the whole service untypeable from the API.
 */
export interface ResourceCalendarRow {
  resource_id: string;
  resource_name: string;
  kind: string;
  capacity: number;
  slot_id: string;
  experience_id: string;
  starts_at: Date;
  ends_at: Date;
  units: number;
  seats_booked: number;
}

@Injectable()
export class ResourceService {
  private readonly logger = new Logger(ResourceService.name);
  private readonly availability: AvailabilityRepository;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    this.availability = new AvailabilityRepository(db);
  }

  // ---------------------------------------------------------------------------
  // Fleet and roster (EF-127)
  // ---------------------------------------------------------------------------

  async createResource(operatorId: string, input: ResourceCreate) {
    const [created] = await this.db
      .insert(resources)
      .values({
        operatorId,
        kind: input.kind,
        name: input.name,
        capacity: input.capacity,
        seats: input.seats ?? null,
      })
      .returning({ id: resources.id });

    return { id: created!.id };
  }

  async listResources(operatorId: string) {
    return this.db
      .select({
        id: resources.id,
        kind: resources.kind,
        name: resources.name,
        capacity: resources.capacity,
        seats: resources.seats,
        active: resources.active,
      })
      .from(resources)
      .where(eq(resources.operatorId, operatorId));
  }

  /**
   * Attaches a resource to an experience.
   *
   * Both are checked against the signed-in operator inside the query rather
   * than afterwards: an operator attaching their own minibus to somebody else's
   * experience would silently constrain a stranger's departures.
   */
  async assignResource(operatorId: string, resourceId: string, input: ResourceAssignment) {
    const [owned] = await this.db.execute<{ ok: boolean }>(sql`
      SELECT
        EXISTS (SELECT 1 FROM resources r
                WHERE r.id = ${resourceId} AND r.operator_id = ${operatorId})
        AND
        EXISTS (SELECT 1 FROM experiences e
                WHERE e.id = ${input.experienceId} AND e.operator_id = ${operatorId})
        AS ok
    `);

    if (!owned?.ok) throw ApiException.notFound('Resource');

    await this.db
      .insert(experienceResources)
      .values({ experienceId: input.experienceId, resourceId, units: input.units })
      .onConflictDoUpdate({
        target: [experienceResources.experienceId, experienceResources.resourceId],
        set: { units: input.units },
      });

    return { assigned: true as const };
  }

  /**
   * The calendar an operator plans against.
   *
   * One row per committed departure per resource, plus whether that moment is
   * over-committed. Read from the allocations rather than from the bookings:
   * the allocation is what actually reserves the vehicle, and a departure with
   * no passengers yet still holds one.
   */
  async resourceCalendar(
    operatorId: string,
    from: string,
    to: string,
  ): Promise<ResourceCalendarRow[]> {
    return this.db.execute<{
      resource_id: string;
      resource_name: string;
      kind: string;
      capacity: number;
      slot_id: string;
      experience_id: string;
      starts_at: Date;
      ends_at: Date;
      units: number;
      seats_booked: number;
    }>(sql`
      SELECT r.id            AS resource_id,
             r.name          AS resource_name,
             r.kind::text    AS kind,
             r.capacity      AS capacity,
             a.slot_id       AS slot_id,
             s.experience_id AS experience_id,
             a.starts_at     AS starts_at,
             a.ends_at       AS ends_at,
             a.units         AS units,
             s.capacity_booked AS seats_booked
      FROM resource_allocations a
      JOIN resources r ON r.id = a.resource_id
      JOIN availability_slots s ON s.id = a.slot_id
      WHERE r.operator_id = ${operatorId}
        AND a.starts_at >= ${from}::timestamptz
        AND a.starts_at <  ${to}::timestamptz
      ORDER BY a.starts_at, r.name
    `);
  }

  /** Moments where more is committed than exists (EF-212). */
  async conflicts(operatorId: string) {
    return this.availability.resourceConflicts(operatorId);
  }

  // ---------------------------------------------------------------------------
  // Surcharges (EF-110)
  // ---------------------------------------------------------------------------

  async createSurcharge(operatorId: string, input: SurchargeCreate) {
    const [owned] = await this.db
      .select({ id: experiences.id })
      .from(experiences)
      .where(and(eq(experiences.id, input.experienceId), eq(experiences.operatorId, operatorId)))
      .limit(1);

    if (!owned) throw ApiException.notFound('Experience');

    try {
      const [created] = await this.db
        .insert(dateSurcharges)
        .values({
          experienceId: input.experienceId,
          label: input.label,
          validFrom: input.validFrom,
          validTo: input.validTo,
          rateBps: input.rateBps ?? null,
          amountCents: input.amountCents ?? null,
        })
        .returning({ id: dateSurcharges.id });

      return { id: created!.id };
    } catch (error) {
      const message = (error as { cause?: { message?: string } }).cause?.message ?? '';

      // The exclusion constraint. Two applicable premiums on one date make the
      // price ambiguous, and an ambiguous price is a customer charged wrongly.
      if (message.includes('date_surcharges_no_overlap')) {
        throw ApiException.conflict(
          'Une surcharge existe déjà sur cette période pour cette expérience.',
        );
      }

      throw error;
    }
  }

  async listSurcharges(operatorId: string, experienceId: string) {
    return this.db
      .select({
        id: dateSurcharges.id,
        label: dateSurcharges.label,
        validFrom: dateSurcharges.validFrom,
        validTo: dateSurcharges.validTo,
        rateBps: dateSurcharges.rateBps,
        amountCents: dateSurcharges.amountCents,
      })
      .from(dateSurcharges)
      .innerJoin(experiences, eq(experiences.id, dateSurcharges.experienceId))
      .where(
        and(eq(dateSurcharges.experienceId, experienceId), eq(experiences.operatorId, operatorId)),
      );
  }

  // ---------------------------------------------------------------------------
  // Promotions (EF-168, EF-303)
  // ---------------------------------------------------------------------------

  async createPromotion(input: PromotionCreate, createdBy: string) {
    const [created] = await this.db
      .insert(promotions)
      .values({
        code: input.code,
        label: input.label,
        rateBps: input.rateBps ?? null,
        amountCents: input.amountCents ?? null,
        validFrom: input.validFrom ? new Date(input.validFrom) : null,
        validTo: input.validTo ? new Date(input.validTo) : null,
        maxRedemptions: input.maxRedemptions ?? null,
        minOrderCents: input.minOrderCents ?? null,
        experienceId: input.experienceId ?? null,
        funding: input.funding,
        operatorFundedBps: input.operatorFundedBps,
        createdBy,
      })
      .returning({ id: promotions.id, code: promotions.code });

    return created!;
  }

  /**
   * Tells a traveller what a code is worth, before they commit.
   *
   * Quoting only. Nothing is reserved and no redemption is recorded — a code
   * checked ten times must not consume ten of a capped campaign.
   */
  async quotePromotion(input: PromotionQuote, now = new Date()) {
    const [row] = await this.db
      .select()
      .from(promotions)
      .where(eq(promotions.code, input.code))
      .limit(1);

    const promotion: Promotion | null = row
      ? {
          id: row.id,
          code: row.code,
          rateBps: row.rateBps,
          amountCents: row.amountCents,
          validFrom: row.validFrom,
          validTo: row.validTo,
          maxRedemptions: row.maxRedemptions,
          redemptions: row.redemptions,
          minOrderCents: row.minOrderCents,
          experienceId: row.experienceId,
          funding: row.funding,
          operatorFundedBps: row.operatorFundedBps,
          active: row.active,
        }
      : null;

    const result = applyPromotion(promotion, {
      grossAmountCents: input.grossAmountCents,
      departureDate: now,
      experienceId: input.experienceId,
      now,
    });

    if (!result.applied) {
      throw new ApiException('CHANGE_NOT_ALLOWED', PROMOTION_MESSAGES[result.reason]);
    }

    // The funding split is deliberately not returned: which side pays is
    // between the platform and the operator, and a traveller shown "your
    // operator funded 40 % of this" learns something that is none of their
    // business and that they may repeat back to the operator.
    return { code: result.code, discountCents: result.split.discountCents };
  }

  // ---------------------------------------------------------------------------
  // Date change (EF-167)
  // ---------------------------------------------------------------------------

  /**
   * Moves a booking to another departure.
   *
   * Decided in the domain, executed in one transaction by the repository: the
   * new seat is taken before the old is released, so a traveller never ends up
   * with neither.
   */
  async reschedule(
    bookingReference: string,
    shortCode: string,
    targetSlotId: string,
    now = new Date(),
  ) {
    const [row] = await this.db.execute<{
      booking_id: string;
      status: string;
      moves_used: number;
      pax: number;
      gross_amount_cents: number;
      current_slot_id: string;
      current_starts_at: string;
      current_experience_id: string;
      target_starts_at: string | null;
      target_experience_id: string | null;
      target_unit_cents: string | null;
      free_until_hours: number;
    }>(sql`
      SELECT b.id                                   AS booking_id,
             b.status::text                         AS status,
             b.moves_used                           AS moves_used,
             (b.pax_adult + b.pax_child)            AS pax,
             b.gross_amount_cents                   AS gross_amount_cents,
             b.slot_id                              AS current_slot_id,
             cur.starts_at                          AS current_starts_at,
             cur.experience_id                      AS current_experience_id,
             tgt.starts_at                          AS target_starts_at,
             tgt.experience_id                      AS target_experience_id,
             (
               SELECT pr.price_adult_cents FROM pricing_rules pr
               WHERE pr.experience_id = tgt.experience_id AND pr.audience = 'STANDARD'
                 AND (pr.valid_from IS NULL
                      OR pr.valid_from <= (tgt.starts_at AT TIME ZONE 'Africa/Casablanca')::date)
                 AND (pr.valid_to IS NULL
                      OR pr.valid_to   >= (tgt.starts_at AT TIME ZONE 'Africa/Casablanca')::date)
               ORDER BY pr.priority DESC LIMIT 1
             )::text                                AS target_unit_cents,
             e.cancellation_hours                   AS free_until_hours
      FROM bookings b
      JOIN availability_slots cur ON cur.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      LEFT JOIN availability_slots tgt ON tgt.id = ${targetSlotId}
      JOIN vouchers v ON v.booking_id = b.id
      -- Reference *and* code, exactly as the voucher endpoint demands them.
      -- The reference alone comes from a sequence; the pair is the capability
      -- the traveller was actually given.
      WHERE b.reference = ${bookingReference.toUpperCase()} AND v.short_code = ${shortCode}
    `);

    if (!row) throw ApiException.notFound('Booking');
    if (!row.target_starts_at || !row.target_experience_id) {
      throw ApiException.notFound('Departure');
    }

    const pax = Number(row.pax);
    // A departure with no resolvable price cannot be quoted, and a move onto it
    // would leave the booking pointing at something unpriceable.
    const targetPriceCents =
      row.target_unit_cents === null
        ? Number.MAX_SAFE_INTEGER
        : Number(row.target_unit_cents) * pax;

    const verdict = evaluateReschedule(
      {
        status: row.status as 'CONFIRMED',
        movesUsed: Number(row.moves_used),
        currentSlotId: row.current_slot_id,
        // Constructed rather than passed through. A raw `execute` returns
        // timestamps as strings — column type mapping only happens for the
        // query builder — and the domain compares them arithmetically, so a
        // string arrives as a value with no `getTime` and the whole call throws
        // rather than misbehaving quietly.
        currentStartsAt: new Date(row.current_starts_at),
        currentExperienceId: row.current_experience_id,
        targetSlotId,
        targetStartsAt: new Date(row.target_starts_at),
        targetExperienceId: row.target_experience_id,
        paidCents: Number(row.gross_amount_cents),
        targetPriceCents,
        policy: {
          freeUntilHoursBefore: Number(row.free_until_hours) || DEFAULT_POLICY.freeUntilHoursBefore,
        },
      },
      now,
    );

    if (!verdict.allowed) {
      throw new ApiException('CHANGE_NOT_ALLOWED', RESCHEDULE_MESSAGES[verdict.reason]);
    }

    const moved = await this.availability.moveBooking({
      bookingId: row.booking_id,
      fromSlotId: row.current_slot_id,
      toSlotId: targetSlotId,
      pax,
    });

    if (!moved.moved) {
      throw new ApiException(
        'CHANGE_NOT_ALLOWED',
        moved.reason === 'NOT_ENOUGH_SEATS'
          ? 'Ce départ est complet.'
          : 'Ce départ n’est pas ouvert à la réservation.',
      );
    }

    // Moved, then recorded. Written after the move so a failed one leaves no
    // trace of a change that did not happen.
    //
    // The status does not change — a moved booking is still confirmed — so
    // both sides of the transition carry it, and the detail lives in the
    // metadata. `booking_events` is append-only, which is what makes this the
    // record of what happened rather than a log that can be tidied.
    await this.db.execute(sql`
      INSERT INTO booking_events (booking_id, from_status, to_status, actor_type, reason, metadata)
      VALUES (${row.booking_id}, 'CONFIRMED', 'CONFIRMED', 'CUSTOMER', 'RESCHEDULED',
              ${JSON.stringify({
                from: row.current_slot_id,
                to: targetSlotId,
                refundCents: verdict.refundCents,
              })}::jsonb)
    `);

    if (verdict.refundCents > 0) {
      this.logger.log(
        { bookingId: row.booking_id, refundCents: verdict.refundCents },
        'Date change owes the traveller the price difference',
      );
    }

    return {
      moved: true as const,
      refundCents: verdict.refundCents,
      free: verdict.free,
    };
  }
}
