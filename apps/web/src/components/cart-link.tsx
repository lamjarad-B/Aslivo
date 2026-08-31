'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { CART_CHANGED, readCart } from '@/lib/cart';

/**
 * The basket, in the header (EF-169).
 *
 * The only client component in the header, and it renders nothing until it has
 * something to show — the basket lives in this browser's storage, so on the
 * server there is nothing to count, and an empty basket has no link worth
 * offering. A header that hydrates into an extra item is a small layout shift;
 * one that always shows "0" is a permanent reminder of nothing.
 *
 * Listens for both events, and they are different events: `storage` fires in
 * the *other* tabs when a basket changes, never in the one that changed it, so
 * a page that only listened for it would sit stale exactly where somebody had
 * just pressed the button.
 */

const LABEL: Record<TravellerLocale, string> = {
  fr: 'Votre voyage',
  en: 'Your trip',
  es: 'Su viaje',
};

export function CartLink({ locale }: { locale: TravellerLocale }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = (): void => setCount(readCart().length);

    sync();
    window.addEventListener(CART_CHANGED, sync);
    window.addEventListener('storage', sync);

    return () => {
      window.removeEventListener(CART_CHANGED, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  if (count === 0) return null;

  return (
    <li>
      <Link href={`/${locale}/panier/`} className="cart-link">
        {LABEL[locale]} <span className="cart-count">{count}</span>
      </Link>
    </li>
  );
}
