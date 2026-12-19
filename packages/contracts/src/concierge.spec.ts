import { describe, expect, it } from 'vitest';
import { conciergeSearchSchema } from './concierge';

describe('concierge search', () => {
  it('parses the desk URL and defaults to two travellers', () => {
    const query = Object.fromEntries(new URLSearchParams('horizon=TOMORROW&pax=3'));
    expect(conciergeSearchSchema.parse(query)).toEqual({ horizon: 'TOMORROW', pax: 3 });
    expect(conciergeSearchSchema.parse({}).pax).toBe(2);
    expect(conciergeSearchSchema.parse({ pax: 50 }).pax).toBe(50);
  });

  it.each(['0', '51', '1.5', '', '2x', true, ['2']])('rejects invalid pax %j', (pax) => {
    expect(conciergeSearchSchema.safeParse({ pax }).success).toBe(false);
  });
});
