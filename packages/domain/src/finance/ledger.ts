/**
 * Double-entry accounting for a booking.
 *
 * Reconstructing accounting after the fact is impossible, so every financial
 * movement is written as it happens and never revised. A correction is a new
 * entry, never an edit.
 *
 * The invariant that matters most: **the operator is paid the agreed price**.
 * Commission and any discount come out of the platform's side. An operator who
 * discovers a promotion reduced their payout stops trusting the platform, and
 * operator trust is the asset the whole model rests on.
 */

export type LedgerEntityType = 'OPERATOR' | 'HOTEL' | 'PLATFORM';

/**
 * The platform's own account in the ledger.
 *
 * `entity_id` is a uuid and polymorphic — it points at an operator, a hotel, or
 * the platform, depending on `entity_type` — so the platform needs an id of its
 * own. A fixed constant rather than a row in a table: there is exactly one
 * platform, and a lookup that can return nothing would put a nullable in the
 * middle of every sale. It is deliberately recognisable on sight in a query
 * result.
 */
export const PLATFORM_ENTITY_ID = '00000000-0000-0000-0000-00000000a51f';
export type LedgerDirection = 'CREDIT' | 'DEBIT';

export type LedgerEntryType =
  | 'SALE'
  | 'COMMISSION'
  | 'REBATE'
  | 'REFUND'
  | 'PAYOUT'
  | 'CASH_OFFSET'
  | 'DISCOUNT'
  | 'ADJUSTMENT'
  | 'REVERSAL';

export interface LedgerEntryDraft {
  entityType: LedgerEntityType;
  entityId: string;
  direction: LedgerDirection;
  type: LedgerEntryType;
  amountCents: number;
  description: string;
}

export interface SaleInput {
  operatorId: string;
  platformId: string;
  hotelId?: string;
  grossAmountCents: number;
  commissionCents: number;
  /** Rebate owed to the establishment, out of the platform's commission. */
  hotelRebateCents: number;
  /**
   * The traveller's saving.
   *
   * Borne by the platform unless `operatorDiscountCents` says the operator
   * agreed to co-fund a campaign they opted into.
   */
  discountCents: number;
  /**
   * The operator's own share of that discount.
   *
   * Defaults to nothing, and that default is the rule rather than a
   * convenience: an operator who discovers a marketing campaign reduced their
   * payout stops trusting the platform. It is non-zero only where they chose
   * the campaign — their own low season, their own offer.
   */
  operatorDiscountCents?: number;
  paidInCash: boolean;
}

/**
 * The entries a confirmed sale produces.
 *
 * Order matters for readability, not for correctness: each entry is
 * independent, and the running balance is computed per entity when written.
 */
export function entriesForSale(input: SaleInput): LedgerEntryDraft[] {
  const entries: LedgerEntryDraft[] = [];

  // The operator is credited the full price. Commission is a separate debit,
  // so the payout calculation never has to reason about what was deducted
  // upstream — and a discount cannot silently reduce it.
  entries.push({
    entityType: 'OPERATOR',
    entityId: input.operatorId,
    direction: 'CREDIT',
    type: 'SALE',
    amountCents: input.grossAmountCents,
    description: 'Sale, gross amount',
  });

  if (input.commissionCents > 0) {
    entries.push({
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'DEBIT',
      type: 'COMMISSION',
      amountCents: input.commissionCents,
      description: 'Platform commission',
    });

    entries.push({
      entityType: 'PLATFORM',
      entityId: input.platformId,
      direction: 'CREDIT',
      type: 'COMMISSION',
      amountCents: input.commissionCents,
      description: 'Commission received',
    });
  }

  // The rebate is owed to the establishment, and it comes out of the
  // platform's commission — never out of the operator's side (RG-231).
  if (input.hotelId && input.hotelRebateCents > 0) {
    entries.push({
      entityType: 'PLATFORM',
      entityId: input.platformId,
      direction: 'DEBIT',
      type: 'REBATE',
      amountCents: input.hotelRebateCents,
      description: 'Rebate owed to the establishment',
    });

    entries.push({
      entityType: 'HOTEL',
      entityId: input.hotelId,
      direction: 'CREDIT',
      type: 'REBATE',
      amountCents: input.hotelRebateCents,
      description: 'Concierge rebate',
    });
  }

  // A promotion is a platform cost by default. Booking it against the operator
  // would make their income depend on marketing decisions they had no part in.
  if (input.discountCents > 0) {
    const operatorShare = Math.min(input.operatorDiscountCents ?? 0, input.discountCents);
    const platformShare = input.discountCents - operatorShare;

    if (platformShare > 0) {
      entries.push({
        entityType: 'PLATFORM',
        entityId: input.platformId,
        direction: 'DEBIT',
        type: 'DISCOUNT',
        amountCents: platformShare,
        description: 'Promotion funded by the platform',
      });
    }

    // Written as its own entry rather than by reducing the SALE credit. The
    // operator is still credited the agreed price, and what they chose to give
    // up is visible beside it — so a payout query never has to reason about
    // whether a sale amount was net or gross, and the operator can see exactly
    // what their own campaign cost them.
    if (operatorShare > 0) {
      entries.push({
        entityType: 'OPERATOR',
        entityId: input.operatorId,
        direction: 'DEBIT',
        type: 'DISCOUNT',
        amountCents: operatorShare,
        description: 'Promotion co-funded by the operator',
      });
    }
  }

  // Cash the operator already took on site. Recorded as a debit so the next
  // payout nets it off; without it the operator would be paid twice.
  if (input.paidInCash && input.grossAmountCents > input.discountCents) {
    entries.push({
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'DEBIT',
      type: 'CASH_OFFSET',
      amountCents: input.grossAmountCents - input.discountCents,
      description: 'Cash collected on site by the operator',
    });
  }

  return entries;
}

