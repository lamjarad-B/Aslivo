/**
 * Price resolution.
 *
 * The displayed price is the final price: no fee is ever added at the end of
 * the funnel (RG-160). Everything here works in integer centimes — binary
 * floating point cannot represent decimal currency exactly, and rounding drift
 * in a ledger is unrecoverable.
 *
 * The output is a breakdown, not a number. Storing how a price was reached is
 * what lets a historical booking stay reproducible when the rules later change:
 * a customer charged 620 MAD in June must still show 620 MAD in December.
 */

export type PricingMode = 'PER_PERSON' | 'PER_GROUP' | 'TIERED';
export type PricingAudience = 'STANDARD' | 'RESIDENT_MA' | 'PRIVATE';

export interface PriceTier {
  minPax: number;
  maxPax: number;
  priceCents: number;
}

export interface PricingRule {
  id: string;
  pricingMode: PricingMode;
  audience: PricingAudience;
  /** Higher wins when two rules are otherwise equally applicable. */
  priority: number;
  priceAdultCents: number;
  priceChildCents: number | null;
  priceInfantCents: number | null;
  priceGroupCents: number | null;
  /** Null means unbounded on that side. */
  validFrom: Date | null;
  validTo: Date | null;
  tiers: PriceTier[];
}

export interface PartySize {
  adults: number;
  children: number;
  infants: number;
}

export interface QuoteRequest {
  rules: PricingRule[];
  party: PartySize;
  /** The departure date, not the booking date: seasonality follows travel. */
  departureDate: Date;
  audience: PricingAudience;
}

export interface PriceLine {
  label: 'ADULT' | 'CHILD' | 'INFANT' | 'GROUP' | 'TIER';
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

export interface PriceBreakdown {
  ruleId: string;
  pricingMode: PricingMode;
  audience: PricingAudience;
  lines: PriceLine[];
  totalCents: number;
}

export type QuoteFailure =
  'NO_APPLICABLE_RULE' | 'EMPTY_PARTY' | 'NO_MATCHING_TIER' | 'GROUP_PRICE_MISSING';

export type QuoteResult =
  { ok: true; breakdown: PriceBreakdown } | { ok: false; reason: QuoteFailure };

/** Infants are carried, not seated: they never count towards capacity. */
export function payingHeadcount(party: PartySize): number {
  return party.adults + party.children;
}

export function totalHeadcount(party: PartySize): number {
  return party.adults + party.children + party.infants;
}

function coversDate(rule: PricingRule, date: Date): boolean {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

  if (rule.validFrom && day < startOfUtcDay(rule.validFrom)) return false;
  if (rule.validTo && day > startOfUtcDay(rule.validTo)) return false;

  return true;
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Selects the rule that applies.
 *
 * Resident pricing is opt-in: a resident falls back to the standard rate when
 * no resident rule exists, rather than being refused a price. Among equally
 * applicable rules, the highest priority wins, then the most specific validity
 * window — a one-week override should beat a season-long rule.
 *
 * A **private** booking does not fall back, and that asymmetry is the whole
 * rule (EF-110). A resident with no resident rate is a traveller who pays the
 * ordinary fare; a private party with no private rate would be buying a whole
 * twelve-seat minibus for the price of the two seats they filled. Refusing is
 * the only correct answer, and an operator who wants private sales sets a
 * price for them.
 */
export function selectRule(
  rules: PricingRule[],
  departureDate: Date,
  audience: PricingAudience,
): PricingRule | null {
  const applicable = rules.filter((rule) => coversDate(rule, departureDate));

  const forAudience = applicable.filter((rule) => rule.audience === audience);
  const candidates =
    forAudience.length > 0 || audience === 'PRIVATE'
      ? forAudience
      : applicable.filter((rule) => rule.audience === 'STANDARD');

  if (candidates.length === 0) return null;

  return [...candidates].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return windowLength(a) - windowLength(b);
  })[0]!;
}

/** Days covered by a rule; unbounded windows sort last. */
function windowLength(rule: PricingRule): number {
  if (!rule.validFrom || !rule.validTo) return Number.MAX_SAFE_INTEGER;
  return (startOfUtcDay(rule.validTo) - startOfUtcDay(rule.validFrom)) / 86_400_000;
}

export function quote(request: QuoteRequest): QuoteResult {
  const { rules, party, departureDate, audience } = request;

  if (payingHeadcount(party) === 0) {
    // An infant cannot travel unaccompanied, and a party of nobody is not a
    // booking. Catching it here keeps every downstream total meaningful.
    return { ok: false, reason: 'EMPTY_PARTY' };
  }

  const rule = selectRule(rules, departureDate, audience);
  if (!rule) return { ok: false, reason: 'NO_APPLICABLE_RULE' };

  switch (rule.pricingMode) {
    case 'PER_PERSON':
      return { ok: true, breakdown: perPerson(rule, party) };
    case 'PER_GROUP':
      return perGroup(rule);
    case 'TIERED':
      return tiered(rule, party);
  }
}

