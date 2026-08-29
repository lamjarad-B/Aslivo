import { computeCommission, type CommissionChannel } from '../pricing/pricing';
import type { LedgerEntryDraft } from '../finance/ledger';
import { entriesForSale } from '../finance/ledger';

/**
 * A cart: several experiences, possibly several operators, one payment
 * (EF-169).
 *
 * The whole difficulty is that "one payment" and "several operators" pull in
 * opposite directions. The traveller pays once and sees one total; each
 * operator is owed their own line, at their own rate, and can be refunded
 * independently of the others.
 *
 * So the order is the unit of *payment* and the booking is the unit of
 * *accounting*. Nothing here ever aggregates across operators except the total
 * the traveller is charged — the moment a payout or a refund reasons about an
 * order rather than a line, one operator's money starts depending on another's
 * booking.
 */

export interface CartLine {
  /** Distinguishes lines; two lines may share an experience on different dates. */
  ref: string;
  operatorId: string;
  experienceId: string;
  slotId: string;
  pax: number;
  grossAmountCents: number;
  channel: CommissionChannel;
  /** True when this line came through the operator's own share link. */
  viaOperatorOwnLink: boolean;
}

export interface CartRates {
  standardRateBps: number;
  conciergeRateBps: number;
  /** Rebate to the establishment, in basis points of the gross. */
  hotelRebateBps: number;
}

export interface PricedLine extends CartLine {
  rateBps: number;
  commissionCents: number;
  hotelCommissionCents: number;
  operatorAmountCents: number;
  /** This line's share of any order-level discount. */
  discountCents: number;
}

export interface PricedCart {
  lines: PricedLine[];
  /** What the traveller is charged: the sum of the lines, less the discount. */
  totalCents: number;
  grossCents: number;
  discountCents: number;
}

export type CartRefusal = 'EMPTY' | 'DUPLICATE_SLOT' | 'TOO_MANY_LINES' | 'INVALID_LINE';

/**
 * How many experiences one order may carry.
 *
 * Ten. Each line takes a seat under a lock and a row in the ledger, and a cart
 * that large is already unusual — a limit exists so that a script cannot open a
 * transaction holding a hundred departures across a hundred operators.
 */
export const MAX_CART_LINES = 10;

export function validateCart(lines: CartLine[]): { ok: true } | { ok: false; reason: CartRefusal } {
  if (lines.length === 0) return { ok: false, reason: 'EMPTY' };
  if (lines.length > MAX_CART_LINES) return { ok: false, reason: 'TOO_MANY_LINES' };

  for (const line of lines) {
    if (line.pax <= 0 || line.grossAmountCents < 0) return { ok: false, reason: 'INVALID_LINE' };
  }

  // Two lines on one departure are one line with more people. Allowing both
  // would take two holds on the same slot and make the seat count arithmetic
  // depend on which order they were written in.
  const slots = new Set(lines.map((line) => line.slotId));
  if (slots.size !== lines.length) return { ok: false, reason: 'DUPLICATE_SLOT' };

  return { ok: true };
}

/**
 * Prices a cart, line by line.
 *
 * Each line carries its own channel, so a cart assembled through one operator's
 * share link and containing another operator's experience is charged correctly
 * on both — which is exactly RG-203, and exactly what a single order-level
 * channel could not express.
 */
