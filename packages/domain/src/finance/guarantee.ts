/**
 * When cash on site needs something behind it (RG-163).
 *
 * "Paiement sur place > 1 500 MAD : empreinte de carte ou caution." A booking
 * paid at the meeting point is a seat held on the operator's vehicle against a
 * promise, and above a certain amount a promise from somebody the platform has
 * never charged is not enough — a no-show costs the operator the seat, the fuel
 * and the guide's morning, and there is nothing to charge afterwards.
 *
 * The threshold is not a payments feature. Open question B2 records that no
 * card-imprint provider is contracted, and inventing one here would be a
 * fiction. What exists instead is the establishment: a concierge desk has seen
 * the guest, holds a folio, and can take an imprint on the hotel's own terminal
 * — recourse the open web does not have, and the reason cash on site is offered
 * at a desk and refused in the traveller funnel.
 *
 * So this rule says a guarantee must be *recorded*, by the person who took it.
 * It does not pretend to take one.
 */

/** Above this, cash on site needs a guarantee behind it. 1 500 MAD. */
export const CASH_GUARANTEE_THRESHOLD_CENTS = 150_000;

export type GuaranteeKind =
  /** An imprint taken on the establishment's own terminal. */
  | 'CARD_IMPRINT'
  /** Charged to the room if the guest does not turn up. */
  | 'ROOM_FOLIO'
  /** Cash left at the desk. */
  | 'DEPOSIT';

export interface GuaranteeRequirement {
  /** Whether anything has to be recorded at all. */
  required: boolean;
  thresholdCents: number;
}

/**
 * Whether this booking needs a guarantee recorded before it is taken.
 *
 * Only cash. A card payment is already captured, and a room folio *is* the
 * guarantee — the establishment carries the receivable either way, which is
 * exactly what makes it recourse.
 */
export function guaranteeRequirement(input: {
  paymentMethod: 'CARD_MA' | 'CASH_ONSITE' | 'HOTEL_FOLIO';
  grossAmountCents: number;
}): GuaranteeRequirement {
  return {
    required:
      input.paymentMethod === 'CASH_ONSITE' &&
      input.grossAmountCents > CASH_GUARANTEE_THRESHOLD_CENTS,
    thresholdCents: CASH_GUARANTEE_THRESHOLD_CENTS,
  };
}
