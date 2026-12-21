/**
 * The traveller's basket (EF-169, EF-111).
 *
 * Held in `localStorage` on the traveller's own device, and nowhere else. Two
 * reasons, and the second is the important one:
 *
 * - There is no account. Acceptance criterion 2 allows ninety seconds from an
 *   experience page to a paid booking and nobody creates an account inside
 *   that, so there is no server-side identity to hang a basket on.
 * - A basket holds no seats. Seats are held by `capacity_holds` at checkout,
 *   on a clock. A basket that reserved capacity while somebody browsed would
 *   let one reader empty an operator's week by opening tabs, and would have to
 *   expire — which is a server-side lifecycle for something a traveller thinks
 *   of as a list.
 *
 * So this is a list of intentions, priced fresh every time it is shown, and
 * every line is re-checked against real availability at checkout. A departure
 * that filled while the basket sat there is refused at the quote, which is the
 * honest moment to say so.
 */

const KEY = 'aslivo.cart.v1';

export interface CartLine {
  slotId: string;
  /** The listing, so a line can link back to the page it came from. */
  slug: string;
  title: string;
  startsAt: string;
  /** Casablanca wall time from the server, independent of the browser's timezone database. */
  localStart?: string;
  adults: number;
  children: number;
  infants: number;
}

export type CartRejection = 'FULL' | 'DUPLICATE';

/**
 * The cap the domain enforces server-side.
 *
 * Written out rather than imported from '@aslivo/domain'. This module runs in
 * the browser, and pulling a package barrel into the client bundle to read one
 * integer costs every visitor whatever the bundler fails to shake out of it.
 * cart.spec.ts imports the real constant and asserts the two agree, which is
 * the guarantee the import was for, paid for at build time instead.
 */
export const MAX_LINES = 10;

function isLine(value: unknown): value is CartLine {
  if (typeof value !== 'object' || value === null) return false;
  const line = value as Record<string, unknown>;

  return (
    typeof line['slotId'] === 'string' &&
    typeof line['slug'] === 'string' &&
    typeof line['title'] === 'string' &&
    typeof line['startsAt'] === 'string' &&
    (line['localStart'] === undefined ||
      (typeof line['localStart'] === 'string' &&
        Number.isFinite(Date.parse(line['localStart'])))) &&
    typeof line['adults'] === 'number' &&
    typeof line['children'] === 'number' &&
    typeof line['infants'] === 'number'
  );
}

/**
 * Every line currently in the basket.
 *
 * Validated on the way out, not trusted. `localStorage` is writable by anything
 * that runs on this origin and survives deployments, so the shape that comes
 * back may be from a version of this file that no longer exists — or from
 * somebody who typed it into a console. A line that does not parse is dropped
 * rather than allowed to reach a fetch body.
 */
export function readCart(): CartLine[] {
  if (typeof window === 'undefined') return [];

  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter(isLine)
      .filter((line) => Date.parse(line.startsAt) > Date.now())
      .slice(0, MAX_LINES);
  } catch {
    // Private browsing, a full quota, a disabled store: a basket is a
    // convenience and none of these should break the page it is drawn on.
    return [];
  }
}

function write(lines: CartLine[]): CartLine[] {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(lines));
    // Storage events fire in *other* tabs only, so the header in this one is
    // told directly. Without it a basket count sits stale until navigation.
    window.dispatchEvent(new CustomEvent(CART_CHANGED));
  } catch {
    /* See readCart: the basket degrades, the page does not. */
  }

  return lines;
}

export const CART_CHANGED = 'aslivo:cart';

export function addLine(line: CartLine): { ok: true } | { ok: false; reason: CartRejection } {
  const lines = readCart();

  // The same departure twice is not two bookings, it is a bigger party — and
  // the server refuses it as DUPLICATE_SLOT, so catching it here is the
  // difference between an explanation and a rejected checkout.
  if (lines.some((existing) => existing.slotId === line.slotId)) {
    return { ok: false, reason: 'DUPLICATE' };
  }

  if (lines.length >= MAX_LINES) return { ok: false, reason: 'FULL' };

  write([...lines, line]);
  return { ok: true };
}

export function removeLine(slotId: string): CartLine[] {
  return write(readCart().filter((line) => line.slotId !== slotId));
}

export function setParty(
  slotId: string,
  party: { adults: number; children: number; infants: number },
): CartLine[] {
  return write(readCart().map((line) => (line.slotId === slotId ? { ...line, ...party } : line)));
}

export function clearCart(): CartLine[] {
  return write([]);
}

/** What the checkout endpoints take: the party, and nothing the client made up. */
export function toQuoteLines(
  lines: CartLine[],
): { slotId: string; adults: number; children: number; infants: number }[] {
  return lines.map((line) => ({
    slotId: line.slotId,
    adults: line.adults,
    children: line.children,
    infants: line.infants,
  }));
}
