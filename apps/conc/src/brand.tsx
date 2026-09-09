import { MARK } from '@aslivo/brand';

/**
 * The Aslivo lock-up.
 *
 * The concierge desk: "Aslivo Concierge", one of the three sub-brands the
 * charter locks.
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
      {/*
        The qualifier: never capitals, never serifs, never above 45 % of the
        logotype's height, on the baseline one full space away. The charter
        locks Pro, Concierge and Connect, and gives none of them a sign of
        their own — the arch above is the only mark any of them gets.
      */}
      <span className="aslivo-qualifier">Concierge</span>
    </span>
  );
}
