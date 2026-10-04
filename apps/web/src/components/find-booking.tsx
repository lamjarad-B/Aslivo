'use client';

import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * "Send me my bookings again."
 *
 * The links go to the inbox, never onto this page: whoever types an address
 * here learns nothing about it, and the voucher and order links reach only the
 * person who already received them once. The confirmation reads the same
 * whether the address has bookings or not, for the same reason.
 */

const COPY: Record<
  TravellerLocale,
  { email: string; submit: string; working: string; sent: string; error: string }
> = {
  fr: {
    email: 'Adresse e-mail utilisée pour réserver',
    submit: 'Recevoir mes réservations',
    working: 'Envoi…',
    sent: 'Si des réservations à venir sont liées à cette adresse, vous allez recevoir un e-mail avec leurs liens dans quelques minutes.',
    error: 'La demande n’a pas pu être envoyée. Réessayez dans un moment.',
  },
  en: {
    email: 'Email address used to book',
    submit: 'Send me my bookings',
    working: 'Sending…',
    sent: 'If upcoming bookings are linked to this address, you will receive an email with their links within a few minutes.',
    error: 'The request could not be sent. Please try again shortly.',
  },
  es: {
    email: 'Correo electrónico usado para reservar',
    submit: 'Recibir mis reservas',
    working: 'Enviando…',
    sent: 'Si hay reservas próximas vinculadas a esta dirección, recibirá un correo con sus enlaces en unos minutos.',
    error: 'No se pudo enviar la solicitud. Inténtelo de nuevo en un momento.',
  },
};

export function FindBooking({ apiUrl, locale }: { apiUrl: string; locale: TravellerLocale }) {
  const copy = COPY[locale];
  const [state, setState] = useState<'idle' | 'working' | 'sent' | 'error'>('idle');

  if (state === 'sent') {
    return <p role="status">{copy.sent}</p>;
  }

  return (
    <form
      className="find-booking"
      onSubmit={(event) => {
        event.preventDefault();
        const email = String(new FormData(event.currentTarget).get('email') ?? '');
        setState('working');

        void (async () => {
          try {
            const response = await fetch(`${apiUrl}/api/v1/bookings/resend`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ email, language: locale }),
            });
            setState(response.ok ? 'sent' : 'error');
          } catch {
            setState('error');
          }
        })();
      }}
    >
      <label htmlFor="find-booking-email">{copy.email}</label>
      <input
        id="find-booking-email"
        name="email"
        type="email"
        autoComplete="email"
        required
        maxLength={320}
      />

      {state === 'error' ? (
        <p role="alert" className="notice notice-error">
          {copy.error}
        </p>
      ) : null}

      <button type="submit" className="btn" disabled={state === 'working'}>
        {state === 'working' ? copy.working : copy.submit}
      </button>
    </form>
  );
}
