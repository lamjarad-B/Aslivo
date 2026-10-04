'use client';

import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * Review submission (EF-250/EF-251), from the voucher page.
 *
 * The voucher already knows whether this booking was scanned — `scannedAt` on
 * `VoucherPage` — and scanning is exactly the eligibility rule `canReview`
 * enforces server-side (never the booking status alone). So this form only
 * ever renders once the page itself has already established the traveller
 * was there, and the booking reference on that same page is the capability
 * the API asks for: no account, nothing to remember beyond the link already
 * opened.
 */

interface Copy {
  heading: string;
  ratingLabel: string;
  titleLabel: string;
  bodyLabel: string;
  submit: string;
  thanks: string;
  genericError: string;
}

const COPY: Record<TravellerLocale, Copy> = {
  fr: {
    heading: 'Votre avis',
    ratingLabel: 'Note globale',
    titleLabel: 'Titre (facultatif)',
    bodyLabel: 'Votre expérience (facultatif)',
    submit: 'Publier mon avis',
    thanks: 'Merci, votre avis a été enregistré.',
    genericError: 'Votre avis n’a pas pu être enregistré.',
  },
  en: {
    heading: 'Your review',
    ratingLabel: 'Overall rating',
    titleLabel: 'Title (optional)',
    bodyLabel: 'Your experience (optional)',
    submit: 'Post my review',
    thanks: 'Thank you, your review has been recorded.',
    genericError: 'Your review could not be saved.',
  },
  es: {
    heading: 'Su opinión',
    ratingLabel: 'Puntuación general',
    titleLabel: 'Título (opcional)',
    bodyLabel: 'Su experiencia (opcional)',
    submit: 'Publicar mi opinión',
    thanks: 'Gracias, su opinión ha sido registrada.',
    genericError: 'Su opinión no se ha podido guardar.',
  },
};

export function ReviewForm({
  apiUrl,
  bookingReference,
  shortCode,
  locale,
}: {
  apiUrl: string;
  bookingReference: string;
  /** The voucher's six-digit code: the reference alone authorises nothing. */
  shortCode: string;
  locale: TravellerLocale;
}) {
  const copy = COPY[locale];
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [state, setState] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  if (state === 'done') {
    return (
      <section className="review-form">
        <p role="status">{copy.thanks}</p>
      </section>
    );
  }

  return (
    <section className="review-form">
      <h2>{copy.heading}</h2>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setState('submitting');
          setError(null);

          void (async () => {
            try {
              const response = await fetch(`${apiUrl}/api/v1/reviews`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  bookingReference,
                  shortCode,
                  rating,
                  ...(title.trim() ? { title: title.trim() } : {}),
                  ...(body.trim() ? { body: body.trim() } : {}),
                }),
              });

              if (!response.ok) {
                const payload = (await response.json().catch(() => null)) as {
                  error?: { message?: string };
                } | null;
                setError(payload?.error?.message ?? copy.genericError);
                setState('error');
                return;
              }

              setState('done');
            } catch {
              setError(copy.genericError);
              setState('error');
            }
          })();
        }}
      >
        <fieldset>
          <legend>{copy.ratingLabel}</legend>
          {[1, 2, 3, 4, 5].map((value) => (
            <label key={value} className="rating-choice">
              <input
                type="radio"
                name="rating"
                value={value}
                checked={rating === value}
                onChange={() => setRating(value)}
              />
              {value}
            </label>
          ))}
        </fieldset>

        <label htmlFor="review-title">{copy.titleLabel}</label>
        <input
          id="review-title"
          value={title}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
        />

        <label htmlFor="review-body">{copy.bodyLabel}</label>
        <textarea
          id="review-body"
          value={body}
          maxLength={4000}
          rows={4}
          onChange={(event) => setBody(event.target.value)}
        />

        <button type="submit" disabled={state === 'submitting'}>
          {copy.submit}
        </button>

        {state === 'error' && error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  );
}
