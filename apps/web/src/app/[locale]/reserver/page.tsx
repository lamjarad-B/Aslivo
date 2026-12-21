import { partySize } from '@/lib/home-search';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { isTravellerLocale } from '@aslivo/seo';
import { messages } from '@/lib/site';
import { formatDeparture, quoteSlot } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { CheckoutForm, type CheckoutCopy } from '@/components/checkout-form';

/**
 * Checkout.
 *
 * Acceptance criterion 2 allows ninety seconds from an experience page to a
 * paid booking, which is why there is no account, no wizard and no summary step
 * between the form and the payment: what the traveller has to supply is a party
 * size and the three fields needed to send them a voucher and to reach them on
 * the morning of the departure.
 *
 * The summary above the form is rendered on the server so the page shows what
 * is being bought before any script runs. Only the form itself is interactive —
 * a reader with no JavaScript sees the departure and its price, and cannot
 * complete a purchase, which is the honest degradation rather than a blank page.
 *
 * Never indexed: it is a transient step with a slot id in the URL, and a
 * crawler following one would fill the index with dead departures.
 */

const COPY: Record<TravellerLocale, CheckoutCopy & Record<string, string>> = {
  fr: {
    pageTitle: 'Votre réservation',
    departure: 'Départ',
    travellersLegend: 'Participants',
    adults: 'Adultes',
    children: 'Enfants',
    infants: 'Bébés',
    infantsHint: 'Portés, ils ne prennent pas de place.',
    contactLegend: 'Vos coordonnées',
    name: 'Nom complet',
    email: 'Courriel',
    phone: 'Téléphone',
    note: 'Précision',
    noteHint: 'Allergie, fauteuil, enfant sujet au mal des transports.',
    resident: 'Je réside au Maroc',
    residentHint: 'Justificatif demandé au point de rendez-vous.',
    promo: 'Code promotionnel',
    promoApply: 'Appliquer',
    paymentLegend: 'Moyen de paiement',
    paymentCardIntl: 'Carte bancaire internationale',
    paymentCardMa: 'Carte bancaire marocaine (CMI)',
    paymentWallet: 'Portefeuille électronique marocain',
    total: 'Total à régler',
    priceDetail: 'Détail du prix',
    discount: 'Remise',
    pricing: 'Calcul du tarif…',
    submit: 'Payer',
    submitting: 'Traitement…',
    errors: 'Corrigez les champs signalés.',
    required: 'obligatoire',
    quoteFailed: 'Le tarif n’a pas pu être calculé. Réessayez.',
    seatsGone: 'Ce départ vient d’afficher complet. Choisissez-en un autre.',
    refused: 'La réservation n’a pas abouti. Rien ne vous a été facturé.',
    unavailable: 'Ce départ n’est plus disponible.',
    finalPrice: 'Le prix affiché est le prix final : aucun frais ne s’ajoute.',
  },
  en: {
    pageTitle: 'Your booking',
    departure: 'Departure',
    travellersLegend: 'Travellers',
    adults: 'Adults',
    children: 'Children',
    infants: 'Infants',
    infantsHint: 'Carried, they take no seat.',
    contactLegend: 'Your details',
    name: 'Full name',
    email: 'Email',
    phone: 'Phone',
    note: 'Anything to know',
    noteHint: 'An allergy, a wheelchair, a child who gets carsick.',
    resident: 'I live in Morocco',
    residentHint: 'Proof is asked for at the meeting point.',
    promo: 'Promotional code',
    promoApply: 'Apply',
    paymentLegend: 'Payment method',
    paymentCardIntl: 'International card',
    paymentCardMa: 'Moroccan card (CMI)',
    paymentWallet: 'Moroccan e-wallet',
    total: 'Total to pay',
    priceDetail: 'Price breakdown',
    discount: 'Discount',
    pricing: 'Working out the price…',
    submit: 'Pay',
    submitting: 'Working…',
    errors: 'Please correct the fields marked.',
    required: 'required',
    quoteFailed: 'The price could not be calculated. Please try again.',
    seatsGone: 'This departure has just filled. Please choose another.',
    refused: 'The booking did not go through. You have not been charged.',
    unavailable: 'This departure is no longer available.',
    finalPrice: 'The price shown is the final price: nothing is added.',
  },
  es: {
    pageTitle: 'Su reserva',
    departure: 'Salida',
    travellersLegend: 'Participantes',
    adults: 'Adultos',
    children: 'Niños',
    infants: 'Bebés',
    infantsHint: 'En brazos, no ocupan plaza.',
    contactLegend: 'Sus datos',
    name: 'Nombre completo',
    email: 'Correo electrónico',
    phone: 'Teléfono',
    note: 'Algo que debamos saber',
    noteHint: 'Una alergia, una silla de ruedas, un niño que se marea.',
    resident: 'Resido en Marruecos',
    residentHint: 'Se pide justificante en el punto de encuentro.',
    promo: 'Código promocional',
    promoApply: 'Aplicar',
    paymentLegend: 'Forma de pago',
    paymentCardIntl: 'Tarjeta internacional',
    paymentCardMa: 'Tarjeta marroquí (CMI)',
    paymentWallet: 'Monedero electrónico marroquí',
    total: 'Total a pagar',
    priceDetail: 'Detalle del precio',
    discount: 'Descuento',
    pricing: 'Calculando el precio…',
    submit: 'Pagar',
    submitting: 'Procesando…',
    errors: 'Corrija los campos indicados.',
    required: 'obligatorio',
    quoteFailed: 'No se ha podido calcular el precio. Inténtelo de nuevo.',
    seatsGone: 'Esta salida acaba de completarse. Elija otra.',
    refused: 'La reserva no se ha completado. No se le ha cobrado nada.',
    unavailable: 'Esta salida ya no está disponible.',
    finalPrice: 'El precio mostrado es el precio final: no se añade nada.',
  },
};

