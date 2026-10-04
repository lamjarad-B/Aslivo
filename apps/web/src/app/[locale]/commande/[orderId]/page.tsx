import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { isTravellerLocale } from '@aslivo/seo';
import { fetchOrder, formatDeparture, formatMoney } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { CancelBookingButton } from '@/components/cancel-booking-button';

/**
 * Lines a traveller may cancel: paid ones only. An unpaid line is left by
 * abandoning the order, which releases its hold — cancelling it as if it were
 * booked would free seats nobody paid for.
 */
const CANCELLABLE_STATUSES = new Set(['CONFIRMED']);

/**
 * The order, after payment.
 *
 * Reached by a capability URL: the id is a random uuid handed to the traveller
 * once, and the customer-facing reference — which is sequential so a support
 * agent can take it over the phone — is deliberately not accepted here.
 *
 * The page is honest about a state that is genuinely in flight. A card payment
 * is confirmed by a provider callback, which arrives in its own time, so an
 * order can still read PENDING for a moment after the traveller returns. Saying
 * "confirmed" before it is would be the one lie that matters on this page.
 */

const COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    title: 'Votre commande',
    reference: 'Référence',
    pending: 'Paiement en cours de confirmation.',
    pendingHint:
      'Actualisez dans quelques instants. Votre bon d’échange arrive par courriel dès que le paiement est confirmé.',
    confirmed: 'Réservation confirmée.',
    confirmedHint: 'Votre bon d’échange part par courriel, avec le code à présenter.',
    partial: 'Une partie de votre commande n’a pas pu être confirmée.',
    partialHint: 'Les lignes concernées vous sont remboursées ; les autres sont confirmées.',
    cancelled: 'Cette commande a été annulée.',
    total: 'Total réglé',
    notFound: 'Commande introuvable.',
    notFoundHint: 'Vérifiez le lien reçu après votre paiement.',
    catalogue: 'Retour au catalogue',
  },
  en: {
    title: 'Your order',
    reference: 'Reference',
    pending: 'Payment is being confirmed.',
    pendingHint:
      'Refresh in a moment. Your voucher is emailed as soon as the payment is confirmed.',
    confirmed: 'Booking confirmed.',
    confirmedHint: 'Your voucher is on its way by email, with the code to present.',
    partial: 'Part of your order could not be confirmed.',
    partialHint: 'The affected lines are refunded; the others stand.',
    cancelled: 'This order was cancelled.',
    total: 'Total paid',
    notFound: 'Order not found.',
    notFoundHint: 'Check the link you received after paying.',
    catalogue: 'Back to the catalogue',
  },
  es: {
    title: 'Su pedido',
    reference: 'Referencia',
    pending: 'Se está confirmando el pago.',
    pendingHint:
      'Actualice en unos instantes. Su bono llega por correo en cuanto se confirme el pago.',
    confirmed: 'Reserva confirmada.',
    confirmedHint: 'Su bono va de camino por correo, con el código a presentar.',
    partial: 'Parte de su pedido no ha podido confirmarse.',
    partialHint: 'Las líneas afectadas se reembolsan; las demás se mantienen.',
    cancelled: 'Este pedido fue cancelado.',
    total: 'Total pagado',
    notFound: 'Pedido no encontrado.',
    notFoundHint: 'Compruebe el enlace que recibió tras pagar.',
    catalogue: 'Volver al catálogo',
  },
};

export function generateMetadata(): Metadata {
  // A personal document reachable by a capability URL. Indexing one would put
  // a traveller's booking into a search result.
  return { robots: { index: false, follow: false }, other: { referrer: 'no-referrer' } };
}

export default async function OrderPage({
  params,
}: {
  params: Promise<{ locale: string; orderId: string }>;
}) {
  const { locale, orderId } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = COPY[locale];
  const order = await fetchOrder(orderId, await visitorIp());

  if (!order) {
    return (
      <main id="contenu">
        <h1>{copy['title']}</h1>
        <p>{copy['notFound']}</p>
        <p>{copy['notFoundHint']}</p>
      </main>
    );
  }

  const headline =
    order.status === 'CONFIRMED'
      ? copy['confirmed']
      : order.status === 'PARTIALLY_CANCELLED'
        ? copy['partial']
        : order.status === 'CANCELLED'
          ? copy['cancelled']
          : copy['pending'];

  const hint =
    order.status === 'CONFIRMED'
      ? copy['confirmedHint']
      : order.status === 'PARTIALLY_CANCELLED'
        ? copy['partialHint']
        : order.status === 'PENDING'
          ? copy['pendingHint']
          : null;

  return (
    <main id="contenu">
      <h1>{copy['title']}</h1>

      {/*
        Announced, because a traveller reloading this page while the callback
        lands needs to hear that the state changed rather than re-read the whole
        page looking for it.
      */}
      <p role="status" className="price">
        <strong>{headline}</strong>
      </p>
      {hint ? <p>{hint}</p> : null}

      <p className="meta">
        {copy['reference']} : <strong>{order.reference}</strong>
      </p>

      <ul className="departures">
        {order.lines.map((line) => (
          <li key={line.bookingId}>
            <span>{line.title}</span>
            <span>{formatDeparture(line.startsAt, locale)}</span>
            <span>{formatMoney(line.grossAmountCents - line.discountCents, locale)}</span>
            <span className="muted">{line.status}</span>
            {CANCELLABLE_STATUSES.has(line.status) ? (
              <CancelBookingButton
                apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
                orderId={order.orderId}
                bookingId={line.bookingId}
                locale={locale}
              />
            ) : null}
          </li>
        ))}
      </ul>

      <p className="price">
        {copy['total']} <strong>{formatMoney(order.totalCents, locale)}</strong>
      </p>

      <p>
        <Link href={`/${locale}/experiences/`}>{copy['catalogue']}</Link>
      </p>
    </main>
  );
}
