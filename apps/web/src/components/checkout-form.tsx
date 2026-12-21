'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { clearCart } from '@/lib/cart';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * The booking form.
 *
 * Party size, a promotional code and a payment redirect cannot be links, which
 * is what earns this its JavaScript. Everything around it stays
 * server-rendered, so a reader with no JavaScript still sees the experience,
 * the price and the departures — they simply cannot complete a purchase, which
 * is the honest degradation.
 *
 * It takes lines, not a departure. One line is the fiche's ninety-second path
 * and keeps the party steppers; several are a basket (EF-169), whose parties
 * were set on the basket page beside the whole trip. The endpoints have taken
 * N lines since phase 2 — an order is N bookings with N operators — so this is
 * the last place that assumed one.
 *
 * The order of operations is the design. Pricing reserves nothing, so a
 * traveller adjusting the party size or trying a code takes no seats; only
 * pressing the final button does, and it does so under the same lock the desk
 * uses.
 *
 * **This form owns the price, and it is the only thing on the page that shows
 * one.** A page that also prints a server-rendered total above the form has two
 * prices on it, and the large one at the top is the one that never moves — so
 * somebody who adds five travellers reads the two-person figure in the heading
 * while the true total sits below the fold. The page states RG-160 in words
 * ("le prix affiché est le prix final"); a stale heading makes that sentence
 * false. The number lives here, beside the steppers that change it, and it is
 * repeated on the button that charges it.
 */

export interface CheckoutCopy {
  travellersLegend: string;
  adults: string;
  children: string;
  infants: string;
  infantsHint: string;
  contactLegend: string;
  name: string;
  email: string;
  phone: string;
  note: string;
  noteHint: string;
  resident: string;
  residentHint: string;
  promo: string;
  promoApply: string;
  paymentLegend: string;
  paymentCardIntl: string;
  paymentCardMa: string;
  paymentWallet: string;
  total: string;
  priceDetail: string;
  discount: string;
  pricing: string;
  submit: string;
  submitting: string;
  errors: string;
  required: string;
  quoteFailed: string;
  seatsGone: string;
  refused: string;
}

export interface CheckoutLine {
  slotId: string;
  adults: number;
  children: number;
  infants: number;
  /** Take the whole departure (EF-110). */
  private?: boolean;
}

interface Props {
  lines: CheckoutLine[];
  locale: TravellerLocale;
  apiUrl: string;
  copy: CheckoutCopy;
  initialTotalCents: number;
  /** Set when an establishment's embedded widget linked here (EF-239). */
  widgetSlug?: string;
  /** Set when the traveller followed an operator's own share link (EF-206). */
  operatorLinkToken?: string;
  /** Empty the basket once the order exists. Set by the basket page only. */
  clearsCart?: boolean;
  onCartQuote?: (quote: Quote | null) => void;
  /**
   * The single line is a privatisation (EF-110).
   *
   * The party steppers stay — the guide still needs to know who is coming —
   * but every seat on the departure is taken and the private rate applies, and
   * the total the form quotes reflects both because the server prices it.
   */
  privately?: boolean;
}

