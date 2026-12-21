/**
 * A discrepancy, always in dirhams and always from integer centimes.
 *
 * Signed on purpose: a reconciliation discrepancy has a direction, and a
 * back-office that renders `-771 200` as `771 200` hides which side is short.
 */
export function money(cents: number): string {
  return format(cents, 'exceptZero');
}

/**
 * An amount that has no direction: a booking's price, a batch total.
 *
 * A leading plus on every price reads as a movement, and on a screen where some
 * figures really are movements that is a distinction worth keeping.
 */
export function price(cents: number): string {
  return format(cents, 'auto');
}

function format(cents: number, signDisplay: 'exceptZero' | 'auto'): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 2,
    signDisplay,
  }).format(cents / 100);
}

/** Departures happen in Morocco, whatever the clock of the desk reading this. */
const ZONE = 'Africa/Casablanca';

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: ZONE,
  });
}

/**
 * A day, from an instant or from a bare `YYYY-MM-DD`.
 *
 * A bare date is parsed as UTC midnight, so it is read back in UTC: any other
 * zone could print the day before the one written on the document.
 */
export function day(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', {
    dateStyle: 'medium',
    timeZone: iso.length === 10 ? 'UTC' : ZONE,
  });
}
