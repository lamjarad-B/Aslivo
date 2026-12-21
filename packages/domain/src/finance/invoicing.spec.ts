import { describe, expect, it } from 'vitest';
import {
  VAT_RATE_BPS,
  formatInvoiceNumber,
  operatorInvoice,
  platformInvoice,
  type InvoiceInput,
} from './invoicing';

/**
 * Two documents, two issuers, two sales. Every test here is about keeping them
 * apart: one invoice for the sum of both would tell the tax authority that the
 * platform sold a desert excursion, and would make the operator's turnover the
 * platform's.
 */

function sale(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    grossAmountCents: 100_000,
    commissionCents: 20_000,
    hotelRebateCents: 0,
    discountCents: 0,
    ...overrides,
  };
}

describe('the operator invoices the traveller', () => {
  it('for the gross, with nothing deducted', () => {
    // Deducting the commission would understate the operator's turnover and
    // misstate what the traveller paid for. It is a debt between two parties,
    // not a reduction of the sale.
    expect(operatorInvoice(sale()).totalCents).toBe(100_000);
  });

  it('for the full price even when the traveller paid less', () => {
    // The platform made up the difference. The operator sold the experience at
    // its price, and that is what their invoice has to say.
    expect(operatorInvoice(sale({ discountCents: 15_000 })).totalCents).toBe(100_000);
  });

  it('without asserting a VAT position that is not the platform’s to know', () => {
    // Some operators are VAT-registered, some are auto-entrepreneurs below the
    // threshold. Guessing would put a wrong tax line on a real invoice.
    const invoice = operatorInvoice(sale());

    expect(invoice.vatCents).toBe(0);
    expect(invoice.vatRateBps).toBe(0);
  });
});

describe('the platform invoices the operator', () => {
  it('splits the withheld commission into net and VAT', () => {
    const invoice = platformInvoice(sale());

    expect(invoice.netCents).toBe(16_667);
    expect(invoice.vatCents).toBe(3_333);
    expect(invoice.totalCents).toBe(20_000);
  });

  it('does not deduct a rebate the operator never agreed to', () => {
    // The hotel rebate comes out of the platform's own margin. An operator's
    // invoice must not vary with an arrangement between the platform and an
    // establishment they have never heard of.
    const withRebate = platformInvoice(sale({ hotelRebateCents: 8_000 }));

    expect(withRebate.netCents).toBe(16_667);
  });

  it('rounds VAT once, on the whole', () => {
    // 22 % of 8 333 is 1 833.26. Rounding per line and summing would drift.
    const invoice = platformInvoice(sale({ commissionCents: 8_333 }));

    expect(invoice.vatCents).toBe(Math.round((8_333 * VAT_RATE_BPS) / (10000 + VAT_RATE_BPS)));
    expect(invoice.netCents + invoice.vatCents).toBe(invoice.totalCents);
  });
});

describe('the two documents together', () => {
  it('never sum to a single figure anybody could mistake for one sale', () => {
    // Stated as a test because it is the whole reason there are two functions:
    // the platform is an intermediary, and its invoice is for a different
    // service from the one the traveller bought.
    const operator = operatorInvoice(sale());
    const platform = platformInvoice(sale());

    expect(operator.issuer).not.toBe(platform.issuer);
    expect(operator.lines[0]?.label).not.toBe(platform.lines[0]?.label);
  });
});

describe('numbering', () => {
  it('is sequential per issuer and per year', () => {
    expect(formatInvoiceNumber('PLATFORM', 2026, 42)).toBe('ASL-2026-000042');
    expect(formatInvoiceNumber('OPERATOR', 2026, 42)).toBe('OPE-2026-000042');
  });

  it('pads so the series sorts as it reads', () => {
    const numbers = [1, 2, 10].map((n) => formatInvoiceNumber('PLATFORM', 2026, n));

    expect([...numbers].sort()).toEqual(numbers);
  });
});