export function priceCart(
  lines: CartLine[],
  rates: CartRates,
  discountCents = 0,
  /**
   * Which lines the discount may be attributed to.
   *
   * Undefined means all of them, which is the platform-wide case. A code
   * restricted to one experience passes the refs it covers, and the others take
   * a zero weight: attributing part of the discount to a line the code never
   * applied to would refund it when that line is cancelled — money handed back
   * against a promotion the traveller never earned on it.
   */
  eligibleRefs?: ReadonlySet<string>,
): PricedCart {
  const grossCents = lines.reduce((sum, line) => sum + line.grossAmountCents, 0);

  const weights = lines.map((line) =>
    !eligibleRefs || eligibleRefs.has(line.ref) ? line.grossAmountCents : 0,
  );

  // Clamped to what the eligible lines are actually worth, not to the whole
  // cart. A fixed-amount code covering one cheap line must not eat into the
  // rest of the basket.
  const eligibleGross = weights.reduce((sum, weight) => sum + weight, 0);
  const discount = Math.max(0, Math.min(discountCents, eligibleGross));
  const shares = allocate(discount, weights);

  const priced = lines.map((line, index) => {
    const commission = computeCommission({
      grossAmountCents: line.grossAmountCents,
      channel: line.channel,
      standardRateBps: rates.standardRateBps,
      conciergeRateBps: rates.conciergeRateBps,
      hotelRebateBps: rates.hotelRebateBps,
      viaOperatorOwnLink: line.viaOperatorOwnLink,
    });

    return {
      ...line,
      rateBps: commission.rateBps,
      commissionCents: commission.commissionCents,
      hotelCommissionCents: commission.hotelCommissionCents,
      // Unchanged by the discount. The operator is paid the agreed price and
      // the platform absorbs the promotion — the invariant the whole model
      // rests on, and the one a cart makes easiest to break.
      operatorAmountCents: commission.operatorAmountCents,
      discountCents: shares[index]!,
    };
  });

  return { lines: priced, grossCents, discountCents: discount, totalCents: grossCents - discount };
}

/**
 * Splits an amount across lines in proportion to their value.
 *
 * Largest-remainder, so the parts sum to the whole exactly. Rounding each share
 * independently loses or gains centimes, and a total that does not match the
 * sum of its lines is a reconciliation discrepancy on every discounted cart.
 * The remainder goes to the largest lines, which is where it is least visible
 * as a proportion.
 */
export function allocate(amountCents: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);

  if (amountCents === 0 || total === 0) return weights.map(() => 0);

  const exact = weights.map((weight) => (amountCents * weight) / total);
  const floors = exact.map((value) => Math.floor(value));
  let remainder = amountCents - floors.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({
      index,
      fraction: value - Math.floor(value),
      weight: weights[index]!,
    }))
    .sort((a, b) => b.fraction - a.fraction || b.weight - a.weight);

  const shares = [...floors];
  for (const { index } of order) {
    if (remainder <= 0) break;
    shares[index] = shares[index]! + 1;
    remainder -= 1;
  }

  return shares;
}

/**
 * The ledger entries a whole cart produces.
 *
 * One set per line, never one set per order. An operator's balance must be
 * derivable from their own bookings alone: if a cart wrote a single aggregated
 * sale, cancelling one line would require unpicking an entry that belongs
 * partly to two other operators, and the ledger is append-only.
 */
export function entriesForCart(
  cart: PricedCart,
  context: { platformId: string; hotelId?: string; paidInCash: boolean },
): { line: PricedLine; entries: LedgerEntryDraft[] }[] {
  return cart.lines.map((line) => ({
    line,
    entries: entriesForSale({
      operatorId: line.operatorId,
      platformId: context.platformId,
      ...(context.hotelId ? { hotelId: context.hotelId } : {}),
      grossAmountCents: line.grossAmountCents,
      commissionCents: line.commissionCents,
      hotelRebateCents: line.hotelCommissionCents,
      discountCents: line.discountCents,
      paidInCash: context.paidInCash,
    }),
  }));
}

// -----------------------------------------------------------------------------
// Partial cancellation
// -----------------------------------------------------------------------------

export interface CancelledLine {
  ref: string;
  /** What the traveller gets back for this line. */
  refundCents: number;
  /** The discount that was attributed to it, and is therefore not refunded. */
  forfeitedDiscountCents: number;
}

/**
 * What cancelling one line of a cart returns.
 *
 * The traveller paid the discounted total, so they are refunded the discounted
 * value of the line — not its full price. Refunding the gross would hand back
 * money the platform never received, once per cancelled line, and a cart with a
 * large discount could be cancelled line by line for more than it cost.
 *
 * The rest of the order is untouched. That is the point of a cart being N
 * bookings rather than one: cancelling Tuesday does not disturb Thursday, and
 * the operator running Thursday never learns that Tuesday's operator was
 * cancelled on.
 */
export function refundForCancelledLine(
  line: PricedLine,
  policyAllowsRefund: boolean,
): CancelledLine {
  if (!policyAllowsRefund) {
    return { ref: line.ref, refundCents: 0, forfeitedDiscountCents: line.discountCents };
  }

  return {
    ref: line.ref,
    refundCents: line.grossAmountCents - line.discountCents,
    forfeitedDiscountCents: line.discountCents,
  };
}
