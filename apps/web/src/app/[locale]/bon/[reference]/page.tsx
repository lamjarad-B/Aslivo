import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { isTravellerLocale } from '@aslivo/seo';
import { fetchVoucher, formatDeparture, formatDuration } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { messages } from '@/lib/site';
import { ReviewForm } from '@/components/review-form';
import { ReportProblem } from '@/components/report-problem';
import { ChangeDate } from '@/components/change-date';
import { PrintButton } from '@/components/print-button';

/**
 * The voucher.
 *
 * Rendered on the server and cached by the service worker, so it opens at a
 * meeting point with no signal — acceptance criterion 6. Three mechanisms
 * overlap deliberately: this page, a PDF sent by email and WhatsApp, and a
 * six-digit code that can be read out loud. No single failure should leave
 * someone stranded.
 *
 * Never indexed. It is a personal document, and a search engine listing one
 * would expose a customer's booking.
 *
 * The **code is required**, and carried in the link. The reference alone comes
 * from a sequence — a support agent has to be able to take it over the phone —
 * so anyone holding one could count to the next. The pair is what the traveller
 * actually has: both are in their email and on their PDF.
 */

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    title: 'Bon d’échange',
    reference: 'Référence',
    code: 'Code à présenter',
    departure: 'Départ',
    travellers: 'Participants',
    meeting: 'Point de rendez-vous',
    operator: 'Opérateur',
    call: 'En cas de problème, appelez',
    offline: 'Ce bon reste consultable sans connexion une fois ouvert.',
    scanned: 'Bon déjà utilisé',
    missing: 'Ce lien est incomplet.',
    missingHint:
      'Ouvrez le lien reçu par courriel : il contient le code qui accompagne la référence.',
    notFound: 'Bon introuvable.',
    notFoundHint: 'Vérifiez la référence et le code, tels qu’ils figurent sur votre courriel.',
    changeClosed:
      'Le changement de date en ligne n’est plus possible pour cette réservation. Appelez l’opérateur.',
  },
  en: {
    title: 'Voucher',
    reference: 'Reference',
    code: 'Code to present',
    departure: 'Departure',
    travellers: 'Travellers',
    meeting: 'Meeting point',
    operator: 'Operator',
    call: 'If anything goes wrong, call',
    offline: 'This voucher stays readable without a connection once opened.',
    scanned: 'Already checked in',
    missing: 'This link is incomplete.',
    missingHint: 'Open the link from your email: it carries the code that goes with the reference.',
    notFound: 'Voucher not found.',
    notFoundHint: 'Check the reference and the code exactly as they appear in your email.',
    changeClosed:
      'Changing the date online is no longer possible for this booking. Call the operator.',
  },
  es: {
    title: 'Bono de canje',
    reference: 'Referencia',
    code: 'Código a presentar',
    departure: 'Salida',
    travellers: 'Participantes',
    meeting: 'Punto de encuentro',
    operator: 'Operador',
    call: 'Si algo va mal, llame al',
    offline: 'Este bono se puede consultar sin conexión una vez abierto.',
    scanned: 'Ya validado',
    missing: 'Este enlace está incompleto.',
    missingHint: 'Abra el enlace de su correo: contiene el código que acompaña a la referencia.',
    notFound: 'Bono no encontrado.',
    notFoundHint: 'Compruebe la referencia y el código tal como aparecen en su correo.',
    changeClosed:
      'Ya no es posible cambiar la fecha en línea para esta reserva. Llame al operador.',
  },
};

export function generateMetadata(): Metadata {
  return {
    robots: { index: false, follow: false },
    // No open graph either: a voucher shared into a group chat should not
    // unfurl someone's name, meeting point and headcount as a preview card.
    other: { referrer: 'no-referrer' },
  };
}

