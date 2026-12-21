/**
 * Invoicing.
 *
 * The last link in acceptance criterion 10 — "a complete cycle with no manual
 * intervention" — and the one that was missing: bookings, splits, ledger
 * entries, scans, payout previews and reconciliation all ran on their own, and
 * then somebody had to raise an invoice by hand.
 *
 * Two documents, and conflating them is the mistake this exists to prevent.
 *
 * The **operator** invoices the traveller for the service. The platform is not
 * a party to that sale — it is an intermediary — so the amount is the gross and
 * the issuer is the operator.
 *
 * The **platform** invoices the operator for its commission. That is a separate
 * sale of a separate service, and it is the one that carries Moroccan VAT.
 *
 * Issuing one document for the sum of both would tell the tax authority that
 * the platform sold a desert excursion, which it did not, and would make the
 * operator's turnover the platform's.
 */

/**
 * Moroccan VAT on a commission service, in basis points.
 *
 * 20 % is the standard rate. Held here rather than inlined so that the day it
 * moves, one constant changes and historical invoices — which store the rate
 * they were issued under — stay correct.
 */
export const VAT_RATE_BPS = 2000;

export type InvoiceIssuer = 'OPERATOR' | 'PLATFORM';

export interface InvoiceLine {
  label: string;
  amountCents: number;
}

export interface Invoice {
  issuer: InvoiceIssuer;
  /** Excluding tax. */
  netCents: number;
  vatCents: number;
  totalCents: number;
  vatRateBps: number;
  lines: InvoiceLine[];
}

export interface InvoiceInput {
  grossAmountCents: number;
  commissionCents: number;
  /** Rebate owed to an establishment, out of the platform's commission. */
  hotelRebateCents: number;
  /** The traveller's saving, borne by the platform. */
  discountCents: number;
}

/**
 * What the operator invoices the traveller.
 *
 * The gross, and nothing deducted. The commission is a debt between the
 * operator and the platform; deducting it here would understate the operator's
 * turnover and misstate what the traveller actually paid for.
 *
 * A discount does not reduce it either. The traveller paid less, but the
 * platform made up the difference — the operator sold the experience at its
 * price, and that is what their invoice has to say.
 */
export function operatorInvoice(input: InvoiceInput): Invoice {
  return {
    issuer: 'OPERATOR',
    netCents: input.grossAmountCents,
    // The operator's own VAT position is theirs: some are VAT-registered, some
    // are auto-entrepreneurs below the threshold. The platform cannot compute
    // it and must not guess, so it states the amount and leaves the tax line to
    // the operator's own accounting.
    vatCents: 0,
    totalCents: input.grossAmountCents,
    vatRateBps: 0,
    lines: [{ label: 'Prestation touristique', amountCents: input.grossAmountCents }],
  };
}

/**
 * What the platform invoices the operator.
 *
 * VAT is included in the commission withheld at settlement. The hotel rebate is **not** deducted: it
 * comes out of the platform's own margin, and an operator's invoice must not
 * vary with an arrangement between the platform and an establishment they have
 * never heard of.
 */
export function platformInvoice(input: InvoiceInput): Invoice {
  // The ledger withholds a single all-inclusive commission.
  const net = Math.round((input.commissionCents * 10000) / (10000 + VAT_RATE_BPS));
  const vat = input.commissionCents - net;

  return {
    issuer: 'PLATFORM',
    netCents: net,
    vatCents: vat,
    totalCents: net + vat,
    vatRateBps: VAT_RATE_BPS,
    lines: [{ label: 'Commission de mise en relation', amountCents: net }],
  };
}

/**
 * The invoice number.
 *
 * Sequential per issuer per year, with no gaps: Moroccan tax rules require an
 * unbroken series, so the sequence is allocated by the database rather than
 * derived from a count — a count skips a number the first time a transaction
 * rolls back, and nothing afterwards can insert it.
 */
export function formatInvoiceNumber(issuer: InvoiceIssuer, year: number, sequence: number): string {
  const prefix = issuer === 'PLATFORM' ? 'ASL' : 'OPE';

  return `${prefix}-${year}-${String(sequence).padStart(6, '0')}`;
}
