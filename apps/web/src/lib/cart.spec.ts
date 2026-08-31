import { describe, expect, it } from 'vitest';
import { MAX_CART_LINES } from '@aslivo/domain';
import { MAX_LINES } from './cart';

/**
 * The basket's cap is written out in cart.ts so the browser does not pay to
 * import a package barrel for one integer. This is what keeps that honest: if
 * the domain ever raises or lowers its limit, the two disagree here rather than
 * in production, where the symptom would be a basket the checkout refuses with
 * no explanation the traveller can act on.
 */
describe('the basket cap', () => {
  it('matches the limit the server enforces', () => {
    expect(MAX_LINES).toBe(MAX_CART_LINES);
  });
});
