'use client';

import { useEffect, useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * A printable voucher (EF-189).
 *
 * The page itself is what prints — a stylesheet strips the site around it and
 * lays the voucher out for A4 — so this is only the affordance. It exists
 * because a traveller who wants paper does not think of Ctrl+P; a guide asking
 * for a printed voucher at a riad reception does not either.
 *
 * Mounted after hydration, and only then. A button whose whole behaviour is a
 * JavaScript call is a dead control without JavaScript, and rendering one that
 * silently does nothing is worse than not offering it: the browser's own print
 * command still works, and the voucher is still on paper by email as a PDF.
 */

const LABEL: Record<TravellerLocale, string> = {
  fr: 'Imprimer ce bon',
  en: 'Print this voucher',
  es: 'Imprimir este bono',
};

export function PrintButton({ locale }: { locale: TravellerLocale }) {
  const [ready, setReady] = useState(false);

  useEffect(() => setReady(true), []);

  if (!ready) return null;

  return (
    <button type="button" className="btn btn-secondary print-hide" onClick={() => window.print()}>
      {LABEL[locale]}
    </button>
  );
}