export function generateMetadata(): Metadata {
  // A transient step carrying a slot id. A crawler following one would fill the
  // index with departures that have already left.
  return { robots: { index: false, follow: false } };
}

export default async function CheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const query = await searchParams;
  const slotId = typeof query['slot'] === 'string' ? query['slot'] : undefined;
  if (!slotId) notFound();

  // Set by an establishment's embedded widget, which links here rather than
  // booking in place. Attribution only — the rate is the standard online one
  // either way — so an absent or stale value changes nothing for the traveller.
  const widgetSlug = typeof query['w'] === 'string' ? query['w'] : undefined;

  // An operator's own share link (EF-206). Passed straight through: the API
  // resolves it, and a token that names no live operator is priced at the
  // standard rate rather than refused — somebody following a stale link should
  // still be able to buy.
  const operatorLinkToken = typeof query['ref'] === 'string' ? query['ref'] : undefined;

  // Privatisation (EF-110): this party takes the whole departure. The API
  // refuses it if the experience is not offered privately or the departure
  // already has passengers, so nothing here needs to check either.
  const privately = query['private'] === '1';

  const copy = COPY[locale];
  const ui = messages[locale];

  // Priced on the server for the chosen party, so the page shows a real number
  // before any script runs. The form re-prices as the party changes; this is
  // what the reader sees first, and what somebody with no JavaScript sees at
  // all.
  const adults = partySize(query['pax']);
  const initial = await quoteSlot(slotId, await visitorIp(), adults, locale, privately);

  if (!initial) {
    return (
      <main id="contenu">
        <h1>{copy['pageTitle']}</h1>
        <p>{copy['unavailable']}</p>
      </main>
    );
  }

  return (
    <>
      <a href="#contenu" className="skip-link">
        {ui['skipToContent']}
      </a>

      <main id="contenu">
        <h1>{copy['pageTitle']}</h1>

        {/*
          What is being bought, rendered on the server so it is on screen before
          any script runs — and carrying no price. The total belongs to the form
          below, which is the only thing on the page that knows the party.
        */}
        <div className="checkout-summary">
          <h2>{initial.title}</h2>
          <p className="meta">
            {copy['departure']} : {formatDeparture(initial.startsAt, locale)}
          </p>

          {/* RG-160, said out loud where it matters most. */}
          <p className="muted">{copy['finalPrice']}</p>
        </div>

        <CheckoutForm
          lines={[{ slotId, adults, children: 0, infants: 0 }]}
          locale={locale}
          {...(widgetSlug ? { widgetSlug } : {})}
          {...(operatorLinkToken ? { operatorLinkToken } : {})}
          privately={privately}
          // The browser's view of the API, not the renderer's: this component
          // runs on the visitor's machine, where the Docker service name
          // resolves to nothing.
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          copy={copy}
          initialTotalCents={initial.totalCents}
        />
      </main>
    </>
  );
}
