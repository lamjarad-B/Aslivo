'use client';

import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';
import type { Departure } from '@/lib/api';

/**
 * Moving a booking to another departure, without calling anyone (EF-167).
 *
 * Rendered on the voucher, because the voucher is where a traveller already is
 * when their plans change, and because reaching that page has already proved
 * they hold the pair — reference and six-digit code — that the endpoint asks
 * for. No account, nothing to remember beyond the link in their email.
 *
 * The alternatives are loaded on demand rather than with the page. Seat counts
 * move under concurrency, and most people opening a voucher are opening it at a
 * meeting point rather than changing their plans; fetching a departure list for
 * all of them would be paid for on the one page that has to work on no signal.
 *
 * The API decides. This shows the refusal it returns rather than second-
 * guessing it: a seat can go between the list being drawn and the button being
 * pressed, and the honest answer then is the server's.
 */

interface Copy {
  heading: string;
  intro: string;
  load: string;
  loading: string;
  none: string;
  seats: string;
  pick: string;
  submitting: string;
  done: string;
  refund: string;
  genericError: string;
}

const COPY: Record<TravellerLocale, Copy> = {
  fr: {
    heading: 'Changer de date',
    intro: 'Un changement est possible une fois, jusqu’à 2 heures avant le départ.',
    load: 'Voir les autres départs',
    loading: 'Chargement des départs…',
    none: 'Aucun autre départ n’est ouvert pour le moment.',
    seats: 'places restantes',
    pick: 'Choisissez un départ pour y déplacer votre réservation.',
    submitting: 'Déplacement en cours…',
    done: 'Votre réservation a été déplacée. Ce bon reste valable.',
    refund: 'Différence remboursée :',
    genericError: 'Le changement n’a pas pu être effectué.',
  },
  en: {
    heading: 'Change the date',
    intro: 'One change is allowed, up to 2 hours before departure.',
    load: 'See other departures',
    loading: 'Loading departures…',
    none: 'No other departure is open at the moment.',
    seats: 'seats left',
    pick: 'Choose a departure to move your booking to.',
    submitting: 'Moving your booking…',
    done: 'Your booking has been moved. This voucher stays valid.',
    refund: 'Difference refunded:',
    genericError: 'The change could not be made.',
  },
  es: {
    heading: 'Cambiar la fecha',
    intro: 'Se permite un cambio, hasta 2 horas antes de la salida.',
    load: 'Ver otras salidas',
    loading: 'Cargando salidas…',
    none: 'No hay ninguna otra salida abierta en este momento.',
    seats: 'plazas libres',
    pick: 'Elija una salida a la que mover su reserva.',
    submitting: 'Moviendo su reserva…',
    done: 'Su reserva se ha movido. Este bono sigue siendo válido.',
    refund: 'Diferencia reembolsada:',
    genericError: 'No se ha podido realizar el cambio.',
  },
};

type State =
  | { step: 'idle' }
  | { step: 'loading' }
  | { step: 'choosing'; departures: Departure[] }
  | { step: 'submitting'; departures: Departure[]; slotId: string }
  | { step: 'done'; refundCents: number }
  | { step: 'error'; message: string; departures: Departure[] };

export function ChangeDate({
  apiUrl,
  bookingReference,
  shortCode,
  experienceSlug,
  currentStartsAt,
  pax,
  locale,
}: {
  apiUrl: string;
  bookingReference: string;
  shortCode: string;
  experienceSlug: string;
  currentStartsAt: string;
  pax: number;
  locale: TravellerLocale;
}) {
  const copy = COPY[locale];
  const [state, setState] = useState<State>({ step: 'idle' });

  const formatter = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  });

  async function load(): Promise<void> {
    setState({ step: 'loading' });

    try {
      const response = await fetch(
        `${apiUrl}/api/v1/catalog/experiences/${encodeURIComponent(experienceSlug)}/departures?pax=${pax}`,
        { headers: { accept: 'application/json' } },
      );

      if (!response.ok) throw new Error('unavailable');

      const departures = (await response.json()) as Departure[];
      const current = new Date(currentStartsAt).getTime();

      // The departure they already hold is not an alternative to it. Compared
      // as instants rather than as strings: the same moment can be spelled more
      // than one way, and the API refuses the move as SAME_SLOT anyway — after
      // the traveller has chosen it.
      setState({
        step: 'choosing',
        departures: departures.filter(
          (departure) => new Date(departure.startsAt).getTime() !== current,
        ),
      });
    } catch {
      setState({ step: 'error', message: copy.genericError, departures: [] });
    }
  }

  async function move(slotId: string, departures: Departure[]): Promise<void> {
    setState({ step: 'submitting', departures, slotId });

    try {
      const response = await fetch(`${apiUrl}/api/v1/bookings/reschedule`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ bookingReference, shortCode, targetSlotId: slotId }),
      });

      const payload = (await response.json()) as { message?: string; refundCents?: number };

      if (!response.ok) {
        // The API's own message, written for the traveller: it says which rule
        // refused — this departure is full, the free move is spent — and a
        // generic one invented here would lose that.
        setState({ step: 'error', message: payload.message ?? copy.genericError, departures });
        return;
      }

      setState({ step: 'done', refundCents: payload.refundCents ?? 0 });
    } catch {
      setState({ step: 'error', message: copy.genericError, departures });
    }
  }

  if (state.step === 'done') {
    return (
      <section className="change-date notice notice-ok" aria-live="polite">
        <h2>{copy.heading}</h2>
        <p>{copy.done}</p>
        {state.refundCents > 0 ? (
          <p>
            {copy.refund} {(state.refundCents / 100).toFixed(2)} MAD
          </p>
        ) : null}
      </section>
    );
  }

  const departures = 'departures' in state ? state.departures : [];
  const listed = state.step === 'choosing' || state.step === 'submitting' || state.step === 'error';

  return (
    <section className="change-date">
      <h2>{copy.heading}</h2>
      <p className="muted">{copy.intro}</p>

      {state.step === 'error' ? (
        <p className="notice notice-error" role="alert">
          {state.message}
        </p>
      ) : null}

      {state.step === 'idle' || (state.step === 'error' && departures.length === 0) ? (
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          {copy.load}
        </button>
      ) : null}

      {state.step === 'loading' ? <p aria-live="polite">{copy.loading}</p> : null}

      {listed && departures.length === 0 && state.step !== 'error' ? <p>{copy.none}</p> : null}

      {departures.length > 0 ? (
        <>
          <p className="muted">{copy.pick}</p>
          <ul className="departure-choices">
            {departures.map((departure) => (
              <li key={departure.slotId}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={state.step === 'submitting'}
                  onClick={() => void move(departure.slotId, departures)}
                >
                  <span>{formatter.format(new Date(departure.startsAt))}</span>
                  <small>
                    {state.step === 'submitting' && state.slotId === departure.slotId
                      ? copy.submitting
                      : `${departure.seatsRemaining} ${copy.seats}`}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
