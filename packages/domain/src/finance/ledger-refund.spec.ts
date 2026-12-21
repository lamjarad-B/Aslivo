import { it, expect } from 'vitest';
import { entriesForSale, entriesForRefund, assertWellFormed } from './ledger';

it('reverses a shared promotion, cash and rebate down to the last cent across partial refunds', () => {
  const sale = {
    operatorId: 'operator',
    platformId: 'platform',
    hotelId: 'hotel',
    grossAmountCents: 1103,
    commissionCents: 240,
    hotelRebateCents: 60,
    paidInCash: true,
    discountCents: 103,
    operatorDiscountCents: 57,
  };
  const entries = entriesForSale(sale);
  for (let previous = 0; previous < 1000; previous += 10)
    entries.push(...entriesForRefund({ ...sale, previousRefundCents: previous, refundCents: 10 }));
  assertWellFormed(entries);
  for (const id of ['operator', 'platform', 'hotel']) {
    expect(
      entries
        .filter((e) => e.entityId === id)
        .reduce((sum, e) => sum + (e.direction === 'CREDIT' ? 1 : -1) * e.amountCents, 0),
    ).toEqual(0);
  }
});