export interface RefundInput {
  operatorId: string;
  platformId: string;
  grossAmountCents: number;
  commissionCents: number;
  refundCents: number;
  discountCents?: number;
  operatorDiscountCents?: number;
  previousRefundCents?: number;
  hotelId?: string | null;
  hotelRebateCents?: number;
  paidInCash?: boolean;
}

/**
 * Refund entries.
 *
 * A refund reverses proportionally: the commission is given back in the same
 * ratio as the amount refunded. Keeping full commission on a partly refunded
 * booking would mean the platform earns more, per dirham actually delivered,
 * on a booking that went wrong.
 */
export function entriesForRefund(input: RefundInput): LedgerEntryDraft[] {
  const freeSale =
    input.grossAmountCents > 0 &&
    input.discountCents === input.grossAmountCents &&
    input.refundCents === 0;
  if (input.refundCents <= 0 && !freeSale) return [];

  const paid = input.grossAmountCents - (input.discountCents ?? 0);
  const previous = input.previousRefundCents ?? 0;
  const share = (value: number) =>
    paid > 0
      ? Math.round((value * (previous + input.refundCents)) / paid) -
        Math.round((value * previous) / paid)
      : freeSale
        ? value
        : 0;
  const commissionReturned = share(input.commissionCents);
  const funded = Math.min(input.operatorDiscountCents ?? 0, input.discountCents ?? 0);
  const operatorShare = share(funded);
  const discount = operatorShare + share((input.discountCents ?? 0) - funded);
  const entries: LedgerEntryDraft[] = [
    {
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'DEBIT',
      type: 'REFUND',
      amountCents: input.refundCents + discount,
      description: 'Refund to the customer',
    },
  ];

  if (discount > operatorShare)
    entries.push({
      entityType: 'PLATFORM',
      entityId: input.platformId,
      direction: 'CREDIT',
      type: 'DISCOUNT',
      amountCents: discount - operatorShare,
      description: 'Promotion reversed',
    });
  if (operatorShare > 0)
    entries.push({
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'CREDIT',
      type: 'DISCOUNT',
      amountCents: operatorShare,
      description: 'Promotion reversed',
    });
  if (input.paidInCash && input.refundCents > 0)
    entries.push({
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'CREDIT',
      type: 'CASH_OFFSET',
      amountCents: input.refundCents,
      description: 'Cash returned',
    });
  const rebate = share(input.hotelRebateCents ?? 0);
  if (input.hotelId && rebate > 0)
    entries.push(
      {
        entityType: 'HOTEL',
        entityId: input.hotelId,
        direction: 'DEBIT',
        type: 'REBATE',
        amountCents: rebate,
        description: 'Rebate reversed',
      },
      {
        entityType: 'PLATFORM',
        entityId: input.platformId,
        direction: 'CREDIT',
        type: 'REBATE',
        amountCents: rebate,
        description: 'Rebate reversed',
      },
    );
  if (commissionReturned > 0) {
    entries.push({
      entityType: 'PLATFORM',
      entityId: input.platformId,
      direction: 'DEBIT',
      type: 'REFUND',
      amountCents: commissionReturned,
      description: 'Commission returned on refund',
    });

    entries.push({
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'CREDIT',
      type: 'REFUND',
      amountCents: commissionReturned,
      description: 'Commission returned on refund',
    });
  }

  return entries;
}

export interface PayoutInput {
  operatorId: string;
  netCents: number;
}

/**
 * The entry a released payout produces.
 *
 * A single debit against the operator, not a transfer between two entities:
 * the counterpart is the platform's real bank account, which is not a ledger
 * entity here, the same way a customer's card is not one when a `SALE` entry
 * is written. What matters to this ledger is that the operator is no longer
 * owed this amount.
 */
export function entriesForPayout(input: PayoutInput): LedgerEntryDraft[] {
  if (input.netCents <= 0) return [];

  return [
    {
      entityType: 'OPERATOR',
      entityId: input.operatorId,
      direction: 'DEBIT',
      type: 'PAYOUT',
      amountCents: input.netCents,
      description: 'Payout executed',
    },
  ];
}

/**
 * Net effect on an entity across a set of entries.
 *
 * Used by reconciliation to check the ledger against what actually moved.
 */
export function netForEntity(
  entries: LedgerEntryDraft[],
  entityType: LedgerEntityType,
  entityId: string,
): number {
  return entries
    .filter((entry) => entry.entityType === entityType && entry.entityId === entityId)
    .reduce(
      (net, entry) => net + (entry.direction === 'CREDIT' ? entry.amountCents : -entry.amountCents),
      0,
    );
}

/**
 * Every entry must be a positive amount.
 *
 * Direction carries the sign. A negative credit and a positive debit are the
 * same movement written two ways, and allowing both makes every sum ambiguous.
 */
export function assertWellFormed(entries: LedgerEntryDraft[]): void {
  for (const entry of entries) {
    if (!Number.isInteger(entry.amountCents)) {
      throw new Error(`Ledger amounts are integer centimes; got ${entry.amountCents}`);
    }
    if (entry.amountCents <= 0) {
      throw new Error('Ledger amounts are always positive; direction carries the sign');
    }
  }
}
