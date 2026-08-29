/**
 * Money, always in dirhams and always from integer centimes.
 *
 * Signed on purpose: a reconciliation discrepancy has a direction, and a
 * back-office that renders `-771 200` as `771 200` hides which side is short.
 */
export function money(cents: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 2,
    signDisplay: 'exceptZero',
  }).format(cents / 100);
}
