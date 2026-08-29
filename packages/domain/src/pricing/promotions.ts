/**
 * Date surcharges and promotional codes.
 *
 * Both move the price a traveller pays, and neither may move what the operator
 * is paid — that is the invariant the whole model rests on. An operator who
 * discovers a marketing campaign reduced their payout stops trusting the
 * platform, and operator trust is the asset.
 *
 * So a discount is a **platform cost** by default: the operator is credited the
 * full agreed amount and the discount is debited against the platform's
 * commission. Co-funding exists, but only where an operator asked for it — a
 * campaign they opted into for their own low season — and never as a default.
 */

// -----------------------------------------------------------------------------
// Date surcharges (EF-110)
// -----------------------------------------------------------------------------

/**
 * A premium on specific dates.
 *
 * Distinct from a seasonal pricing rule on purpose. A season is a period with
 * its own price list; a surcharge is "this weekend costs fifteen percent more"
 * without restating every fare. Expressing New Year's Eve as a full pricing
 * rule would mean duplicating the adult, child, infant and group prices to
 * change one number, and then keeping the copies in step for ever.
 */
export interface DateSurcharge {
  id: string;
  /** Inclusive. */
  from: Date;
  to: Date;
  /** Exactly one of the two is set. */
  rateBps: number | null;
  amountCents: number | null;
  label: string;
}

export type SurchargeApplication = {
  surchargeId: string;
  label: string;
  /** Added to the per-person price, in centimes. */
  perPersonCents: number;
};

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * The surcharge that applies on a departure date, if any.
 *
 * At most one. Overlapping surcharges are refused by the database for the same
 * reason overlapping pricing rules are: two applicable premiums make the price
 * ambiguous, and an ambiguous price is a customer charged the wrong amount.
 */
export function surchargeFor(
  surcharges: DateSurcharge[],
  departureDate: Date,
  unitPriceCents: number,
): SurchargeApplication | null {
  const day = startOfUtcDay(departureDate);

  const applicable = surcharges.find(
    (surcharge) => day >= startOfUtcDay(surcharge.from) && day <= startOfUtcDay(surcharge.to),
  );

  if (!applicable) return null;

  // A rate is resolved against the price it applies to, and rounded once. A
  // flat amount is taken as given.
  const perPersonCents =
    applicable.amountCents !== null
      ? applicable.amountCents
      : Math.round((unitPriceCents * (applicable.rateBps ?? 0)) / 10_000);

  if (perPersonCents === 0) return null;

  return { surchargeId: applicable.id, label: applicable.label, perPersonCents };
}

// -----------------------------------------------------------------------------
// Promotions (EF-168, EF-303)
// -----------------------------------------------------------------------------

export type PromotionFunding = 'PLATFORM' | 'OPERATOR' | 'SHARED';

export interface Promotion {
  id: string;
  code: string;
  /** Exactly one of the two is set. */
  rateBps: number | null;
  amountCents: number | null;

  validFrom: Date | null;
  validTo: Date | null;

  /** Null means unlimited. */
  maxRedemptions: number | null;
  redemptions: number;

  /** Below this, the code does not apply. Null means no floor. */
  minOrderCents: number | null;

  /** Restricted to one experience, or platform-wide when null. */
  experienceId: string | null;

  funding: PromotionFunding;
  /** Under SHARED, the operator's share in basis points of the discount. */
  operatorFundedBps: number;

  active: boolean;
}

export type PromotionRefusal =
  | 'UNKNOWN_CODE'
  | 'INACTIVE'
  | 'NOT_STARTED'
  | 'EXPIRED'
  | 'EXHAUSTED'
  | 'BELOW_MINIMUM'
  | 'WRONG_EXPERIENCE';

export interface DiscountSplit {
  /** What the traveller saves. */
  discountCents: number;
  /** Of that, what the platform absorbs. */
  platformCents: number;
  /** Of that, what the operator agreed to absorb. Zero unless SHARED/OPERATOR. */
  operatorCents: number;
}

export type PromotionResult =
  | { applied: true; promotionId: string; code: string; split: DiscountSplit }
  | { applied: false; reason: PromotionRefusal };

/**
 * Applies a code to an order total.
 *
 * Every refusal is named rather than collapsed into "invalid code". A traveller
 * told only that is left guessing, and the reason is usually actionable —
 * the code started yesterday, or the basket is below the floor.
 */
export function applyPromotion(
  promotion: Promotion | null,
  input: { grossAmountCents: number; departureDate: Date; experienceId: string; now: Date },
): PromotionResult {
  if (!promotion) return { applied: false, reason: 'UNKNOWN_CODE' };
  if (!promotion.active) return { applied: false, reason: 'INACTIVE' };

  // Validity follows the moment of booking, not the departure. A code that
  // runs through March is a March campaign; whether the trip is in August is
  // not what the campaign was measuring.
  if (promotion.validFrom && input.now < promotion.validFrom) {
    return { applied: false, reason: 'NOT_STARTED' };
  }
  if (promotion.validTo && input.now > promotion.validTo) {
    return { applied: false, reason: 'EXPIRED' };
  }

  if (promotion.maxRedemptions !== null && promotion.redemptions >= promotion.maxRedemptions) {
    return { applied: false, reason: 'EXHAUSTED' };
  }

  if (promotion.experienceId && promotion.experienceId !== input.experienceId) {
    return { applied: false, reason: 'WRONG_EXPERIENCE' };
  }

  if (promotion.minOrderCents !== null && input.grossAmountCents < promotion.minOrderCents) {
    return { applied: false, reason: 'BELOW_MINIMUM' };
  }

  const raw =
    promotion.amountCents !== null
      ? promotion.amountCents
      : Math.round((input.grossAmountCents * (promotion.rateBps ?? 0)) / 10_000);

  // Never more than the booking. A fixed-amount code on a cheap experience
  // would otherwise produce a negative total, and a negative total becomes a
  // ledger entry that has to be offset by another one somebody first notices.
  const discountCents = Math.max(0, Math.min(raw, input.grossAmountCents));

  if (discountCents === 0) return { applied: false, reason: 'BELOW_MINIMUM' };

  return {
    applied: true,
    promotionId: promotion.id,
    code: promotion.code,
    split: splitFunding(discountCents, promotion),
  };
}

/**
 * Who pays for the discount.
 *
 * The platform, unless the operator agreed otherwise. Rounding goes to the
 * platform: the operator's share is computed and the remainder absorbed here,
 * so a rounding centime never lands on the side that did not choose the
 * campaign.
 */
export function splitFunding(discountCents: number, promotion: Promotion): DiscountSplit {
  if (promotion.funding === 'PLATFORM') {
    return { discountCents, platformCents: discountCents, operatorCents: 0 };
  }

  if (promotion.funding === 'OPERATOR') {
    return { discountCents, platformCents: 0, operatorCents: discountCents };
  }

  const operatorCents = Math.min(
    discountCents,
    Math.round((discountCents * promotion.operatorFundedBps) / 10_000),
  );

  return {
    discountCents,
    platformCents: discountCents - operatorCents,
    operatorCents,
  };
}