function perPerson(rule: PricingRule, party: PartySize): PriceBreakdown {
  const lines: PriceLine[] = [];

  const push = (label: PriceLine['label'], quantity: number, unit: number): void => {
    if (quantity <= 0) return;
    lines.push({ label, quantity, unitPriceCents: unit, totalCents: quantity * unit });
  };

  push('ADULT', party.adults, rule.priceAdultCents);

  // A missing child price means children pay the adult rate — never free by
  // omission, which would silently under-charge the whole catalogue.
  push('CHILD', party.children, rule.priceChildCents ?? rule.priceAdultCents);

  // Infants default to free: that is the sector norm, and an operator who
  // charges for them sets the price explicitly.
  push('INFANT', party.infants, rule.priceInfantCents ?? 0);

  return {
    ruleId: rule.id,
    pricingMode: rule.pricingMode,
    audience: rule.audience,
    lines,
    totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
  };
}

/**
 * Party size is deliberately not a parameter: one price covers the whole group
 * whatever its size, and headcount matters only for capacity. Taking it as an
 * argument would invite someone to start multiplying by it.
 */
function perGroup(rule: PricingRule): QuoteResult {
  if (rule.priceGroupCents === null) {
    return { ok: false, reason: 'GROUP_PRICE_MISSING' };
  }

  const line: PriceLine = {
    label: 'GROUP',
    quantity: 1,
    unitPriceCents: rule.priceGroupCents,
    totalCents: rule.priceGroupCents,
  };

  return {
    ok: true,
    breakdown: {
      ruleId: rule.id,
      pricingMode: rule.pricingMode,
      audience: rule.audience,
      lines: [line],
      totalCents: line.totalCents,
    },
  };
}

function tiered(rule: PricingRule, party: PartySize): QuoteResult {
  const paying = payingHeadcount(party);

  const tier = rule.tiers.find((t) => paying >= t.minPax && paying <= t.maxPax);
  if (!tier) return { ok: false, reason: 'NO_MATCHING_TIER' };

  // The tier sets the per-person rate; larger parties pay less each, which is
  // the point of tiering.
  const lines: PriceLine[] = [
    {
      label: 'TIER',
      quantity: paying,
      unitPriceCents: tier.priceCents,
      totalCents: paying * tier.priceCents,
    },
  ];

  if (party.infants > 0) {
    lines.push({
      label: 'INFANT',
      quantity: party.infants,
      unitPriceCents: rule.priceInfantCents ?? 0,
      totalCents: party.infants * (rule.priceInfantCents ?? 0),
    });
  }

  return {
    ok: true,
    breakdown: {
      ruleId: rule.id,
      pricingMode: rule.pricingMode,
      audience: rule.audience,
      lines,
      totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
    },
  };
}

// -----------------------------------------------------------------------------
// Commission
// -----------------------------------------------------------------------------

export type CommissionChannel = 'WEB' | 'CONCIERGE' | 'ADMIN' | 'WIDGET' | 'API' | 'KIOSK';

export interface CommissionInput {
  grossAmountCents: number;
  channel: CommissionChannel;
  /** Basis points; 2000 = 20 %. */
  standardRateBps: number;
  /** Concierge rate, and the share rebated to the establishment. */
  conciergeRateBps: number;
  hotelRebateBps: number;
  /** True when the booking came through the operator's own share link. */
  viaOperatorOwnLink: boolean;
}

export interface CommissionBreakdown {
  rateBps: number;
  commissionCents: number;
  hotelCommissionCents: number;
  operatorAmountCents: number;
}

/**
 * The rate follows the **channel**, never the person who entered the booking.
 *
 * Without that boundary, handing the operator's share link to a receptionist
 * would rebuild the informal cash arrangement the platform exists to replace —
 * and strip the establishment of its rebate on the way (RG-203, RG-232).
 */
export function computeCommission(input: CommissionInput): CommissionBreakdown {
  const { grossAmountCents, channel } = input;

  // Zero commission applies to the operator's *own* channels only. A booking
  // made for a hotel guest is a concierge booking whatever link was used.
  const rateBps =
    channel === 'CONCIERGE'
      ? input.conciergeRateBps
      : input.viaOperatorOwnLink
        ? 0
        : input.standardRateBps;

  // Rounded half-up to the centime, once, so the parts always sum to the whole.
  const commissionCents = Math.round((grossAmountCents * rateBps) / 10_000);

  const hotelCommissionCents =
    channel === 'CONCIERGE' ? Math.round((grossAmountCents * input.hotelRebateBps) / 10_000) : 0;

  return {
    rateBps,
    commissionCents,
    hotelCommissionCents,
    // The operator is paid the agreed price. The rebate comes out of the
    // platform's commission, never out of what the operator receives.
    operatorAmountCents: grossAmountCents - commissionCents,
  };
}
