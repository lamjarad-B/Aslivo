'use client';

import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';

/**
 * Something went wrong (EF-187, EF-272).
 *
 * Two different things, kept apart because they go to different people at a
 * different speed. An **incident** is happening now — the vehicle has not come,
 * someone is hurt — and a serious one wakes somebody up. A **complaint** is
 * about what happened, is decided within five days, and freezes the operator's
 * payout for this booking until it is.
 *
 * Both were open on the API with no way for a traveller to reach them. Both
 * are authorised by the pair on the voucher, which this page already holds.
 */

type Kind = 'INCIDENT' | 'DISPUTE';

const REASONS = [
  'SERVICE_NOT_DELIVERED',
  'NOT_AS_DESCRIBED',
  'OPERATOR_NO_SHOW',
  'SAFETY',
  'BILLING',
  'OTHER',
] as const;

interface Copy {
  heading: string;
  open: string;
  kindLegend: string;
  incident: string;
  incidentHint: string;
  dispute: string;
  disputeHint: string;
  severity: string;
  severities: Record<'MINOR' | 'MAJOR' | 'CRITICAL', string>;
  reason: string;
  reasons: Record<(typeof REASONS)[number], string>;
  description: string;
  submit: string;
  sentIncident: string;
  sentDispute: string;
  error: string;
}

const COPY: Record<TravellerLocale, Copy> = {
  fr: {
    heading: 'Un problème ?',
    open: 'Signaler un problème',
    kindLegend: 'De quoi s’agit-il ?',
    incident: 'Un incident en ce moment',
    incidentHint: 'Le guide n’est pas là, un véhicule en panne, un blessé.',
    dispute: 'Une réclamation sur la prestation',
    disputeHint: 'Ce qui a eu lieu ne correspond pas à ce qui était vendu.',
    severity: 'Gravité',
    severities: { MINOR: 'Gênant', MAJOR: 'Sérieux', CRITICAL: 'Urgent — sécurité' },
    reason: 'Motif',
    reasons: {
      SERVICE_NOT_DELIVERED: 'La prestation n’a pas eu lieu',
      NOT_AS_DESCRIBED: 'Différente de la description',
      OPERATOR_NO_SHOW: 'L’opérateur ne s’est pas présenté',
      SAFETY: 'Problème de sécurité',
      BILLING: 'Problème de paiement',
      OTHER: 'Autre',
    },
    description: 'Que s’est-il passé ?',
    submit: 'Envoyer',
    sentIncident: 'Votre signalement est transmis à notre équipe.',
    sentDispute: 'Votre réclamation est enregistrée. Vous recevrez une décision sous cinq jours.',
    error: 'L’envoi a échoué. Réessayez, ou contactez-nous.',
  },
  en: {
    heading: 'A problem?',
    open: 'Report a problem',
    kindLegend: 'What is it about?',
    incident: 'Something happening right now',
    incidentHint: 'The guide is not here, a vehicle has broken down, someone is hurt.',
    dispute: 'A complaint about the experience',
    disputeHint: 'What happened did not match what was sold.',
    severity: 'Severity',
    severities: { MINOR: 'Inconvenient', MAJOR: 'Serious', CRITICAL: 'Urgent — safety' },
    reason: 'Reason',
    reasons: {
      SERVICE_NOT_DELIVERED: 'The experience did not take place',
      NOT_AS_DESCRIBED: 'Not as described',
      OPERATOR_NO_SHOW: 'The operator did not turn up',
      SAFETY: 'Safety issue',
      BILLING: 'Payment issue',
      OTHER: 'Other',
    },
    description: 'What happened?',
    submit: 'Send',
    sentIncident: 'Your report has been passed to our team.',
    sentDispute: 'Your complaint is recorded. You will receive a decision within five days.',
    error: 'Sending failed. Please try again, or contact us.',
  },
  es: {
    heading: '¿Un problema?',
    open: 'Comunicar un problema',
    kindLegend: '¿De qué se trata?',
    incident: 'Un incidente ahora mismo',
    incidentHint: 'El guía no está, un vehículo averiado, alguien herido.',
    dispute: 'Una reclamación sobre la experiencia',
    disputeHint: 'Lo que ocurrió no corresponde a lo vendido.',
    severity: 'Gravedad',
    severities: { MINOR: 'Molesto', MAJOR: 'Serio', CRITICAL: 'Urgente — seguridad' },
    reason: 'Motivo',
    reasons: {
      SERVICE_NOT_DELIVERED: 'La experiencia no tuvo lugar',
      NOT_AS_DESCRIBED: 'Distinta de la descripción',
      OPERATOR_NO_SHOW: 'El operador no se presentó',
      SAFETY: 'Problema de seguridad',
      BILLING: 'Problema de pago',
      OTHER: 'Otro',
    },
    description: '¿Qué ocurrió?',
    submit: 'Enviar',
    sentIncident: 'Su aviso se ha transmitido a nuestro equipo.',
    sentDispute: 'Su reclamación está registrada. Recibirá una decisión en cinco días.',
    error: 'El envío ha fallado. Inténtelo de nuevo o contáctenos.',
  },
};