/** One priced row of a quote: three adults at 420, two children at 210. */
interface BreakdownLine {
  label: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

interface QuoteLine {
  slotId: string;
  grossAmountCents: number;
  discountCents: number;
  title?: string;
  breakdown?: { lines?: BreakdownLine[] } | null;
  surcharge?: { label?: string; amountCents?: number } | null;
}

export interface Quote {
  totalCents: number;
  discountCents: number;
  promotion: { applied: boolean; reason?: string } | null;
  lines?: QuoteLine[];
}

/**
 * The booking conditions, accepted before anything is held.
 *
 * Kept here rather than in each page's copy: it is the same sentence on the
 * fiche and on the basket, and it must not drift between the two.
 */
const TERMS_COPY: Record<TravellerLocale, { before: string; link: string; required: string }> = {
  fr: {
    before: 'J’ai lu et j’accepte les ',
    link: 'conditions de réservation',
    required: 'Acceptez les conditions de réservation pour continuer.',
  },
  en: {
    before: 'I have read and accept the ',
    link: 'booking conditions',
    required: 'Please accept the booking conditions to continue.',
  },
  es: {
    before: 'He leído y acepto las ',
    link: 'condiciones de reserva',
    required: 'Acepte las condiciones de reserva para continuar.',
  },
};

const LOCALE_TAG: Record<TravellerLocale, string> = {
  fr: 'fr-FR',
  en: 'en-GB',
  es: 'es-ES',
};

/**
 * Dirhams, grouped, without centimes.
 *
 * Formatted here rather than imported from the catalogue helpers: those run in
 * server components and pulling the module in would drag the whole API client
 * into a bundle the browser downloads before it can show a price.
 */
function money(cents: number, locale: TravellerLocale): string {
  return new Intl.NumberFormat(LOCALE_TAG[locale], {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function CheckoutForm({
  lines: input,
  locale,
  apiUrl,
  copy,
  initialTotalCents,
  widgetSlug,
  operatorLinkToken,
  clearsCart,
  onCartQuote,
  privately,
}: Props): React.ReactElement {
  // Basket users edit each party beside its activity, even with a single item.
  const single = !clearsCart && input.length === 1 ? input[0]! : null;
  const cartKey = clearsCart ? JSON.stringify(input) : '';
  const ids = useId();

  const [adults, setAdults] = useState(single?.adults ?? 2);
  const [children, setChildren] = useState(single?.children ?? 0);
  const [infants, setInfants] = useState(single?.infants ?? 0);
  const [isResident, setResident] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const orderKey = useRef<{ request: string; key: string } | null>(null);
  const [retry, setRetry] = useState(false);

  const [promoCode, setPromoCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CARD_INTL' | 'CARD_MA' | 'WALLET_MA'>(
    'CARD_INTL',
  );

  const [quote, setQuote] = useState<Quote>({
    totalCents: initialTotalCents,
    discountCents: 0,
    promotion: null,
  });

  // Two busy states, not one. Re-pricing and paying both have to lock the
  // button — nobody should be able to buy at a figure being recomputed — but
  // only one of them is "Traitement…", and a label that says so while somebody
  // is still choosing how many people are coming reads as a payment underway.
  const [pricing, setPricing] = useState(Boolean(clearsCart));
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lines = (): CheckoutLine[] =>
    single
      ? [
          {
            slotId: single.slotId,
            adults,
            children,
            infants,
            ...(privately ? { private: true } : {}),
          },
        ]
      : input;

  /**
   * Which quote is the current one.
   *
   * Debouncing thins the requests out; it does not order the answers. Two
   * quotes in flight can come back in either order, and the loser landing last
   * would leave the wrong total on screen — with nothing to indicate it, since
   * both are valid responses to something the traveller did ask for.
   */
  const sequence = useRef(0);

  // Re-priced whenever the party or the residency changes, not only when a
  // promotional code is applied. The page says, in so many words, that the
  // displayed price is the final price (RG-160); a total that stayed at the
  // two-adult figure while somebody added two children was not that, and the
  // number they agreed to on screen would not be the number on their card.
  //
  // Debounced, because the steppers fire per keystroke: typing "12" would
  // otherwise quote once for 1 and once for 12.
  const mounted = useRef(false);
  useEffect(() => {
    // Only the direct booking path receives an initial quote from the server.
    if (!mounted.current && !clearsCart) {
      mounted.current = true;
      return;
    }

    sequence.current += 1;
    setPricing(true);
    const timer = setTimeout(() => void refreshQuote(), 350);
    return () => clearTimeout(timer);
  }, [adults, children, infants, isResident, cartKey]);

  async function refreshQuote(): Promise<void> {
    const ticket = (sequence.current += 1);
    setPricing(true);
    setError(null);

    try {
      const response = await fetch(`${apiUrl}/api/v1/checkout/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          lines: lines(),
          language: locale,
          isResident,
          ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
        }),
      });

      if (ticket !== sequence.current) return;

      if (!response.ok) throw new Error(copy.quoteFailed);

      const priced = (await response.json()) as Quote;
      if (ticket !== sequence.current) return;

      setQuote(priced);
      setQuoteFailed(false);
      onCartQuote?.(priced);
    } catch {
      if (ticket === sequence.current) {
        setError(copy.quoteFailed);
        setQuoteFailed(true);
        onCartQuote?.(null);
      }
    } finally {
      if (ticket === sequence.current) setPricing(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pricing || submitting || quoteFailed || (quote.promotion && !quote.promotion.applied))
      return;

    // Checked here because the form is `noValidate`: the API refuses an order
    // without it, and saying so before a round trip is kinder than a refusal.
    if (!acceptedTerms) {
      setError(TERMS_COPY[locale].required);
      return;
    }

    setSubmitting(true);
    setError(null);

    const form = new FormData(event.currentTarget);

    try {
      const payload = {
        lines: lines(),
        traveller: {
          fullName: String(form.get('fullName') ?? ''),
          email: String(form.get('email') ?? ''),
          phone: String(form.get('phone') ?? ''),
          language: locale,
          isResident,
          ...(form.get('note') ? { note: String(form.get('note')) } : {}),
        },
        // The channel the booking is attributed to. An operator's own link
        // is its own source, because it is the one whose commission is zero
        // and the marketing dashboard counts it separately.
        source: operatorLinkToken ? 'OPERATOR_LINK' : 'DIRECT',
        ...(widgetSlug ? { widgetSlug } : {}),
        ...(operatorLinkToken ? { operatorLinkToken } : {}),
        ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
        // Generated here, so a traveller whose connection drops as they
        // submit and presses the button again gets their original order back
        // rather than a second set of seats.
        acceptTerms: true,
      };
      const request = JSON.stringify(payload);
      if (orderKey.current?.request !== request)
        orderKey.current = { request, key: crypto.randomUUID() };
      const created = await fetch(`${apiUrl}/api/v1/checkout/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, idempotencyKey: orderKey.current.key }),
      });
      if (created.status === 409) {
        setError(copy.seatsGone);
        return;
      }

      if (!created.ok) {
        setError(copy.refused);
        return;
      }

      setRetry(true);
      const order = (await created.json()) as {
        orderId: string;
        status: string;
        totalCents: number;
      };
      if (order.status === 'CONFIRMED' || order.status === 'PARTIALLY_CANCELLED') {
        if (clearsCart) clearCart();
        window.location.href = `/${locale}/commande/${order.orderId}/`;
        return;
      }
      if (order.totalCents !== quote.totalCents) {
        await fetch(`${apiUrl}/api/v1/checkout/orders/${order.orderId}/abandon`, {
          method: 'POST',
        });
        orderKey.current = null;
        setRetry(false);
        await refreshQuote();
        setError(copy.quoteFailed);
        return;
      }

      // Payment is started immediately, because the seats are now held on a
      // clock. Sending the traveller to a summary page first would spend part
      // of that window on a screen that tells them nothing new.
      const payment = await fetch(`${apiUrl}/api/v1/checkout/orders/${order.orderId}/payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          method: paymentMethod,
          returnUrl: `${window.location.origin}/${locale}/commande/${order.orderId}/`,
        }),
      });

      if (!payment.ok) {
        setError(copy.refused);
        return;
      }
      const intent = (await payment.json()) as { redirectUrl?: string | null; status: string };
      if (!intent.redirectUrl && intent.status !== 'CAPTURED') {
        setError(copy.refused);
        return;
      }
      if (clearsCart) clearCart();

      window.location.href =
        intent.redirectUrl ?? `${window.location.origin}/${locale}/commande/${order.orderId}/`;
    } catch {
      setError(copy.refused);
    } finally {
      setSubmitting(false);
    }
  }

  const busy = pricing || submitting;

  // Adult, child, infant — the words the form already uses for the steppers, so
  // the breakdown reads back what was set rather than naming the same people a
  // second way.
  const partyLabel: Record<string, string> = {
    ADULT: copy.adults,
    CHILD: copy.children,
    INFANT: copy.infants,
  };

  const breakdown = (quote.lines ?? []).flatMap((line, index) => {
    const rows = (line.breakdown?.lines ?? []).filter((row) => row.quantity > 0);
    const surcharge = line.surcharge;

    return [
      // Only a basket needs to say which experience a row belongs to. On a
      // fiche there is one, and its title is the heading above the form.
      ...(input.length > 1 && line.title
        ? [{ key: `t${index}`, heading: line.title, detail: '', amount: '' }]
        : []),
      ...rows.map((row) => ({
        key: `${index}-${row.label}`,
        heading: '',
        detail: `${row.quantity} × ${partyLabel[row.label] ?? row.label} · ${money(
          row.unitPriceCents,
          locale,
        )}`,
        amount: money(row.totalCents, locale),
      })),
      ...(surcharge && surcharge.amountCents
        ? [
            {
              key: `s${index}`,
              heading: '',
              detail: surcharge.label ?? '',
              amount: money(surcharge.amountCents, locale),
            },
          ]
        : []),
    ];
  });

  return (
    <form onChange={() => setRetry(false)} onSubmit={submit} className="checkout" noValidate>
      {/*
        Only for a single departure. A basket's parties belong beside the lines
        they apply to, on the basket page, where changing one shows what that
        line now costs — not to one set of steppers that would silently edit
        whichever line happened to be first.
      */}
      {single ? (
        <fieldset className="checkout-block">
          <legend>{copy.travellersLegend}</legend>

          <div className="counters">
            <Counter
              id={`${ids}-adults`}
              label={copy.adults}
              value={adults}
              min={1}
              onChange={setAdults}
            />
            <Counter
              id={`${ids}-children`}
              label={copy.children}
              value={children}
              min={0}
              onChange={setChildren}
            />
            <Counter
              id={`${ids}-infants`}
              label={copy.infants}
              hint={copy.infantsHint}
              value={infants}
              min={0}
              onChange={setInfants}
            />
          </div>

          <p className="checkout-check">
            <input
              id={`${ids}-resident`}
              type="checkbox"
              checked={isResident}
              onChange={(event) => setResident(event.target.checked)}
            />
            <label htmlFor={`${ids}-resident`}>
              {copy.resident}
              <span className="muted"> {copy.residentHint}</span>
            </label>
          </p>
        </fieldset>
      ) : null}

      {/*
        The price, where the controls that change it are. Announced politely, so
        a screen-reader user who adjusts the party hears the new total instead
        of having to go looking for it (WCAG 4.1.3).
      */}
      <div className="checkout-price">
        <p className="checkout-total" aria-live="polite" aria-busy={pricing}>
          <span>{copy.total}</span>
          <strong>{pricing || quoteFailed ? '—' : money(quote.totalCents, locale)}</strong>
        </p>

        {pricing ? (
          <p className="checkout-pricing" role="status">
            {copy.pricing}
          </p>
        ) : null}

        {breakdown.length > 0 ? (
          <>
            <h3 className="checkout-detail-head">{copy.priceDetail}</h3>
            <ul className="checkout-breakdown">
              {breakdown.map((row) =>
                row.heading ? (
                  <li key={row.key} className="checkout-breakdown-head">
                    {row.heading}
                  </li>
                ) : (
                  <li key={row.key}>
                    <span>{row.detail}</span>
                    <span>{row.amount}</span>
                  </li>
                ),
              )}
              {quote.discountCents > 0 ? (
                <li className="checkout-discount">
                  <span>{copy.discount}</span>
                  <span>−{money(quote.discountCents, locale)}</span>
                </li>
              ) : null}
            </ul>
          </>
        ) : null}

        <div className="promo-row">
          <label htmlFor={`${ids}-promo`}>{copy.promo}</label>
          <input
            id={`${ids}-promo`}
            value={promoCode}
            onChange={(event) => {
              setPromoCode(event.target.value);
              setQuoteFailed(true);
              sequence.current++;
              setPricing(false);
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void refreshQuote()}
            disabled={busy}
          >
            {copy.promoApply}
          </button>
        </div>

        {/*
          The refused code is reported with its reason rather than silently
          dropped. Charging the full price after somebody entered a code is the
          version of this they discover on their card statement.
        */}
        {quote.promotion && !quote.promotion.applied ? (
          <p role="status" className="notice notice-error">
            {quote.promotion.reason}
          </p>
        ) : null}
      </div>

      <fieldset className="checkout-block">
        <legend>{copy.contactLegend}</legend>

        <div className="checkout-fields">
          <Field
            id={`${ids}-name`}
            name="fullName"
            label={copy.name}
            autoComplete="name"
            required
          />
          <Field
            id={`${ids}-email`}
            name="email"
            type="email"
            label={copy.email}
            autoComplete="email"
            required
          />
          <Field
            id={`${ids}-phone`}
            name="phone"
            type="tel"
            label={copy.phone}
            autoComplete="tel"
            required
          />
          <Field
            id={`${ids}-note`}
            name="note"
            label={copy.note}
            hint={copy.noteHint}
            wide
            multiline
          />
        </div>
      </fieldset>

      <fieldset className="checkout-block">
        <legend>{copy.paymentLegend}</legend>

        {/*
          A whole row is the target, not the six-millimetre circle inside it
          (WCAG 2.5.5). These are three choices on a phone, at the last step
          before money moves.
        */}
        <div className="pay-choices">
          {(
            [
              ['CARD_INTL', copy.paymentCardIntl],
              ['CARD_MA', copy.paymentCardMa],
              ['WALLET_MA', copy.paymentWallet],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              htmlFor={`${ids}-pay-${value}`}
              className={paymentMethod === value ? 'pay-choice is-chosen' : 'pay-choice'}
            >
              <input
                id={`${ids}-pay-${value}`}
                type="radio"
                name="paymentMethod"
                checked={paymentMethod === value}
                onChange={() => setPaymentMethod(value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {/*
        role="alert" rather than aria-live: a refusal has to interrupt. Somebody
        who has just pressed the button is not reading the rest of the page.
      */}
      <p className="checkout-check">
        <input
          id={`${ids}-terms`}
          type="checkbox"
          checked={acceptedTerms}
          onChange={(event) => setAcceptedTerms(event.target.checked)}
          aria-required="true"
        />
        <label htmlFor={`${ids}-terms`}>
          {TERMS_COPY[locale].before}
          {/* A new tab: following the link must not lose a half-filled form. */}
          <a href={`/${locale}/conditions/`} target="_blank" rel="noopener">
            {TERMS_COPY[locale].link}
          </a>
        </label>
      </p>

      {error ? (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      ) : null}

      {/*
        The amount is on the button. It is the last thing read before the card
        page opens, and it is the figure being charged — repeating it here costs
        nothing and removes the one place a traveller could press "pay" while
        looking at a number further up the page.
      */}
      <button
        type="submit"
        className="btn btn-block book"
        disabled={busy || quoteFailed || quote.promotion?.applied === false}
      >
        {submitting
          ? copy.submitting
          : pricing || quoteFailed
            ? copy.submit
            : `${retry ? { fr: 'Réessayer le paiement', en: 'Retry payment', es: 'Reintentar el pago' }[locale] : copy.submit} · ${money(quote.totalCents, locale)}`}
      </button>
    </form>
  );
}

function Counter({
  id,
  label,
  hint,
  value,
  min,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  onChange: (next: number) => void;
}): React.ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <p className="counter">
      <label htmlFor={id}>{label}</label>
      {/*
        A number input rather than plus and minus buttons. It is one control
        instead of two, it carries its own keyboard behaviour, and a reader
        using a screen magnifier is not hunting for a small target — which is
        what a pair of icon buttons becomes at 200 % zoom.
      */}
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={50}
        value={draft ?? String(value)}
        onBlur={() => setDraft(null)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          if (!raw) return;
          const next = Number(raw);
          if (Number.isInteger(next) && next >= min && next <= 50) onChange(next);
        }}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
      />
      {hint ? (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
    </p>
  );
}

function Field({
  id,
  name,
  label,
  hint,
  type = 'text',
  autoComplete,
  required,
  wide,
  multiline,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  type?: string;
  autoComplete?: string;
  required?: boolean;
  wide?: boolean;
  multiline?: boolean;
}): React.ReactElement {
  return (
    <p className={wide ? 'checkout-field is-wide' : 'checkout-field'}>
      {/*
        A real label, always. A placeholder is not a label: it disappears the
        moment somebody types, which leaves a form nobody can re-read — and
        screen readers do not reliably announce it at all (WCAG 3.3.2).
      */}
      <label htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {multiline ? (
        <textarea
          id={id}
          name={name}
          rows={3}
          {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        />
      ) : (
        <input
          id={id}
          name={name}
          type={type}
          {...(autoComplete ? { autoComplete } : {})}
          {...(required ? { required: true } : {})}
          {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        />
      )}
      {hint ? (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
    </p>
  );
}
