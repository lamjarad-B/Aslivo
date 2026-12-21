'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { readCart, removeLine, setParty, toQuoteLines, type CartLine } from '@/lib/cart';
import { CheckoutForm, type Quote, type CheckoutCopy } from '@/components/checkout-form';

/**
 * The basket (EF-169, EF-111).
 *
 * One order, N bookings, N operators — which the database, the ledger and the
 * checkout have been built for since phase 2. This is the screen that finally
 * produces one.
 *
 * Everything here is client-side because the basket is: it lives in this
 * browser's storage and the server has never heard of it. The prices are not,
 * though. Every total on this page comes from `/checkout/quote`, re-fetched
 * whenever a line or a party changes, because a basket assembled on Tuesday and
 * opened on Thursday may contain a departure that filled, a seasonal rate that
 * started, or a promotion that ended. Pricing it locally would show a number
 * the checkout then refuses.
 */

export interface CartCopy {
  empty: string;
  emptyHint: string;
  browse: string;
  remove: string;
  adults: string;
  children: string;
  infants: string;
  total: string;
  pricing: string;
  priceFailed: string;
  unavailable: string;
}

export function CartView({
  locale,
  apiUrl,
  copy,
  checkoutCopy,
}: {
  locale: TravellerLocale;
  apiUrl: string;
  copy: CartCopy;
  checkoutCopy: CheckoutCopy;
}) {
  // Formatted here rather than passed in. A server component cannot hand a
  // function to a client one, and importing the site's formatters would pull
  // `lib/api` — with the internal API origin in it — into the browser bundle.
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 2,
  });
  const formatDeparture = (line: CartLine): string =>
    new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: line.localStart ? 'UTC' : 'Africa/Casablanca',
    }).format(new Date(line.localStart ?? line.startsAt));
  const formatMoney = (cents: number): string => money.format(cents / 100);
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [pricedCart, setPricedCart] = useState<{ lines: CartLine[]; quote: Quote | null }>();
  useEffect(() => {
    setLines(readCart());
    const expire = () =>
      setLines((current) =>
        current?.some((line) => Date.parse(line.startsAt) <= Date.now())
          ? current.filter((line) => Date.parse(line.startsAt) > Date.now())
          : current,
      );
    const timer = window.setInterval(expire, 30000);
    window.addEventListener('focus', expire);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', expire);
    };
  }, []);

  if (lines === null) return <p aria-live="polite">{copy.pricing}</p>;

  if (lines.length === 0) {
    return (
      <div className="notice">
        <p>{copy.empty}</p>
        <p>{copy.emptyHint}</p>
        <p>
          <Link href={`/${locale}/experiences/`} className="btn btn-secondary">
            {copy.browse}
          </Link>
        </p>
      </div>
    );
  }

  const pending = pricedCart?.lines !== lines;
  const quote = pending ? null : pricedCart?.quote;
  return (
    <>
      <ul className="cart-lines">
        {lines.map((line) => {
          const priced = quote?.lines?.find((item) => item.slotId === line.slotId);

          return (
            <li key={line.slotId}>
              <div className="cart-line-head">
                <h2>
                  <Link href={`/${locale}/experiences/${line.slug}/`}>{line.title}</Link>
                </h2>
                <p className="meta">{formatDeparture(line)}</p>
              </div>

              <div className="cart-line-party">
                <Party
                  label={copy.adults}
                  value={line.adults}
                  min={1}
                  onChange={(adults) => setLines(setParty(line.slotId, { ...party(line), adults }))}
                />
                <Party
                  label={copy.children}
                  value={line.children}
                  min={0}
                  onChange={(children) =>
                    setLines(setParty(line.slotId, { ...party(line), children }))
                  }
                />
                <Party
                  label={copy.infants}
                  value={line.infants}
                  min={0}
                  onChange={(infants) =>
                    setLines(setParty(line.slotId, { ...party(line), infants }))
                  }
                />
              </div>

              <div className="cart-line-foot">
                <p className="price">
                  {priced ? (
                    <strong>{formatMoney(priced.grossAmountCents - priced.discountCents)}</strong>
                  ) : (
                    <span className={pending ? 'muted' : 'seats-complet'}>
                      {pending ? copy.pricing : quote ? copy.unavailable : copy.priceFailed}
                    </span>
                  )}
                </p>

                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  aria-label={`${copy.remove} — ${line.title}`}
                  onClick={() => setLines(removeLine(line.slotId))}
                >
                  {copy.remove}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {/*
        No total here. The form below prints one, from the same quote, beside
        the promotional code that changes it and above the button that charges
        it — and two totals a centimetre apart read as a discrepancy the moment
        one of them lags, which is exactly what a second copy is for.
      */}
      <CheckoutForm
        lines={toQuoteLines(lines)}
        locale={locale}
        apiUrl={apiUrl}
        copy={checkoutCopy}
        initialTotalCents={0}
        onCartQuote={(value) => setPricedCart({ lines, quote: value })}
        clearsCart
      />
    </>
  );
}

/** Just the three counts, so changing one carries the other two unchanged. */
function party(line: CartLine): { adults: number; children: number; infants: number } {
  return { adults: line.adults, children: line.children, infants: line.infants };
}

/** A number input rather than the fiche's stepper: three of them per line is a lot of buttons. */
function Party({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={20}
        value={draft ?? String(value)}
        onBlur={() => setDraft(null)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setDraft(event.target.value);
          if (!event.target.value) return;
          const next = Number(event.target.value);
          // A party that is not a number, or is below the floor, is not applied
          // at all: writing it would put the basket into a state the checkout
          // refuses, and the traveller would have to work out which line.
          if (next !== value && Number.isInteger(next) && next >= min && next <= 20) onChange(next);
        }}
      />
    </label>
  );
}
