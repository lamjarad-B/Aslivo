'use client';

import { useEffect, useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * Prices in the reader's own currency (EF-165, RG-164).
 *
 * Dirhams stay in the HTML. Every price on every page is server-rendered in
 * MAD, which is what is charged, what is settled and what a crawler indexes;
 * this annotates them client-side with a converted figure. The alternative —
 * rendering the chosen currency on the server — would make every catalogue page
 * vary by a cookie, which costs the static rendering the SEO plan is built on
 * and gives one page several versions for a crawler to disagree about.
 *
 * So the conversion is visibly secondary, which is also what it is: an aid to
 * a reader deciding, not a price they can pay. RG-164 requires the rate *and*
 * its margin to be shown, and both are, in words, beside the choice — a hidden
 * exchange margin is a fee by another name.
 *
 * Marked-up prices are found by their `data-mad` attribute, which the server
 * puts on the elements it rendered a dirham figure into. Reading the text back
 * and parsing it would mean parsing three locales' number formatting, and
 * getting it wrong quietly.
 */

const KEY = 'aslivo.currency.v1';

export interface DisplayCurrency {
  currency: string;
  referenceRate: number;
  marginBps: number;
  updatedAt: string;
}

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    label: 'Afficher les prix en',
    mad: 'Dirham marocain (MAD)',
    rate: 'Taux appliqué',
    margin: 'dont marge de change de',
    settled: 'Vous serez débité en dirhams. Les montants convertis sont indicatifs.',
    updated: 'Taux du',
  },
  en: {
    label: 'Show prices in',
    mad: 'Moroccan dirham (MAD)',
    rate: 'Rate applied',
    margin: 'including an exchange margin of',
    settled: 'You are charged in dirhams. Converted amounts are indicative.',
    updated: 'Rate of',
  },
  es: {
    label: 'Mostrar los precios en',
    mad: 'Dírham marroquí (MAD)',
    rate: 'Tipo aplicado',
    margin: 'incluido un margen de cambio del',
    settled: 'Se le cobrará en dírhams. Los importes convertidos son indicativos.',
    updated: 'Tipo del',
  },
};

export function CurrencySwitch({
  locale,
  currencies,
}: {
  locale: TravellerLocale;
  currencies: DisplayCurrency[];
}) {
  const copy = COPY[locale];
  const [chosen, setChosen] = useState<string>('MAD');

  // Read after mount. `localStorage` does not exist while the page is being
  // rendered on the server, and reading it during the first render would make
  // the markup the server sent and the markup React expects disagree.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(KEY);
      if (stored && currencies.some((entry) => entry.currency === stored)) setChosen(stored);
    } catch {
      /* A blocked store just means dirhams, which is the correct default. */
    }
  }, [currencies]);

  const active = currencies.find((entry) => entry.currency === chosen) ?? null;

  useEffect(() => {
    const formatter = active
      ? new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: active.currency,
          maximumFractionDigits: 0,
        })
      : null;

    const rate = active ? active.referenceRate * (1 + active.marginBps / 10_000) : 0;

    for (const element of document.querySelectorAll<HTMLElement>('[data-mad]')) {
      const existing = element.querySelector('.converted');
      existing?.remove();

      const cents = Number(element.dataset['mad']);
      if (!formatter || !Number.isFinite(cents)) continue;

      const converted = document.createElement('span');
      converted.className = 'converted';
      // Approximately, and said so. The figure is a conversion of a price, not
      // a second price, and the tilde is the shortest honest way to say it.
      converted.textContent = ` ≈ ${formatter.format((cents / 100) * rate)}`;
      element.append(converted);
    }
  }, [active, locale]);

  if (currencies.length === 0) return null;

  return (
    <div className="currency-switch">
      <label htmlFor="currency-switch">{copy['label']}</label>
      <select
        id="currency-switch"
        value={chosen}
        onChange={(event) => {
          setChosen(event.target.value);
          try {
            window.localStorage.setItem(KEY, event.target.value);
          } catch {
            /* The choice applies to this page either way. */
          }
        }}
      >
        <option value="MAD">{copy['mad']}</option>
        {currencies.map((entry) => (
          <option key={entry.currency} value={entry.currency}>
            {entry.currency}
          </option>
        ))}
      </select>

      {/*
        RG-164: the rate and its margin, never hidden. Stated in full — the
        effective rate the figures above were computed with, the margin inside
        it, and the date a person last set it.
      */}
      {active ? (
        <p className="currency-terms">
          {copy['rate']} : 1 MAD ={' '}
          {(active.referenceRate * (1 + active.marginBps / 10_000)).toFixed(4)} {active.currency}{' '}
          {active.marginBps > 0
            ? `(${copy['margin']} ${(active.marginBps / 100).toFixed(2)} %)`
            : null}{' '}
          · {copy['updated']} {new Date(active.updatedAt).toLocaleDateString(locale)} ·{' '}
          {copy['settled']}
        </p>
      ) : null}
    </div>
  );
}
