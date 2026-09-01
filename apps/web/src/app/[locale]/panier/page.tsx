import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { isTravellerLocale } from '@aslivo/seo';
import { messages } from '@/lib/site';
import { CartView, type CartCopy } from '@/components/cart-view';
import type { CheckoutCopy } from '@/components/checkout-form';

/**
 * The basket (EF-169, EF-111).
 *
 * Never indexed, and not in the sitemap. Its entire content lives in one
 * visitor's browser storage, so there is nothing here for a crawler to see and
 * every crawl of it would fetch an empty page — a thin duplicate in three
 * languages, which is exactly what the SEO plan spends its effort avoiding.
 *
 * The shell is server-rendered so the heading and the language are right before
 * any script runs. What fills it cannot be: the basket is on the device.
 */

const COPY: Record<TravellerLocale, CartCopy & CheckoutCopy & Record<string, string>> = {
  fr: {
    pageTitle: 'Votre voyage',
    intro: 'Réglez tout en une fois, même auprès de plusieurs opérateurs.',
    empty: 'Votre voyage est vide.',
    emptyHint: 'Ajoutez des expériences depuis leur fiche pour les régler ensemble.',
    browse: 'Parcourir le catalogue',
    remove: 'Retirer',
    pricing: 'Calcul des tarifs…',
    priceFailed: 'Tarif indisponible',
    unavailable: 'Départ complet',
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
    submit: 'Payer',
    submitting: 'Traitement…',
    errors: 'Corrigez les champs signalés.',
    required: 'obligatoire',
    quoteFailed: 'Le tarif n’a pas pu être calculé. Réessayez.',
    seatsGone: 'Un départ vient d’afficher complet. Retirez-le pour continuer.',
    refused: 'La réservation n’a pas abouti. Rien ne vous a été facturé.',
    finalPrice: 'Le prix affiché est le prix final : aucun frais ne s’ajoute.',
  },
  en: {
    pageTitle: 'Your trip',
    intro: 'Pay for everything at once, even across several operators.',
    empty: 'Your trip is empty.',
    emptyHint: 'Add experiences from their page to pay for them together.',
    browse: 'Browse the catalogue',
    remove: 'Remove',
    pricing: 'Working out prices…',
    priceFailed: 'Price unavailable',
    unavailable: 'Departure full',
    travellersLegend: 'Travellers',
    adults: 'Adults',
    children: 'Children',
    infants: 'Infants',
    infantsHint: 'Carried, they take no seat.',
    contactLegend: 'Your details',
    name: 'Full name',
    email: 'Email',
    phone: 'Phone',
    note: 'Anything we should know',
    noteHint: 'An allergy, a wheelchair, a child prone to travel sickness.',
    resident: 'I live in Morocco',
    residentHint: 'Proof is asked for at the meeting point.',
    promo: 'Promotional code',
    promoApply: 'Apply',
    paymentLegend: 'Payment method',
    paymentCardIntl: 'International bank card',
    paymentCardMa: 'Moroccan bank card (CMI)',
    paymentWallet: 'Moroccan e-wallet',
    total: 'Total to pay',
    priceDetail: 'Price breakdown',
    discount: 'Discount',
    submit: 'Pay',
    submitting: 'Processing…',
    errors: 'Please correct the highlighted fields.',
    required: 'required',
    quoteFailed: 'The price could not be worked out. Try again.',
    seatsGone: 'One departure has just filled up. Remove it to continue.',
    refused: 'The booking did not go through. You have not been charged.',
    finalPrice: 'The price shown is the final price: nothing is added.',
  },
  es: {
    pageTitle: 'Su viaje',
    intro: 'Pague todo de una vez, incluso con varios operadores.',
    empty: 'Su viaje está vacío.',
    emptyHint: 'Añada experiencias desde su ficha para pagarlas juntas.',
    browse: 'Explorar el catálogo',
    remove: 'Quitar',
    pricing: 'Calculando precios…',
    priceFailed: 'Precio no disponible',
    unavailable: 'Salida completa',
    travellersLegend: 'Participantes',
    adults: 'Adultos',
    children: 'Niños',
    infants: 'Bebés',
    infantsHint: 'En brazos, no ocupan plaza.',
    contactLegend: 'Sus datos',
    name: 'Nombre completo',
    email: 'Correo electrónico',
    phone: 'Teléfono',
    note: 'Alguna precisión',
    noteHint: 'Una alergia, una silla de ruedas, un niño que se marea.',
    resident: 'Resido en Marruecos',
    residentHint: 'Se pide justificante en el punto de encuentro.',
    promo: 'Código promocional',
    promoApply: 'Aplicar',
    paymentLegend: 'Forma de pago',
    paymentCardIntl: 'Tarjeta bancaria internacional',
    paymentCardMa: 'Tarjeta bancaria marroquí (CMI)',
    paymentWallet: 'Monedero electrónico marroquí',
    total: 'Total a pagar',
    priceDetail: 'Detalle del precio',
    discount: 'Descuento',
    submit: 'Pagar',
    submitting: 'Procesando…',
    errors: 'Corrija los campos señalados.',
    required: 'obligatorio',
    quoteFailed: 'No se ha podido calcular el precio. Inténtelo de nuevo.',
    seatsGone: 'Una salida acaba de completarse. Quítela para continuar.',
    refused: 'La reserva no se ha completado. No se le ha cobrado nada.',
    finalPrice: 'El precio mostrado es el precio final: no se añade nada.',
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  return { title: COPY[locale]['pageTitle'], robots: { index: false, follow: true } };
}

export default async function CartPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = COPY[locale];
  const ui = messages[locale];

  return (
    <>
      <a href="#contenu" className="skip-link">
        {ui['skipToContent']}
      </a>

      <main id="contenu">
        <h1>{copy['pageTitle']}</h1>
        <p className="muted">{copy['intro']}</p>

        {/* RG-160, said where the money is. */}
        <p className="muted">{copy['finalPrice']}</p>

        <CartView
          locale={locale}
          // The browser's view of the API, not the renderer's: this runs on the
          // visitor's machine, where a Docker service name resolves to nothing.
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          copy={copy}
          checkoutCopy={copy}
        />
      </main>
    </>
  );
}
