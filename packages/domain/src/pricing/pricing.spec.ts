import { describe, expect, it } from 'vitest';
import {
  computeCommission,
  payingHeadcount,
  quote,
  selectRule,
  totalHeadcount,
  type PricingRule,
} from './pricing';

const JUNE = new Date('2026-06-15T00:00:00Z');

function rule(overrides: Partial<PricingRule> = {}): PricingRule {
  return {
    id: 'rule-standard',
    pricingMode: 'PER_PERSON',
    audience: 'STANDARD',
    priority: 0,
    priceAdultCents: 35_000,
    priceChildCents: 20_000,
    priceInfantCents: 0,
    priceGroupCents: null,
    validFrom: null,
    validTo: null,
    tiers: [],
    ...overrides,
  };
}

const party = (adults: number, children = 0, infants = 0) => ({ adults, children, infants });

describe('headcount', () => {
  it('excludes infants from the paying headcount', () => {
    // Infants are carried, not seated: they never consume capacity.
    expect(payingHeadcount(party(2, 1, 1))).toBe(3);
  });

  it('counts everyone in the total headcount', () => {
    expect(totalHeadcount(party(2, 1, 1))).toBe(4);
  });
});

describe('per-person pricing', () => {
  it('prices adults and children at their own rates', () => {
    const result = quote({
      rules: [rule()],
      party: party(2, 1),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.breakdown.totalCents).toBe(2 * 35_000 + 20_000);
    expect(result.breakdown.lines).toEqual([
      { label: 'ADULT', quantity: 2, unitPriceCents: 35_000, totalCents: 70_000 },
      { label: 'CHILD', quantity: 1, unitPriceCents: 20_000, totalCents: 20_000 },
    ]);
  });

  it('charges children the adult rate when no child price is set', () => {
    // Never free by omission: that would silently under-charge the catalogue.
    const result = quote({
      rules: [rule({ priceChildCents: null })],
      party: party(1, 1),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok && result.breakdown.totalCents).toBe(70_000);
  });

  it('carries infants free by default', () => {
    const result = quote({
      rules: [rule({ priceInfantCents: null })],
      party: party(2, 0, 2),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok && result.breakdown.totalCents).toBe(70_000);
  });

  it('charges infants when the operator sets a price', () => {
    const result = quote({
      rules: [rule({ priceInfantCents: 5_000 })],
      party: party(1, 0, 1),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok && result.breakdown.totalCents).toBe(40_000);
  });

  it('omits a line for a participant type that is absent', () => {
    const result = quote({
      rules: [rule()],
      party: party(2),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok && result.breakdown.lines).toHaveLength(1);
  });

  it('refuses a party with no paying participant', () => {
    // An infant cannot travel unaccompanied.
    const result = quote({
      rules: [rule()],
      party: party(0, 0, 1),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result).toEqual({ ok: false, reason: 'EMPTY_PARTY' });
  });
});

describe('per-group pricing', () => {
  it('charges one price regardless of party size', () => {
    const groupRule = rule({ pricingMode: 'PER_GROUP', priceGroupCents: 180_000 });

    const small = quote({
      rules: [groupRule],
      party: party(2),
      departureDate: JUNE,
      audience: 'STANDARD',
    });
    const large = quote({
      rules: [groupRule],
      party: party(6, 2),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(small.ok && small.breakdown.totalCents).toBe(180_000);
    expect(large.ok && large.breakdown.totalCents).toBe(180_000);
  });

  it('refuses when the group price is missing', () => {
    const result = quote({
      rules: [rule({ pricingMode: 'PER_GROUP', priceGroupCents: null })],
      party: party(2),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result).toEqual({ ok: false, reason: 'GROUP_PRICE_MISSING' });
  });
});

describe('tiered pricing', () => {
  const tieredRule = rule({
    pricingMode: 'TIERED',
    tiers: [
      { minPax: 1, maxPax: 3, priceCents: 40_000 },
      { minPax: 4, maxPax: 8, priceCents: 32_000 },
      { minPax: 9, maxPax: 16, priceCents: 28_000 },
    ],
  });

  it.each([
    [2, 2 * 40_000],
    [4, 4 * 32_000],
    [10, 10 * 28_000],
  ])('prices a party of %i at %i centimes', (adults, expected) => {
    const result = quote({
      rules: [tieredRule],
      party: party(adults),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok && result.breakdown.totalCents).toBe(expected);
  });

  it('selects the tier on paying headcount, ignoring infants', () => {
    // Three paying plus an infant stays in the 1-3 tier: the infant takes no seat.
    const result = quote({
      rules: [tieredRule],
      party: party(2, 1, 1),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result.ok && result.breakdown.lines[0]?.unitPriceCents).toBe(40_000);
  });

  it('refuses a party outside every tier', () => {
    const result = quote({
      rules: [tieredRule],
      party: party(20),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(result).toEqual({ ok: false, reason: 'NO_MATCHING_TIER' });
  });

  it('applies tier boundaries inclusively', () => {
    const atBoundary = quote({
      rules: [tieredRule],
      party: party(3),
      departureDate: JUNE,
      audience: 'STANDARD',
    });
    const justOver = quote({
      rules: [tieredRule],
      party: party(4),
      departureDate: JUNE,
      audience: 'STANDARD',
    });

    expect(atBoundary.ok && atBoundary.breakdown.lines[0]?.unitPriceCents).toBe(40_000);
    expect(justOver.ok && justOver.breakdown.lines[0]?.unitPriceCents).toBe(32_000);
  });
});

describe('rule selection', () => {
  const season = rule({
    id: 'high-season',
    priceAdultCents: 48_000,
    validFrom: new Date('2026-06-01T00:00:00Z'),
    validTo: new Date('2026-08-31T00:00:00Z'),
  });
  const base = rule({ id: 'base', priceAdultCents: 35_000 });

  it('prefers a rule whose window covers the departure', () => {
    expect(selectRule([base, season], JUNE, 'STANDARD')?.id).toBe('high-season');
  });

  it('falls back to the unbounded rule outside the season', () => {
    const december = new Date('2026-12-15T00:00:00Z');

    expect(selectRule([base, season], december, 'STANDARD')?.id).toBe('base');
  });

  it('prefers the narrower window when two rules both apply', () => {
    // A one-week override should beat a season-long rule.
    const week = rule({
      id: 'eid-week',
      validFrom: new Date('2026-06-14T00:00:00Z'),
      validTo: new Date('2026-06-20T00:00:00Z'),
    });

    expect(selectRule([season, week], JUNE, 'STANDARD')?.id).toBe('eid-week');
  });

  it('lets priority override window specificity', () => {
    const override = rule({ id: 'manual', priority: 10 });

    expect(selectRule([season, override], JUNE, 'STANDARD')?.id).toBe('manual');
  });

  it('prefers a resident rule for a resident', () => {
    const resident = rule({ id: 'resident', audience: 'RESIDENT_MA', priceAdultCents: 20_000 });

    expect(selectRule([base, resident], JUNE, 'RESIDENT_MA')?.id).toBe('resident');
  });

  it('falls back to the standard rate when no resident rule exists', () => {
    // Resident pricing is opt-in; a resident is quoted, never refused.
    expect(selectRule([base], JUNE, 'RESIDENT_MA')?.id).toBe('base');
  });

  it('never applies a resident rule to a standard customer', () => {
    const resident = rule({ id: 'resident', audience: 'RESIDENT_MA', priceAdultCents: 20_000 });

    expect(selectRule([resident], JUNE, 'STANDARD')).toBeNull();
  });

  it('returns null when nothing applies', () => {
    expect(selectRule([season], new Date('2026-01-01T00:00:00Z'), 'STANDARD')).toBeNull();
  });

  it('treats validity boundaries as inclusive', () => {
    const firstDay = selectRule([season], new Date('2026-06-01T23:00:00Z'), 'STANDARD');
    const lastDay = selectRule([season], new Date('2026-08-31T01:00:00Z'), 'STANDARD');

    expect(firstDay?.id).toBe('high-season');
    expect(lastDay?.id).toBe('high-season');
  });
});

describe('commission (RG-201, RG-203)', () => {
  const base = {
    grossAmountCents: 62_000,
    standardRateBps: 2000,
    conciergeRateBps: 2200,
    hotelRebateBps: 800,
    viaOperatorOwnLink: false,
  };

  it('applies the standard rate on the web channel', () => {
    const result = computeCommission({ ...base, channel: 'WEB' });

    expect(result).toEqual({
      rateBps: 2000,
      commissionCents: 12_400,
      hotelCommissionCents: 0,
      operatorAmountCents: 49_600,
    });
  });

  it('charges nothing on the operator’s own share link (RG-201)', () => {
    const result = computeCommission({ ...base, channel: 'WEB', viaOperatorOwnLink: true });

    expect(result.commissionCents).toBe(0);
    expect(result.operatorAmountCents).toBe(62_000);
  });

  it('charges the concierge rate even via the operator link (RG-203)', () => {
    // Handing the share link to a receptionist must not rebuild the informal
    // arrangement the platform exists to replace.
    const result = computeCommission({
      ...base,
      channel: 'CONCIERGE',
      viaOperatorOwnLink: true,
    });

    expect(result.rateBps).toBe(2200);
    expect(result.hotelCommissionCents).toBe(4_960);
  });

  it('pays the establishment its rebate out of the platform commission', () => {
    const result = computeCommission({ ...base, channel: 'CONCIERGE' });

    // The operator receives the same amount either way: the rebate never comes
    // out of what they are owed.
    expect(result.operatorAmountCents).toBe(62_000 - result.commissionCents);
    expect(result.hotelCommissionCents).toBeLessThan(result.commissionCents);
  });

  it('applies the standard rate with no rebate on the widget channel', () => {
    // The establishment's value is captured by its subscription; paying a
    // rebate as well would pay twice for the same acquisition.
    const result = computeCommission({ ...base, channel: 'WIDGET' });

    expect(result.rateBps).toBe(2000);
    expect(result.hotelCommissionCents).toBe(0);
  });

  it('keeps the parts summing to the whole', () => {
    const result = computeCommission({ ...base, grossAmountCents: 33_333, channel: 'WEB' });

    expect(result.commissionCents + result.operatorAmountCents).toBe(33_333);
  });

  it('returns whole centimes only', () => {
    const result = computeCommission({ ...base, grossAmountCents: 1, channel: 'WEB' });

    expect(Number.isInteger(result.commissionCents)).toBe(true);
    expect(Number.isInteger(result.operatorAmountCents)).toBe(true);
  });
});

describe('private departures (EF-110)', () => {
  const base = rule({ id: 'base', priceAdultCents: 35_000 });
  const resident = rule({ id: 'resident', audience: 'RESIDENT_MA', priceAdultCents: 20_000 });
  const privately = rule({
    id: 'private',
    audience: 'PRIVATE',
    pricingMode: 'PER_GROUP',
    priceGroupCents: 260_000,
  });

  it('prices a private booking at the private rate', () => {
    const priced = quote({
      rules: [base, privately],
      party: party(4),
      departureDate: JUNE,
      audience: 'PRIVATE',
    });

    expect(priced.ok).toBe(true);
    if (!priced.ok) return;

    expect(priced.breakdown.totalCents).toBe(260_000);
    // Recorded on the breakdown, which is frozen onto the booking: a private
    // sale stays legible long after the rules have been edited.
    expect(priced.breakdown.audience).toBe('PRIVATE');
  });

  /**
   * The asymmetry that matters. A resident with no resident rate pays the
   * ordinary fare; a private party with no private rate would be buying a whole
   * twelve-seat minibus for the price of the four seats they filled.
   */
  it('refuses a private booking when the operator has set no private rate', () => {
    const priced = quote({
      rules: [base, resident],
      party: party(4),
      departureDate: JUNE,
      audience: 'PRIVATE',
    });

    expect(priced).toEqual({ ok: false, reason: 'NO_APPLICABLE_RULE' });
    expect(selectRule([base, resident], JUNE, 'PRIVATE')).toBeNull();
  });

  it('still lets a resident fall back to the standard fare', () => {
    // Stated beside the refusal above, because the two rules are only
    // intelligible next to each other.
    expect(selectRule([base], JUNE, 'RESIDENT_MA')?.id).toBe('base');
  });

  it('applies seasons and priorities to a private rate like any other', () => {
    const highSeason = rule({
      id: 'private-summer',
      audience: 'PRIVATE',
      pricingMode: 'PER_GROUP',
      priceGroupCents: 340_000,
      validFrom: new Date('2026-06-01T00:00:00Z'),
      validTo: new Date('2026-08-31T00:00:00Z'),
    });

    expect(selectRule([privately, highSeason], JUNE, 'PRIVATE')?.id).toBe('private-summer');

    const december = new Date('2026-12-15T00:00:00Z');
    expect(selectRule([privately, highSeason], december, 'PRIVATE')?.id).toBe('private');
  });
});
