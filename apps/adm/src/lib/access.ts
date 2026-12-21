/**
 * Which section each role can open.
 *
 * A mirror of the `@RequireRoles` on the route each section reads first — not a
 * control. The API refuses on its own whatever this file says; what it buys is
 * a menu without doors that do not open, and a first screen that is somebody's
 * own work rather than a refusal.
 */

type AdminRole = 'ADMIN' | 'OPS' | 'CONTENT' | 'SUPPORT';

export const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrateur',
  OPS: 'Opérations',
  CONTENT: 'Contenu',
  SUPPORT: 'Support',
} satisfies Record<AdminRole, string>;

const SECTION_ROLES = {
  reconciliation: ['ADMIN', 'OPS'],
  bookings: ['ADMIN', 'OPS', 'SUPPORT'],
  incidents: ['ADMIN', 'OPS', 'SUPPORT'],
  disputes: ['ADMIN', 'OPS', 'SUPPORT'],
  payouts: ['ADMIN', 'OPS'],
  promotions: ['ADMIN', 'OPS'],
  currencies: ['ADMIN', 'OPS'],
  operators: ['ADMIN', 'OPS', 'SUPPORT'],
  compliance: ['ADMIN', 'OPS', 'SUPPORT'],
  hotels: ['ADMIN', 'OPS', 'SUPPORT'],
  catalog: ['ADMIN', 'CONTENT'],
  reviews: ['ADMIN', 'OPS', 'SUPPORT'],
  editorial: ['ADMIN', 'CONTENT'],
  insights: ['ADMIN', 'OPS'],
  audit: ['ADMIN'],
} as const satisfies Record<string, readonly AdminRole[]>;

export type Section = keyof typeof SECTION_ROLES;

export function canOpen(role: string, section: Section): boolean {
  return (SECTION_ROLES[section] as readonly string[]).includes(role);
}
