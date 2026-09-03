import type { TravellerLocale } from '@aslivo/seo';
import { messages, support } from '@/lib/site';

/**
 * The six things true of every booking, said once and early.
 *
 * Each one is written from the specification rather than from the habits of the
 * catalogues this pattern is borrowed from:
 *
 * - free cancellation is module 4's "gratuite jusqu'à 24 h par défaut", which is
 *   why the line says *depending on the experience* — the window is a column on
 *   the listing, not a platform constant;
 * - the price promise is module 4's "prix affiché = prix final", the one the
 *   fiche prints as a zero service fee;
 * - the operator check is module 1's compliance fields — trade register, civil
 *   liability cover, guide licence — with module 10 unpublishing a listing when
 *   a document lapses;
 * - booking without an account is module 4 as well, and is the one of the four
 *   that no international catalogue offers.
 *
 * Two more were added once they had something behind them: the seat, which is
 * module 2's atomic decrement and the platform's strongest verifiable claim
 * against a demand forecast; and the support line, which appears only when a
 * channel is actually configured — see `support` in lib/site.
 *
 * One promise from the reference this was modelled on stays absent. "Pay on
 * arrival, cash accepted" is in the specification but not in the checkout,
 * which offers two cards and a Moroccan wallet. It goes up the day it is real.
 */

/** Stroke icons, drawn inline: no request, and no dependency on `img-src`. */
const ICONS = {
  cancel: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </>
  ),
  price: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  verified: (
    <>
      <path d="M12 3l2.1 1.6 2.6-.2.9 2.5 2.2 1.4-.9 2.5.9 2.5-2.2 1.4-.9 2.5-2.6-.2L12 21l-2.1-1.6-2.6.2-.9-2.5L4.2 15.7l.9-2.5-.9-2.5 2.2-1.4.9-2.5 2.6.2z" />
      <path d="M9 12.2l2 2 4-4.2" />
    </>
  ),
  account: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3.5 7l8.5 6 8.5-6" />
    </>
  ),
  seat: (
    <>
      <path d="M4 7V5.5A1.5 1.5 0 015.5 4h13A1.5 1.5 0 0120 5.5V7" />
      <path d="M4 12h16" />
      <path d="M6 12v7m12-7v7" />
      <path d="M4 7a2 2 0 010 4m16-4a2 2 0 000 4" />
    </>
  ),
  support: (
    <>
      <path d="M20.5 12a8.5 8.5 0 01-12.7 7.4L3.5 20.5l1.1-4.3A8.5 8.5 0 1120.5 12z" />
      <path d="M8.5 9.5c0 3 2.5 5.5 5.5 5.5" />
    </>
  ),
} as const;

const ITEMS = [
  { icon: 'cancel', title: 'uspCancelTitle', body: 'uspCancelBody' },
  { icon: 'price', title: 'uspPriceTitle', body: 'uspPriceBody' },
  { icon: 'seat', title: 'uspSeatTitle', body: 'uspSeatBody' },
  { icon: 'verified', title: 'uspVerifiedTitle', body: 'uspVerifiedBody' },
  { icon: 'account', title: 'uspAccountTitle', body: 'uspAccountBody' },
  { icon: 'support', title: 'uspSupportTitle', body: 'uspSupportBody' },
] as const;

export function Guarantees({ locale }: { locale: TravellerLocale }) {
  const copy = messages[locale];

  /*
   * The support promise stands only where a channel answers.
   *
   * Module 9 puts a WhatsApp line seven days a week and a 24-hour emergency
   * number in scope, but scope is not a phone that rings: printed with nothing
   * configured behind it, this line sends someone looking for help to a page
   * with no number on it, at the moment they most need one.
   */
  const items = ITEMS.filter((item) => item.icon !== 'support' || support.whatsapp);

  return (
    <section className="usps" aria-labelledby="usps-title">
      {/* Named for a screen reader, invisible on screen: the headings
          below already say what this strip is to anyone who can see it. */}
      <h2 id="usps-title" className="sr-only">
        {copy['uspTitle']}
      </h2>

      <ul>
        {items.map((item) => (
          <li key={item.title}>
            {/*
              Decoration. Each glyph repeats the heading beside it, so a screen
              reader announcing it would say everything twice (WCAG 1.1.1).
            */}
            <svg
              className="usp-icon"
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              {ICONS[item.icon]}
            </svg>

            <span>
              <b>{copy[item.title]}</b>
              <small>{copy[item.body]}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
