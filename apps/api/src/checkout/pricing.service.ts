import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { CartLineInput } from '@aslivo/contracts';
import {
  applyPromotion,
  payingHeadcount,
  priceCart,
  quote,
  surchargeFor,
  totalHeadcount,
  validateCart,
  type CartLine,
  type DateSurcharge,
  type PriceBreakdown,
  type PricedCart,
  type Promotion,
  type PromotionRefusal,
} from '@aslivo/domain';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { CatalogService } from '../catalog/catalog.service';

/**
 * Turning a basket of slot ids into a price.
 *
 * One service, used by both the quote route and order creation, and that is the
 * point. The quote a traveller sees and the amount they are charged must come
 * from the same code path — two paths that agree today are two paths that will
 * disagree the first time one of them is changed, and the traveller finds out
 * at the moment they pay.
 *
 * Nothing here reserves anything. Pricing and holding seats are deliberately
 * separate: a traveller adjusting party size or trying a code would otherwise
 * take seats out of inventory on every keystroke.
 */

/** Commission rates. Constants until the back office manages them per operator. */
const STANDARD_RATE_BPS = 2000;
const CONCIERGE_RATE_BPS = 2200;

export interface ResolvedLine {
  ref: string;
  slotId: string;
  experienceId: string;
  experienceSlug: string;
  title: string;
  operatorId: string;
  startsAt: Date;
  adults: number;
  children: number;
  infants: number;
  /**
   * Seats consumed: infants are carried, not seated.
   *
   * For a private booking this is the departure's whole capacity, not the
   * party — exclusivity is bought by taking every seat, and it has to be taken
   * under the same lock as any other booking or two "private" parties end up on
   * the same minibus (EF-110).
   */
  pax: number;
  /** Bought as a private departure. */
  isPrivate: boolean;
  breakdown: PriceBreakdown;
  surcharge: { label: string; totalCents: number } | null;
  grossAmountCents: number;
}

export interface PricedBasket {
  lines: ResolvedLine[];
  cart: PricedCart;
  promotion:
    | { applied: true; promotionId: string; code: string; operatorFundedCents: number }
    | { applied: false; reason: PromotionRefusal }
    | null;
}

export interface PriceBasketInput {
  language?: string;
  lines: CartLineInput[];
  isResident: boolean;
  promoCode?: string;
  /** The operator whose share link brought the traveller here, if any. */
  viaOperatorId?: string;
  /**
   * `WIDGET` when an establishment's embed sent the traveller here.
   *
   * Both rates are the standard online one — a widget booking earns no rebate,
   * the subscription having already paid for that channel — so this changes
   * what the line records, not what anybody is charged.
   */
  channel?: 'WEB' | 'WIDGET';
  now?: Date;
}

