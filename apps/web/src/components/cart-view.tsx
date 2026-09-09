'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { readCart, removeLine, setParty, toQuoteLines, type CartLine } from '@/lib/cart';
import { CheckoutForm, type CheckoutCopy } from '@/components/checkout-form';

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

interface QuoteLine {
  ref: string;
  title: string;
  startsAt: string;
  totalCents: number;
}

interface Quote {
  totalCents: number;
  discountCents: number;
  lines: QuoteLine[];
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
    maximumFractionDigits: 0,
  });
  const departure = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  });
  const formatMoney = (cents: number): string => money.format(cents / 100);
  const formatDeparture = (iso: string): string => departure.format(new Date(iso));
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [failed, setFailed] = useState(false);

  // Read after mount, never during render. `localStorage` does not exist on the
  // server, and reading it during the first render would make the markup the
  // server sent and the markup React expects disagree.
  useEffect(() => setLines(readCart()), []);

  const price = useCallback(
    async (current: CartLine[]) => {
      if (current.length === 0) {
        setQuote(null);
        return;
      }

      setFailed(false);

      try {
        const response = await fetch(`${apiUrl}/api/v1/checkout/quote`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ lines: toQuoteLines(current), isResident: false }),
        });

        if (!response.ok) {
          setFailed(true);
          return;
        }

        setQuote((await response.json()) as Quote);
      } catch {
        setFailed(true);
      }
    },
    [apiUrl],
  );

  useEffect(() => {
    if (lines) void price(lines);
  }, [lines, price]);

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

  /**
   * The quote's own line for a basket line.
   *
   * Matched by position, which is what `ref` is: the checkout contract numbers
   * the lines it was sent and answers with those numbers. Matching on slot id
   * would be matching on a value the response does not carry.
   */
  const quoted = (index: number): QuoteLine | undefined => quote?.lines[index];

  return (
    <>
      <ul className="cart-lines">
        {lines.map((line, index) => {
          const priced = quoted(index);

          return (
            <li key={line.slotId}>
              <div className="cart-line-head">
                <h2>
                  <Link href={`/${locale}/experiences/${line.slug}/`}>{line.title}</Link>
                </h2>
                <p className="meta">{formatDeparture(line.startsAt)}</p>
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
                    <strong>{formatMoney(priced.totalCents)}</strong>
                  ) : (
                    // A line the quote did not answer for is a departure that
                    // is no longer sellable. Said plainly, next to the line it
                    // is about, rather than as a failure of the whole basket.
                    <span className="seats-complet">
                      {failed ? copy.priceFailed : copy.unavailable}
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
      {quote ? (
        <CheckoutForm
          lines={lines.map((line) => ({
            slotId: line.slotId,
            adults: line.adults,
            children: line.children,
            infants: line.infants,
          }))}
          locale={locale}
          apiUrl={apiUrl}
          copy={checkoutCopy}
          initialTotalCents={quote.totalCents}
          clearsCart
        />
      ) : null}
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
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={20}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          // A party that is not a number, or is below the floor, is not applied
          // at all: writing it would put the basket into a state the checkout
          // refuses, and the traveller would have to work out which line.
          if (Number.isInteger(next) && next >= min && next <= 20) onChange(next);
        }}
      />
    </label>
  );
}
