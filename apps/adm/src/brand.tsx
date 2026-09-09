import { MARK } from '@aslivo/brand';

/**
 * The Aslivo lock-up.
 *
 * The plain lock-up, with no qualifier.
 *
 * The charter locks three sub-brands — Pro, Concierge, Connect — and an
 * internal back office is not among them. Inventing a fourth qualifier here
 * would be extending the charter rather than applying it, so this tool carries
 * the brand as it stands.
 *
 * The arch comes from @aslivo/brand, so this, the traveller header, the favicon
 * and the printed voucher are one drawing rather than four copies of it. Only
 * the height is ever set — in base.css — because the charter forbids
 * restretching the 1.43 proportion, and fixing one dimension is how that holds.
 */
export function Lockup() {
  return (
    <span className="aslivo-lockup">
      {/* Decoration beside a logotype that already names the brand: without
          this a screen reader announces the company twice. */}
      <svg className="aslivo-mark" viewBox={MARK.viewBox} aria-hidden="true" focusable="false">
        <path d={MARK.path} fill="var(--aslivo-sienne)" />
      </svg>
      <span className="aslivo-logotype">ASLIVO</span>
    </span>
  );
}
