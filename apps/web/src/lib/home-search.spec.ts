import { describe, expect, it } from 'vitest';
import { localDays, partySize, validDate } from './home-search';

describe('home search', () => {
  it('uses the calendar in Casablanca across a year boundary', () => {
    expect(localDays(new Date('2025-12-30T23:30:00Z'))).toEqual({
      today: '2025-12-31',
      tomorrow: '2026-01-01',
    });
  });
  it('accepts leap days only in leap years', () => {
    expect(validDate('2028-02-29')).toBe('2028-02-29');
    expect(validDate('2026-02-29')).toBeUndefined();
    expect(validDate(['2026-01-01'])).toBeUndefined();
  });
  it('bounds party size to the options in the search bar', () => {
    expect(['1', '12', '-1', '1.5', '13', ''].map(partySize)).toEqual([1, 12, 2, 2, 2, 2]);
  });
});