export default async function VoucherPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; reference: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, reference } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const query = await searchParams;
  const copy = COPY[locale];
  const code = typeof query['c'] === 'string' ? query['c'] : undefined;

  // A missing code is told apart from a wrong one, and only here. The two are
  // different problems for the reader — one is a truncated link, the other a
  // mistyped code — and neither answer reveals anything: without a code there
  // was nothing to look up.
  if (!code) {
    return (
      <main id="contenu">
        <h1>{copy['title']}</h1>
        <p>{copy['missing']}</p>
        <p>{copy['missingHint']}</p>
        <p>
          <a href={`/${locale}/retrouver/`}>{messages[locale]['footerFindBooking']}</a>
        </p>
      </main>
    );
  }

  const voucher = await fetchVoucher(reference, code, await visitorIp());

  if (!voucher) {
    return (
      <main id="contenu">
        <h1>{copy['title']}</h1>
        <p>{copy['notFound']}</p>
        <p>{copy['notFoundHint']}</p>
        <p>
          <a href={`/${locale}/retrouver/`}>{messages[locale]['footerFindBooking']}</a>
        </p>
      </main>
    );
  }

  if (voucher.status !== 'CONFIRMED') {
    const cancelled = voucher.status.startsWith('CANCELLED') || voucher.status === 'REFUNDED';
    const title = cancelled
      ? { fr: 'Réservation annulée', en: 'Booking cancelled', es: 'Reserva cancelada' }
      : { fr: 'Bon non valide', en: 'Voucher no longer valid', es: 'Bono no válido' };
    return (
      <main id="contenu" data-voucher="inactive">
        <h1>{voucher.status === 'EXECUTED' ? copy['scanned'] : title[locale]}</h1>
        <p>{voucher.reference}</p>
        {voucher.status === 'EXECUTED' && voucher.scannedAt && (
          <ReviewForm
            apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
            bookingReference={voucher.reference}
            shortCode={voucher.shortCode}
            locale={locale}
          />
        )}
        <ReportProblem
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          bookingReference={voucher.reference}
          shortCode={voucher.shortCode}
          locale={locale}
        />
      </main>
    );
  }
  const pax = voucher.pax.adults + voucher.pax.children;

  // A scanned voucher has been used: the trip happened, and there is nothing
  // left to move. Everything else the API already decided.
  const canChange = !voucher.scannedAt && voucher.change.offered;
  const changeSpent =
    !voucher.scannedAt && !voucher.change.offered && voucher.change.reason === 'LIMIT_REACHED';

  return (
    <main id="contenu" data-voucher="valid" className="voucher">
      <h1>{copy['title']}</h1>

      {voucher.title ? <h2>{voucher.title}</h2> : null}

      <dl>
        <dt>{copy['reference']}</dt>
        <dd>
          <strong>{voucher.reference}</strong>
        </dd>

        {/*
          The largest thing on the page. It is what a guide asks for when the
          scanner will not read a cracked screen in the sun, and the reason the
          code exists at all.
        */}
        <dt>{copy['code']}</dt>
        <dd className="short-code">{voucher.shortCode}</dd>

        <dt>{copy['departure']}</dt>
        <dd>
          {formatDeparture(voucher.startsAt, locale)} · {voucher.city} ·{' '}
          {formatDuration(voucher.durationMinutes, locale)}
        </dd>

        <dt>{copy['travellers']}</dt>
        <dd>
          {voucher.customerName} — {pax}
          {voucher.pax.infants > 0 ? ` (+${voucher.pax.infants})` : ''}
        </dd>

        {voucher.meetingInstructions ? (
          <>
            <dt>{copy['meeting']}</dt>
            <dd>{voucher.meetingInstructions}</dd>
          </>
        ) : null}

        <dt>{copy['operator']}</dt>
        <dd>{voucher.operatorName}</dd>
      </dl>

      {/*
        A real tel: link. Somebody reading this is standing at a meeting point
        where the guide has not arrived, and asking them to retype a number is
        the moment the page stops being useful.
      */}
      <p className="call">
        {copy['call']} <a href={`tel:${voucher.operatorPhone}`}>{voucher.operatorPhone}</a>
      </p>

      {voucher.scannedAt ? <p className="scanned">{copy['scanned']}</p> : null}

      <p className="muted">{copy['offline']}</p>

      {/*
        Paper, for whoever wants it (EF-189). The PDF already reaches the
        traveller by email and WhatsApp; this is for the reception desk that
        asks for a copy, on a page that is already in front of them.
      */}
      <PrintButton locale={locale} />

      {/*
        A date change (EF-167), offered only when the API says it is still
        available — the domain decides on moves used and the two-hour cutoff,
        not this page. A scanned voucher has been used, so the option goes.
      */}
      {canChange ? (
        <ChangeDate
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          bookingReference={voucher.reference}
          shortCode={voucher.shortCode}
          experienceSlug={voucher.experienceSlug}
          currentStartsAt={voucher.startsAt}
          pax={pax}
          locale={locale}
        />
      ) : changeSpent ? (
        <p className="muted print-hide">{copy['changeClosed']}</p>
      ) : null}

      {/*
        Scanning is exactly `canReview`'s eligibility rule server-side, so a
        voucher that reached this branch is already a booking the API will
        accept a review for — the form itself still handles a refusal (an
        existing review, a closed window) rather than assume it.
      */}
      {voucher.scannedAt ? (
        <ReviewForm
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          bookingReference={voucher.reference}
          shortCode={voucher.shortCode}
          locale={locale}
        />
      ) : null}

      <ReportProblem
        apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
        bookingReference={voucher.reference}
        shortCode={voucher.shortCode}
        locale={locale}
      />
    </main>
  );
}