export function ReportProblem({
  apiUrl,
  bookingReference,
  shortCode,
  locale,
}: {
  apiUrl: string;
  bookingReference: string;
  shortCode: string;
  locale: TravellerLocale;
}) {
  const copy = COPY[locale];
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('INCIDENT');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  if (state === 'sent') {
    return (
      <section className="report-problem print-hide">
        <p role="status">{kind === 'INCIDENT' ? copy.sentIncident : copy.sentDispute}</p>
      </section>
    );
  }

  if (!open) {
    return (
      <section className="report-problem print-hide">
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
          {copy.open}
        </button>
      </section>
    );
  }

  return (
    <section className="report-problem print-hide">
      <h2>{copy.heading}</h2>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const description = String(form.get('description') ?? '').trim();
          setState('sending');

          const request =
            kind === 'INCIDENT'
              ? {
                  path: '/api/v1/incidents/traveller',
                  body: {
                    bookingReference,
                    shortCode,
                    severity: String(form.get('severity') ?? 'MINOR'),
                    description,
                  },
                }
              : {
                  path: '/api/v1/disputes',
                  body: {
                    bookingReference,
                    shortCode,
                    reason: String(form.get('reason') ?? 'OTHER'),
                    description,
                  },
                };

          void (async () => {
            try {
              const response = await fetch(`${apiUrl}${request.path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(request.body),
              });
              setState(response.ok ? 'sent' : 'error');
            } catch {
              setState('error');
            }
          })();
        }}
      >
        <fieldset>
          <legend>{copy.kindLegend}</legend>
          {(['INCIDENT', 'DISPUTE'] as const).map((value) => (
            <p key={value} className="checkout-check">
              <input
                id={`problem-${value}`}
                type="radio"
                name="kind"
                checked={kind === value}
                onChange={() => setKind(value)}
              />
              <label htmlFor={`problem-${value}`}>
                {value === 'INCIDENT' ? copy.incident : copy.dispute}
                <span className="muted">
                  {' '}
                  {value === 'INCIDENT' ? copy.incidentHint : copy.disputeHint}
                </span>
              </label>
            </p>
          ))}
        </fieldset>

        {kind === 'INCIDENT' ? (
          <>
            <label htmlFor="problem-severity">{copy.severity}</label>
            <select id="problem-severity" name="severity" defaultValue="MINOR">
              {(['MINOR', 'MAJOR', 'CRITICAL'] as const).map((value) => (
                <option key={value} value={value}>
                  {copy.severities[value]}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <label htmlFor="problem-reason">{copy.reason}</label>
            <select id="problem-reason" name="reason" defaultValue="NOT_AS_DESCRIBED">
              {REASONS.map((value) => (
                <option key={value} value={value}>
                  {copy.reasons[value]}
                </option>
              ))}
            </select>
          </>
        )}

        <label htmlFor="problem-description">{copy.description}</label>
        {/* Twenty characters for a complaint, ten for an incident: the API's
            own floors, so the browser says so before a refused round trip. */}
        <textarea
          id="problem-description"
          name="description"
          required
          minLength={kind === 'DISPUTE' ? 20 : 10}
          maxLength={4000}
          rows={4}
        />

        {state === 'error' ? (
          <p role="alert" className="notice notice-error">
            {copy.error}
          </p>
        ) : null}

        <button type="submit" className="btn" disabled={state === 'sending'}>
          {copy.submit}
        </button>
      </form>
    </section>
  );
}
