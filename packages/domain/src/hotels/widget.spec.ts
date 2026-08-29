import { describe, expect, it } from 'vitest';
import {
  isOriginAllowed,
  normaliseOrigin,
  validateRegisterableOrigin,
  widgetCommission,
} from './widget';

describe('widget commission (EF-239)', () => {
  const base = { grossAmountCents: 100_000, standardRateBps: 2000, rebateRateBps: 800 };

  it('charges the standard online rate', () => {
    const result = widgetCommission({ ...base, billingModel: 'SUBSCRIPTION' });

    expect(result).toMatchObject({ rateBps: 2000, commissionCents: 20_000 });
  });

  it('pays no rebate under a subscription', () => {
    // They pay a monthly fee and keep their own channel. A rebate on top would
    // pay twice for one acquisition.
    expect(widgetCommission({ ...base, billingModel: 'SUBSCRIPTION' }).hotelCommissionCents).toBe(
      0,
    );
  });

  it('pays no rebate under commission-and-rebate either', () => {
    // The part worth stating. A rebate exists to pay a receptionist for
    // recommending something, and nobody recommended anything here — the guest
    // found the hotel's own website and booked.
    expect(
      widgetCommission({ ...base, billingModel: 'COMMISSION_REBATE' }).hotelCommissionCents,
    ).toBe(0);
  });

  it('leaves the operator exactly what any other online channel would', () => {
    // The widget changes who owns the page, not what the operator earns.
    const result = widgetCommission({ ...base, billingModel: 'COMMISSION_REBATE' });

    expect(result.operatorAmountCents).toBe(80_000);
    expect(result.operatorAmountCents + result.commissionCents).toBe(100_000);
  });

  it('rounds once, so the parts still sum to the whole', () => {
    const result = widgetCommission({
      grossAmountCents: 33_333,
      standardRateBps: 1850,
      billingModel: 'SUBSCRIPTION',
      rebateRateBps: 0,
    });

    expect(result.operatorAmountCents + result.commissionCents).toBe(33_333);
  });
});

describe('widget origins', () => {
  const allowed = ['https://riad-atlas.ma', 'https://www.riad-atlas.ma'];

  it('allows a registered origin', () => {
    expect(isOriginAllowed('https://riad-atlas.ma', allowed)).toEqual({ ok: true });
  });

  it('treats a default port as the same origin', () => {
    // A string comparison says these differ. They do not, and refusing the
    // second breaks an embed that is entirely legitimate.
    expect(isOriginAllowed('https://riad-atlas.ma:443', allowed)).toEqual({ ok: true });
  });

  it('refuses an origin that merely starts with an allowed one', () => {
    // The mistake a prefix comparison makes, and the one that matters: this
    // domain belongs to somebody else.
    expect(isOriginAllowed('https://riad-atlas.ma.evil.test', allowed)).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });

  it('refuses a different scheme on the same host', () => {
    // http and https are different origins. The widget carries a traveller's
    // name across a page the platform does not control.
    expect(isOriginAllowed('http://riad-atlas.ma', allowed)).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });

  it('refuses a subdomain that was never registered', () => {
    // No wildcards: `*.riad-atlas.ma` includes whatever subdomain the hosting
    // provider hands to the next customer.
    expect(isOriginAllowed('https://staging.riad-atlas.ma', allowed)).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });

  it('refuses a request that carries no origin at all', () => {
    // The origin is the credential here. Absent means unauthenticated, not
    // trusted.
    expect(isOriginAllowed(undefined, allowed)).toEqual({ ok: false, reason: 'NO_ORIGIN' });
  });

  it('refuses an unparseable origin', () => {
    expect(isOriginAllowed('riad-atlas.ma', allowed)).toEqual({ ok: false, reason: 'MALFORMED' });
    expect(isOriginAllowed('null', allowed)).toEqual({ ok: false, reason: 'MALFORMED' });
  });

  it('refuses everything when nothing is registered', () => {
    // An establishment that has declared no origin has not decided where its
    // widget runs. Defaulting to "anywhere" would be the wrong reading.
    expect(isOriginAllowed('https://riad-atlas.ma', [])).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    });
  });

  it('ignores an unparseable entry in the allow list rather than trusting it', () => {
    expect(
      isOriginAllowed('https://riad-atlas.ma', ['not-a-url', 'https://riad-atlas.ma']),
    ).toEqual({ ok: true });
  });
});

describe('registering an origin', () => {
  it('accepts a normalised https origin', () => {
    expect(validateRegisterableOrigin('https://riad-atlas.ma/reservation', 'production')).toEqual({
      ok: true,
      origin: 'https://riad-atlas.ma',
    });
  });

  it('refuses plain http outside development', () => {
    // Doing this over a channel anyone on the network can read is not a trade
    // an establishment can make on their guests' behalf.
    expect(validateRegisterableOrigin('http://riad-atlas.ma', 'production')).toEqual({
      ok: false,
      reason: 'INSECURE',
    });
  });

  it('allows plain http in development', () => {
    expect(validateRegisterableOrigin('http://localhost:4000', 'development')).toEqual({
      ok: true,
      origin: 'http://localhost:4000',
    });
  });

  it('refuses anything that is not an origin', () => {
    expect(validateRegisterableOrigin('riad-atlas.ma', 'production')).toEqual({
      ok: false,
      reason: 'MALFORMED',
    });
  });
});

describe('origin normalisation', () => {
  it('strips path, query and fragment', () => {
    expect(normaliseOrigin('https://riad-atlas.ma/a/b?c=1#d')).toBe('https://riad-atlas.ma');
  });

  it('keeps a non-default port', () => {
    expect(normaliseOrigin('https://riad-atlas.ma:8443')).toBe('https://riad-atlas.ma:8443');
  });

  it('rejects schemes a browser would never send for an embed', () => {
    expect(normaliseOrigin('file:///tmp/page.html')).toBeNull();
    expect(normaliseOrigin('chrome-extension://abcdef')).toBeNull();
  });
});
