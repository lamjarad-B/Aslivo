'use client';

import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';
import { addLine, type CartRejection } from '@/lib/cart';

/**
 * "Add to my trip", beside a departure on the fiche (EF-169).
 *
 * Deliberately *beside* the book button, never instead of it. Acceptance
 * criterion 2 allows ninety seconds from an experience page to a paid booking,
 * and the single fastest path — one departure, straight to checkout — has to
 * stay the prominent one. Somebody planning four days in Marrakech is a
 * different visit, and this is the control for it.
 *
 * The book button is a link and works without JavaScript; this one cannot, so
 * it only appears once there is JavaScript to run it. A basket is an
 * enhancement, and the page underneath it still sells.
 */

const COPY: Record<TravellerLocale, Record<'add' | 'added' | 'full' | 'duplicate', string>> = {
  fr: {
    add: 'Ajouter au voyage',
    added: 'Ajouté',
    full: 'Votre voyage est complet (10 maximum).',
    duplicate: 'Ce départ est déjà dans votre voyage.',
  },
  en: {
    add: 'Add to my trip',
    added: 'Added',
    full: 'Your trip is full (10 at most).',
    duplicate: 'That departure is already in your trip.',
  },
  es: {
    add: 'Añadir al viaje',
    added: 'Añadido',
    full: 'Su viaje está completo (10 como máximo).',
    duplicate: 'Esa salida ya está en su viaje.',
  },
};

export function AddToCart({
  slotId,
  slug,
  title,
  startsAt,
  departureLabel,
  locale,
}: {
  slotId: string;
  slug: string;
  title: string;
  startsAt: string;
  /** The date in words, so eight identical buttons are distinguishable aloud. */
  departureLabel: string;
  locale: TravellerLocale;
}) {
  const copy = COPY[locale];
  const [result, setResult] = useState<'idle' | 'added' | CartRejection>('idle');

  if (result === 'added') {
    return (
      <span className="cart-added" role="status">
        ✓ {copy.added}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-small"
        aria-label={`${copy.add} — ${departureLabel}`}
        onClick={() => {
          // A default party of two, matching the price the panel is showing.
          // It is changed on the basket page, where the traveller can see the
          // whole trip and what each change costs.
          const outcome = addLine({
            slotId,
            slug,
            title,
            startsAt,
            adults: 2,
            children: 0,
            infants: 0,
          });

          setResult(outcome.ok ? 'added' : outcome.reason);
        }}
      >
        {copy.add}
      </button>

      {result === 'idle' ? null : (
        <small className="cart-refusal" role="alert">
          {result === 'FULL' ? copy.full : copy.duplicate}
        </small>
      )}
    </>
  );
}
