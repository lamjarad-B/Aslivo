'use client';

import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * Asking for your own data, or its erasure (ENF-09).
 *
 * Loi 09-08, the CNDP and the GDPR all give the same two rights, and both are
 * answerable within a month by law. A form is not a legal nicety here: a right
 * that requires writing to an address and waiting is a right most people never
 * exercise, which is the practical difference between compliance and a policy
 * page.
 *
 * Authorised by the pair from the voucher — reference and six-digit code —
 * because there is no account. Keying it on an email address would make it a
 * form that hands somebody's travel history to whoever knows where they get
 * mail.
 *
 * The export downloads as a file rather than rendering on the page. It is the
 * whole file on one person and it should not sit in a scrolled-back browser
 * tab on a shared machine.
 */

interface Copy {
  heading: string;
  intro: string;
  reference: string;
  code: string;
  exportButton: string;
  eraseButton: string;
  working: string;
  exported: string;
  erased: string;
  eraseWarning: string;
  eraseConfirm: string;
  notFound: string;
  genericError: string;
  retained: string;
}

const COPY: Record<TravellerLocale, Copy> = {
  fr: {
    heading: 'Vos données',
    intro:
      'Vous pouvez obtenir une copie de tout ce que nous détenons sur vous, ou en demander l’effacement. Munissez-vous de la référence et du code figurant sur votre bon.',
    reference: 'Référence du bon',
    code: 'Code à six chiffres',
    exportButton: 'Télécharger mes données',
    eraseButton: 'Effacer mes données',
    working: 'Traitement…',
    exported: 'Votre fichier a été téléchargé.',
    erased: 'Vos données identifiantes ont été effacées.',
    eraseWarning:
      'L’effacement est définitif. Vos bons ne seront plus consultables et le service après-vente ne pourra plus retrouver votre réservation.',
    eraseConfirm: 'Effacer définitivement ? Cette action ne peut pas être annulée.',
    notFound: 'Référence ou code incorrect.',
    genericError: 'La demande n’a pas pu être traitée.',
    retained: 'Ce qui est conservé :',
  },
  en: {
    heading: 'Your data',
    intro:
      'You can obtain a copy of everything we hold about you, or ask for it to be erased. You will need the reference and code from your voucher.',
    reference: 'Voucher reference',
    code: 'Six-digit code',
    exportButton: 'Download my data',
    eraseButton: 'Erase my data',
    working: 'Working…',
    exported: 'Your file has been downloaded.',
    erased: 'Your identifying data has been erased.',
    eraseWarning:
      'Erasure is permanent. Your vouchers will no longer open, and support will no longer be able to find your booking.',
    eraseConfirm: 'Erase permanently? This cannot be undone.',
    notFound: 'Reference or code is incorrect.',
    genericError: 'The request could not be processed.',
    retained: 'What is kept:',
  },
  es: {
    heading: 'Sus datos',
    intro:
      'Puede obtener una copia de todo lo que conservamos sobre usted, o solicitar su supresión. Necesitará la referencia y el código de su bono.',
    reference: 'Referencia del bono',
    code: 'Código de seis cifras',
    exportButton: 'Descargar mis datos',
    eraseButton: 'Borrar mis datos',
    working: 'Procesando…',
    exported: 'Su archivo se ha descargado.',
    erased: 'Sus datos identificativos han sido borrados.',
    eraseWarning:
      'La supresión es definitiva. Sus bonos dejarán de abrirse y el servicio de atención no podrá localizar su reserva.',
    eraseConfirm: '¿Borrar definitivamente? Esta acción no se puede deshacer.',
    notFound: 'Referencia o código incorrectos.',
    genericError: 'No se ha podido procesar la solicitud.',
    retained: 'Lo que se conserva:',
  },
};

export function PrivacyRequest({ apiUrl, locale }: { apiUrl: string; locale: TravellerLocale }) {
  const copy = COPY[locale];
  const [challenge, setChallenge] = useState<'export' | 'erase' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ message: string; retained?: string } | null>(null);

  async function submit(action: 'export' | 'erase', form: FormData): Promise<void> {
    setBusy(true);
    setError(null);
    setDone(null);

    const requestCode = challenge !== action;
    const body = {
      ...(requestCode ? { action } : { emailCode: String(form.get('emailCode') ?? '') }),
      bookingReference: String(form.get('bookingReference') ?? '').trim(),
      shortCode: String(form.get('shortCode') ?? '').trim(),
      ...(action === 'erase' ? { confirm: 'EFFACER' } : {}),
    };

    try {
      const response = await fetch(
        `${apiUrl}/api/v1/privacy/${requestCode ? 'challenge' : action}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );

      if (response.status === 404) {
        setError(copy.notFound);
        return;
      }

      if (!response.ok) {
        setError(copy.genericError);
        return;
      }

      if (requestCode) {
        setChallenge(action);
        return;
      }
      setChallenge(null);
      if (action === 'erase') {
        const result = (await response.json()) as { retained?: string };
        setDone({
          message: copy.erased,
          ...(result.retained ? { retained: result.retained } : {}),
        });
        return;
      }

      // Straight to a file. It is the whole record on one person and should not
      // sit in a scrolled-back tab on whatever machine it was asked for from.
      const blob = new Blob([JSON.stringify(await response.json(), null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `aslivo-${body.bookingReference}.json`;
      link.click();
      URL.revokeObjectURL(url);

      setDone({ message: copy.exported });
    } catch {
      setError(copy.genericError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="privacy-request"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(challenge ?? 'export', new FormData(event.currentTarget));
      }}
    >
      <h2>{copy.heading}</h2>
      <p>{copy.intro}</p>
      {challenge && (
        <button type="button" onClick={() => setChallenge(null)}>
          {locale === 'fr' ? 'Recommencer' : locale === 'en' ? 'Start over' : 'Reiniciar'}
        </button>
      )}

      <label htmlFor="privacy-reference">{copy.reference}</label>
      <input id="privacy-reference" name="bookingReference" required autoComplete="off" />

      <label htmlFor="privacy-code">{copy.code}</label>
      <input
        id="privacy-code"
        name="shortCode"
        inputMode="numeric"
        pattern="\d{6}"
        maxLength={6}
        required
        autoComplete="off"
      />

      <p className="actions">
        {challenge && (
          <label>
            {locale === 'fr'
              ? 'Code reçu par courriel (5 minutes)'
              : locale === 'en'
                ? 'Code sent by email (5 minutes)'
                : 'Código enviado por correo (5 minutos)'}
            <input
              name="emailCode"
              inputMode="numeric"
              pattern="[0-9]{6}"
              autoComplete="one-time-code"
              required
            />
          </label>
        )}
        <button type="submit" className="btn" disabled={busy || challenge === 'erase'}>
          {busy ? copy.working : copy.exportButton}
        </button>

        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy || challenge === 'export'}
          onClick={(event) => {
            const form = event.currentTarget.form;
            // Confirmed here as well as by the literal the API demands. One
            // guards against a mistaken click, the other against a client
            // retrying a request; neither is redundant with the other.
            if (form && form.reportValidity() && window.confirm(copy.eraseConfirm)) {
              void submit('erase', new FormData(form));
            }
          }}
        >
          {copy.eraseButton}
        </button>
      </p>

      <p className="muted">{copy.eraseWarning}</p>

      {error ? (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      ) : null}

      {done ? (
        <div role="status" className="notice notice-ok">
          <p>{done.message}</p>
          {done.retained ? (
            <p>
              {copy.retained} {done.retained}
            </p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