@Injectable()
export class CheckoutPricingService {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly catalog: CatalogService,
  ) {}

  async price(input: PriceBasketInput): Promise<PricedBasket> {
    const now = input.now ?? new Date();
    const channel = input.channel ?? 'WEB';

    // Structural validity first — an empty basket, two lines on one departure,
    // more lines than an order may carry — before any database work.
    const shape = validateCart(
      input.lines.map((line, index) => ({
        ref: `l${index}`,
        operatorId: '',
        experienceId: '',
        slotId: line.slotId,
        pax: payingHeadcount({
          adults: line.adults,
          children: line.children,
          infants: line.infants,
        }),
        grossAmountCents: 0,
        channel,
        viaOperatorOwnLink: false,
      })),
    );

    if (!shape.ok) {
      throw new ApiException('VALIDATION_FAILED', `Basket refused: ${shape.reason}`);
    }

    const resolved: ResolvedLine[] = [];

    for (const [index, line] of input.lines.entries()) {
      resolved.push(await this.resolveLine(`l${index}`, line, input.isResident, input.language));
    }

    const cartLines: CartLine[] = resolved.map((line) => ({
      ref: line.ref,
      operatorId: line.operatorId,
      experienceId: line.experienceId,
      slotId: line.slotId,
      pax: line.pax,
      grossAmountCents: line.grossAmountCents,
      channel,
      // Zero commission applies to the operator's *own* link, per line. A cart
      // entered through operator A's link containing operator B's experience
      // pays B's full rate — which is RG-203, and the reason the flag is
      // resolved here rather than once for the order.
      viaOperatorOwnLink: input.viaOperatorId === line.operatorId,
    }));

    const promotionOutcome = input.promoCode
      ? await this.resolvePromotion(input.promoCode, resolved, now)
      : null;

    const eligible = promotionOutcome?.eligibleRefs;
    const discountCents = promotionOutcome?.result.applied
      ? promotionOutcome.result.split.discountCents
      : 0;

    const cart = priceCart(
      cartLines,
      {
        standardRateBps: STANDARD_RATE_BPS,
        conciergeRateBps: CONCIERGE_RATE_BPS,
        // No rebate on either channel this service prices. On the web there is
        // no establishment at all; on a widget there is one, but nobody at that
        // establishment recommended anything — the subscription is what pays
        // for that channel, and a rebate on top would pay twice for one
        // acquisition.
        hotelRebateBps: 0,
      },
      discountCents,
      eligible,
    );

    return {
      lines: resolved,
      cart,
      promotion: promotionOutcome
        ? promotionOutcome.result.applied
          ? {
              applied: true as const,
              promotionId: promotionOutcome.result.promotionId,
              code: promotionOutcome.result.code,
              operatorFundedCents: promotionOutcome.result.split.operatorCents,
            }
          : { applied: false as const, reason: promotionOutcome.result.reason }
        : null,
    };
  }

  /**
   * One line: the departure, the party, and what it costs.
   *
   * The departure is re-read here rather than trusted from the client, and it
   * is re-read at hold time too. Neither is redundant: this read gives a price,
   * the one under the lock gives a seat, and a departure that closes between
   * them must fail at the second — where failing is free — rather than here.
   */
  private async resolveLine(
    ref: string,
    line: CartLineInput,
    isResident: boolean,
    language = 'fr',
  ): Promise<ResolvedLine> {
    const rows = await this.db.execute<{
      slot_id: string;
      starts_at: string;
      seats_remaining: number;
      experience_id: string;
      slug: string;
      title: string;
      operator_id: string;
      min_pax: number;
      max_pax: number;
      privatisable: boolean;
      capacity_total: number;
      capacity_taken: number;
    }>(sql`
      SELECT s.id AS slot_id, s.starts_at,
             (s.capacity_total - s.capacity_held - s.capacity_booked - s.capacity_external)
               AS seats_remaining,
             e.id AS experience_id, e.slug, e.operator_id, e.min_pax, e.max_pax,
             e.privatisable,
             s.capacity_total,
             (s.capacity_held + s.capacity_booked + s.capacity_external) AS capacity_taken,
             coalesce(i.title, e.slug) AS title
      FROM availability_slots s
      JOIN experiences e ON e.id = s.experience_id
      LEFT JOIN LATERAL (SELECT title FROM experience_i18n WHERE experience_id=e.id AND lang IN (${language}::language,'fr') ORDER BY (lang=${language}::language) DESC LIMIT 1) i ON true
      WHERE s.id = ${line.slotId}
        AND s.status = 'OPEN'
        AND e.status = 'ACTIVE'
        AND e.deleted_at IS NULL
        AND s.starts_at > now() + make_interval(mins => s.cutoff_minutes)
    `);

    const slot = rows[0];
    // A closed departure, a delisted experience and a slot in the past are all
    // "not bookable", and saying which would tell an anonymous caller about an
    // operator's compliance state.
    if (!slot) throw ApiException.notFound('Departure');

    const party = { adults: line.adults, children: line.children, infants: line.infants };
    const partyPax = payingHeadcount(party);

    if (partyPax < Number(slot.min_pax) || partyPax > Number(slot.max_pax)) {
      throw new ApiException(
        'VALIDATION_FAILED',
        `Cette expérience accueille entre ${slot.min_pax} et ${slot.max_pax} personnes.`,
      );
    }

    if (line.private && !slot.privatisable) {
      throw new ApiException('VALIDATION_FAILED', 'Cette expérience ne se privatise pas.');
    }

    // A private departure is the whole departure. Anything already taken — a
    // booking, a live hold, seats sold off-platform — means there is no
    // exclusivity left to sell, and saying so now is better than taking the
    // money and explaining it at the meeting point.
    if (line.private && Number(slot.capacity_taken) > 0) {
      throw new ApiException(
        'VALIDATION_FAILED',
        'Ce départ a déjà des participants : il ne peut plus être privatisé.',
      );
    }

    // Seats consumed. The party is still who is coming — the guide needs
    // that — but exclusivity is bought by taking every seat.
    const pax = line.private ? Number(slot.capacity_total) : partyPax;

    const startsAt = new Date(slot.starts_at);
    const rules = await this.catalog.loadPricingRules(slot.experience_id);

    const priced = quote({
      rules,
      party,
      departureDate: startsAt,
      // Declared by the traveller, verified at the meeting point. Resident
      // pricing falls back to the standard fare when no resident rule exists,
      // rather than refusing a price (EF-108).
      // Priced as a private sale, and never falling back to the standard fare:
      // the domain refuses instead, rather than selling a whole minibus for the
      // price of the seats the party happened to fill.
      audience: line.private ? 'PRIVATE' : isResident ? 'RESIDENT_MA' : 'STANDARD',
    });

    if (!priced.ok) {
      throw new ApiException(
        'VALIDATION_FAILED',
        'Aucun tarif disponible pour ce groupe à cette date.',
      );
    }

    // A surcharge is per person, on top of the resolved fare, and it uses the
    // total headcount rather than the paying one — an infant occupies a place
    // in a minibus on New Year's Eve even though they pay no fare.
    const surcharges = await this.loadSurcharges(slot.experience_id);
    // Divided by the party, not by the seats bought out. A private booking of
    // four on a twelve-seat minibus has a per-person cost of a quarter of the
    // private rate, and dividing by twelve would make a percentage surcharge
    // one third of what it should be.
    const unitCents = Math.round(priced.breakdown.totalCents / Math.max(partyPax, 1));
    const applied = surchargeFor(surcharges, startsAt, unitCents);
    const surchargeCents = applied ? applied.perPersonCents * totalHeadcount(party) : 0;

    return {
      ref,
      slotId: slot.slot_id,
      experienceId: slot.experience_id,
      experienceSlug: slot.slug,
      title: slot.title,
      operatorId: slot.operator_id,
      startsAt,
      adults: line.adults,
      children: line.children,
      infants: line.infants,
      pax,
      isPrivate: line.private,
      breakdown: priced.breakdown,
      surcharge: applied ? { label: applied.label, totalCents: surchargeCents } : null,
      grossAmountCents: priced.breakdown.totalCents + surchargeCents,
    };
  }

  private async loadSurcharges(experienceId: string): Promise<DateSurcharge[]> {
    const rows = await this.db.execute<{
      id: string;
      label: string;
      valid_from: string;
      valid_to: string;
      rate_bps: number | null;
      amount_cents: number | null;
    }>(sql`
      SELECT id, label, valid_from, valid_to, rate_bps, amount_cents
      FROM date_surcharges WHERE experience_id = ${experienceId}
    `);

    return rows.map((row) => ({
      id: row.id,
      label: row.label,
      // Raw `execute` returns dates as strings; the domain compares Dates.
      from: new Date(row.valid_from),
      to: new Date(row.valid_to),
      rateBps: row.rate_bps === null ? null : Number(row.rate_bps),
      amountCents: row.amount_cents === null ? null : Number(row.amount_cents),
    }));
  }

  /**
   * A code, and which lines it covers.
   *
   * A code restricted to one experience applies to that experience's lines and
   * to nothing else in the basket — not to the whole basket, and not refused
   * outright because the basket contains something else. Both alternatives are
   * defensible until you cancel a line: refusing outright makes the code
   * useless in a cart, and applying it basket-wide would refund part of a
   * discount against a line that never earned it.
   */
  private async resolvePromotion(
    code: string,
    lines: ResolvedLine[],
    now: Date,
  ): Promise<{
    result: ReturnType<typeof applyPromotion>;
    eligibleRefs: ReadonlySet<string> | undefined;
  }> {
    const rows = await this.db.execute<{
      id: string;
      code: string;
      rate_bps: number | null;
      amount_cents: number | null;
      valid_from: string | null;
      valid_to: string | null;
      max_redemptions: number | null;
      redemptions: number;
      min_order_cents: number | null;
      experience_id: string | null;
      funding: Promotion['funding'];
      operator_funded_bps: number;
      active: boolean;
    }>(sql`
      SELECT id, code, rate_bps, amount_cents, valid_from, valid_to,
             max_redemptions, redemptions + (SELECT count(*) FROM orders WHERE promotion_id=promotions.id AND status='PENDING' AND EXISTS (SELECT 1 FROM capacity_holds h WHERE h.order_id=orders.id AND h.released_at IS NULL)) AS redemptions, min_order_cents, experience_id,
             funding, operator_funded_bps, active
      FROM promotions WHERE code = ${code.trim().toUpperCase()}
    `);

    const row = rows[0];

    if (!row) {
      return { result: { applied: false, reason: 'UNKNOWN_CODE' }, eligibleRefs: undefined };
    }

    const promotion: Promotion = {
      id: row.id,
      code: row.code,
      rateBps: row.rate_bps === null ? null : Number(row.rate_bps),
      amountCents: row.amount_cents === null ? null : Number(row.amount_cents),
      validFrom: row.valid_from ? new Date(row.valid_from) : null,
      validTo: row.valid_to ? new Date(row.valid_to) : null,
      maxRedemptions: row.max_redemptions === null ? null : Number(row.max_redemptions),
      redemptions: Number(row.redemptions),
      minOrderCents: row.min_order_cents === null ? null : Number(row.min_order_cents),
      experienceId: row.experience_id,
      funding: row.funding,
      operatorFundedBps: Number(row.operator_funded_bps),
      active: row.active,
    };

    const covered = promotion.experienceId
      ? lines.filter((line) => line.experienceId === promotion.experienceId)
      : lines;

    if (covered.length === 0) {
      return { result: { applied: false, reason: 'WRONG_EXPERIENCE' }, eligibleRefs: undefined };
    }

    const eligibleGross = covered.reduce((sum, line) => sum + line.grossAmountCents, 0);

    const result = applyPromotion(promotion, {
      grossAmountCents: eligibleGross,
      departureDate: covered[0]!.startsAt,
      // Already narrowed to the covered lines above, so this satisfies the
      // domain's own check rather than re-deciding it.
      experienceId: promotion.experienceId ?? covered[0]!.experienceId,
      now,
    });

    return {
      result,
      eligibleRefs: promotion.experienceId ? new Set(covered.map((line) => line.ref)) : undefined,
    };
  }
}
