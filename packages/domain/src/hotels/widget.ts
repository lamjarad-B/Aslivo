/**
 * The white-label booking widget (EF-239).
 *
 * An establishment embeds it on their own site. The traveller books what looks
 * like the hotel's own page, on the hotel's own domain, and the money and the
 * seat still move through the platform.
 *
 * Two decisions carry everything here.
 *
 * **The commission follows the channel, and the widget is not the desk.** A
 * widget booking pays the standard online rate with **no rebate** — the hotel is
 * already paid for this channel through their subscription, and stacking a
 * rebate on top would pay twice for one acquisition. `hotels.billing_model`
 * makes the two exclusive at contract level so the choice cannot be made per
 * booking, which is where arbitrage would otherwise live.
 *
 * **The widget is served cross-origin, so the origin is the credential.** It
 * runs on a domain the platform does not control, calling an API that creates
 * bookings. The only thing distinguishing a legitimate embed from anyone else's
 * page is the origin the browser reports, and the browser is the one party that
 * cannot lie about it.
 */

export type HotelBillingModel = 'COMMISSION_REBATE' | 'SUBSCRIPTION';

// -----------------------------------------------------------------------------
// Commission
// -----------------------------------------------------------------------------

export interface WidgetCommissionInput {
  grossAmountCents: number;
  /** The platform's standard online rate. */
  standardRateBps: number;
  billingModel: HotelBillingModel;
  /** The establishment's contractual rebate, in basis points of the gross. */
  rebateRateBps: number;
}

export interface WidgetCommission {
  rateBps: number;
  commissionCents: number;
  /** Always zero for the widget. Kept in the shape so callers cannot forget it. */
  hotelCommissionCents: 0;
  operatorAmountCents: number;
}

/**
 * What a widget booking earns, and what it does not.
 *
 * The rebate is zero whatever the establishment's billing model. Under
 * `SUBSCRIPTION` that is obvious — they pay a fee and keep their own channel.
 * Under `COMMISSION_REBATE` it is the part worth stating: the rebate exists to
 * pay a receptionist for *recommending* something, and nobody recommended
 * anything here. The guest found the hotel's own website and booked.
 *
 * Returned as a literal zero rather than a computed one so that a future change
 * to the rebate rate cannot leak into this path by accident.
 */
export function widgetCommission(input: WidgetCommissionInput): WidgetCommission {
  const commissionCents = Math.round((input.grossAmountCents * input.standardRateBps) / 10_000);

  return {
    rateBps: input.standardRateBps,
    commissionCents,
    hotelCommissionCents: 0,
    // The operator is paid the agreed price less the platform's commission,
    // exactly as on any other online channel. The widget changes who owns the
    // page, not what the operator earns.
    operatorAmountCents: input.grossAmountCents - commissionCents,
  };
}

// -----------------------------------------------------------------------------
// Origins
// -----------------------------------------------------------------------------

export type OriginRefusal = 'NO_ORIGIN' | 'NOT_ALLOWED' | 'MALFORMED';

/**
 * Whether a browser origin may embed this establishment's widget.
 *
 * Compared as parsed origins, never as strings. `https://riad.ma` and
 * `https://riad.ma:443` are the same origin and a string comparison says they
 * are not; `https://riad.ma.evil.test` merely *starts with* an allowed value
 * and a prefix comparison says it is fine. Both mistakes are common and only
 * one of them is harmless.
 *
 * Wildcards are deliberately unsupported. An establishment that cannot name its
 * own domains has not decided where its widget runs, and `*.riad.ma` includes
 * whatever subdomain their hosting provider hands to the next customer.
 */
export function isOriginAllowed(
  origin: string | undefined,
  allowed: string[],
): { ok: true } | { ok: false; reason: OriginRefusal } {
  if (!origin) return { ok: false, reason: 'NO_ORIGIN' };

  const candidate = normaliseOrigin(origin);
  if (!candidate) return { ok: false, reason: 'MALFORMED' };

  const permitted = allowed
    .map((value) => normaliseOrigin(value))
    .filter((value): value is string => value !== null);

  return permitted.includes(candidate) ? { ok: true } : { ok: false, reason: 'NOT_ALLOWED' };
}

/**
 * An origin reduced to scheme, host and non-default port.
 *
 * Returns null for anything that is not a usable origin — a path, a bare
 * hostname, a wildcard. Null is a refusal everywhere it is used, so a value
 * nobody can parse can never be permitted by accident.
 */
export function normaliseOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());

    // Only the two schemes a browser sends as an Origin for a page that could
    // embed the widget. `file:` and extension schemes report "null" or a
    // scheme nobody granted access to.
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname) return null;

    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Whether an origin may be registered at all.
 *
 * Plain http is refused outside development. The widget carries a traveller's
 * name and payment intent across a page the platform does not control, and
 * doing that over a channel anyone on the network can read is not a trade an
 * establishment can make on their guests' behalf.
 */
export function validateRegisterableOrigin(
  value: string,
  nodeEnv: string,
): { ok: true; origin: string } | { ok: false; reason: 'MALFORMED' | 'INSECURE' } {
  const origin = normaliseOrigin(value);
  if (!origin) return { ok: false, reason: 'MALFORMED' };

  if (nodeEnv !== 'development' && origin.startsWith('http://')) {
    return { ok: false, reason: 'INSECURE' };
  }

  return { ok: true, origin };
}
