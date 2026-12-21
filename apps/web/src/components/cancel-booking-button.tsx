'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * Self-service cancellation (EF-166/EF-167).
 *
 * `POST orders/:orderId/bookings/:bookingId/cancel` has existed since the
 * checkout module was built; nothing on `/commande/[orderId]/` ever called
 * it, so a traveller who wanted to cancel one line had no way to besides
 * calling support. This is the missing button, not a new cancellation path —
 * it calls the same endpoint the policy (`evaluateCancellation`) and the
 * refund arithmetic already govern.
 */

interface Copy {
  cancel: string;
  confirm: string;
  keep: string;
  cancelling: string;
  done: string;
  doneFree: string;
  error: string;
}

const COPY: Record<TravellerLocale, Copy> = {
  fr: {
    cancel: 'Annuler cette réservation',
    confirm: 'Confirmer l’annulation',
    keep: 'Garder ma réservation',
    cancelling: 'Annulation…',
    done: 'Réservation annulée. Le remboursement est en cours.',
    doneFree: 'Réservation annulée, sans frais.',
    error: 'L’annulation n’a pas pu être effectuée.',
  },
  en: {
    cancel: 'Cancel this booking',
    confirm: 'Confirm cancellation',
    keep: 'Keep my booking',
    cancelling: 'Cancelling…',
    done: 'Booking cancelled. Your refund is on its way.',
    doneFree: 'Booking cancelled, at no cost.',
    error: 'The cancellation could not be completed.',
  },
  es: {
    cancel: 'Cancelar esta reserva',
    confirm: 'Confirmar la cancelación',
    keep: 'Mantener mi reserva',
    cancelling: 'Cancelando…',
    done: 'Reserva cancelada. Su reembolso está en camino.',
    doneFree: 'Reserva cancelada, sin coste.',
    error: 'No se ha podido completar la cancelación.',
  },
};

export function CancelBookingButton({
  apiUrl,
  orderId,
  bookingId,
  locale,
}: {
  apiUrl: string;
  orderId: string;
  bookingId: string;
  locale: TravellerLocale;
}) {
  const router = useRouter();
  const copy = COPY[locale];
  const [state, setState] = useState<'idle' | 'confirming' | 'done' | 'error'>('idle');
  const [busy, setBusy] = useState(false);
  const [refund, setRefund] = useState(0);

  if (state === 'done') {
    return (
      <p role="status" className="muted">
        {refund > 0
          ? copy.done
          : {
              fr: 'Réservation annulée, sans remboursement.',
              en: 'Booking cancelled without a refund.',
              es: 'Reserva cancelada sin reembolso.',
            }[locale]}
      </p>
    );
  }

  if (state === 'confirming') {
    return (
      <span className="actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);

            void (async () => {
              try {
                const response = await fetch(
                  `${apiUrl}/api/v1/checkout/orders/${orderId}/bookings/${bookingId}/cancel`,
                  { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
                );

                if (!response.ok) {
                  setBusy(false);
                  setState('error');
                  return;
                }

                const outcome = (await response.json()) as { refundCents: number };
                setRefund(outcome.refundCents);
                setState('done');
                router.refresh();
              } catch {
                setBusy(false);
                setState('error');
              }
            })();
          }}
        >
          {busy ? copy.cancelling : copy.confirm}
        </button>
        <button type="button" disabled={busy} onClick={() => setState('idle')}>
          {copy.keep}
        </button>
      </span>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setState('confirming')}>
        {copy.cancel}
      </button>
      {state === 'error' ? (
        <p role="alert" className="error">
          {copy.error}
        </p>
      ) : null}
    </>
  );
}
