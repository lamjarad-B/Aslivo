import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';

/**
 * Booking conditions.
 *
 * Every traveller accepts these before a seat is held, and the order records
 * which version (`TERMS_VERSION` in `@aslivo/contracts` — change both
 * together). Until this page existed the footer's "Conditions générales" link
 * pointed at the home page, and money was taken without the terms of the sale
 * ever being shown.
 *
 * **Only what the platform actually does is written here**, each rule taken
 * from the code that enforces it: the 24-hour floor (`PLATFORM_MINIMUM_HOURS`),
 * one self-service date change up to two hours before (`reschedule.ts`), a
 * dispute answered within five days, one for safety (`disputes.ts`), a review
 * window of ninety days (`reviews.ts`). Nothing promises more than the code
 * does, and following open question C5 nothing claims "zéro risque" or
 * disclaims all responsibility. The wording must still be reviewed by counsel
 * before launch: this states the mechanics, not the legal qualification of the
 * activity.
 */

const VERSION_LABEL: Record<TravellerLocale, string> = {
  fr: 'Version du 4 octobre 2026',
  en: 'Version of 4 October 2026',
  es: 'Versión del 4 de octubre de 2026',
};

interface Section {
  heading: string;
  paragraphs: string[];
}

const COPY: Record<TravellerLocale, { title: string; description: string; sections: Section[] }> = {
  fr: {
    title: 'Conditions de réservation',
    description:
      'Prix, paiement, annulation, changement de date et réclamations : ce qui s’applique à chaque réservation faite sur Aslivo.',
    sections: [
      {
        heading: 'Qui fait quoi',
        paragraphs: [
          'Chaque expérience est organisée et assurée par l’opérateur indiqué sur sa fiche. Aslivo met en relation, encaisse le paiement pour son compte et vous délivre le bon d’échange.',
          'Les opérateurs sont vérifiés avant leur mise en ligne : agrément de guide et assurance de responsabilité civile en cours de validité. Une expérience dont un document expire est retirée de la vente.',
        ],
      },
      {
        heading: 'Prix et paiement',
        paragraphs: [
          'Le prix affiché est le prix final, toutes taxes et frais compris. Il est débité en dirhams marocains (MAD) ; un montant affiché dans une autre devise est indicatif et mentionne le taux et la marge appliqués.',
          'Le paiement se fait par carte bancaire ou portefeuille électronique. Aucune donnée de carte ne transite par Aslivo. Vos places sont retenues quinze minutes pendant le paiement.',
        ],
      },
      {
        heading: 'Annulation par vous',
        paragraphs: [
          'L’annulation est gratuite et intégralement remboursée jusqu’à 24 heures avant le départ au moins. Certains opérateurs demandent un préavis plus long : il est indiqué sur la fiche et sur votre bon.',
          'Passé ce délai, l’annulation reste possible mais n’est pas remboursée. Vous annulez vous-même depuis le lien de votre commande.',
        ],
      },
      {
        heading: 'Annulation par l’opérateur',
        paragraphs: [
          'Si l’opérateur annule le départ (météo, panne, raison de sécurité), vous êtes prévenu par courriel avec le motif et remboursé intégralement sur le moyen de paiement utilisé, quel que soit le délai.',
        ],
      },
      {
        heading: 'Changement de date',
        paragraphs: [
          'Vous pouvez déplacer une réservation une fois, vers un autre départ de la même expérience au même prix ou moins cher, jusqu’à deux heures avant le départ initial.',
        ],
      },
      {
        heading: 'Le jour J',
        paragraphs: [
          'Présentez votre bon (QR code ou code à six chiffres) au point de rendez-vous. Un voyageur absent à l’heure du départ n’est pas remboursé.',
        ],
      },
      {
        heading: 'Réclamations et incidents',
        paragraphs: [
          'Un problème pendant ou après la prestation se signale avec la référence et le code de votre bon. Une réclamation reçoit une décision sous cinq jours, sous un jour lorsqu’elle touche à la sécurité.',
          'Vous pouvez laisser un avis dans les quatre-vingt-dix jours qui suivent une sortie effectuée. Aucun avis n’est retiré à la demande d’un opérateur.',
        ],
      },
      {
        heading: 'Vos données',
        paragraphs: [
          'Vos coordonnées servent à la réservation, à l’envoi du bon et aux rappels avant le départ. Vous pouvez en obtenir une copie ou en demander l’effacement depuis la page « Vos données ».',
        ],
      },
    ],
  },
  en: {
    title: 'Booking conditions',
    description:
      'Price, payment, cancellation, date changes and complaints: what applies to every booking made on Aslivo.',
    sections: [
      {
        heading: 'Who does what',
        paragraphs: [
          'Each experience is run by the operator named on its page. Aslivo connects you, collects the payment on the operator’s behalf and issues your voucher.',
          'Operators are checked before going online: a valid guide licence and liability insurance. An experience whose document expires is taken off sale.',
        ],
      },
      {
        heading: 'Price and payment',
        paragraphs: [
          'The price shown is the final price, all taxes and fees included. It is charged in Moroccan dirhams (MAD); an amount shown in another currency is indicative and states the rate and margin applied.',
          'Payment is by card or e-wallet. No card details pass through Aslivo. Your seats are held for fifteen minutes while you pay.',
        ],
      },
      {
        heading: 'If you cancel',
        paragraphs: [
          'Cancellation is free and fully refunded until at least 24 hours before departure. Some operators ask for longer notice; it is shown on the experience page and on your voucher.',
          'After that, you can still cancel but are not refunded. You cancel yourself from your order link.',
        ],
      },
      {
        heading: 'If the operator cancels',
        paragraphs: [
          'If the operator cancels the departure (weather, breakdown, safety), you are told by email with the reason and refunded in full to the payment method used, whatever the notice.',
        ],
      },
      {
        heading: 'Changing the date',
        paragraphs: [
          'You can move a booking once, to another departure of the same experience at the same price or less, up to two hours before the original departure.',
        ],
      },
      {
        heading: 'On the day',
        paragraphs: [
          'Show your voucher (QR code or six-digit code) at the meeting point. A traveller absent at departure time is not refunded.',
        ],
      },
      {
        heading: 'Complaints and incidents',
        paragraphs: [
          'Report a problem during or after the experience with your voucher reference and code. A complaint is decided within five days, within one day when it concerns safety.',
          'You can review an experience within ninety days of taking part. No review is removed at an operator’s request.',
        ],
      },
      {
        heading: 'Your data',
        paragraphs: [
          'Your details are used for the booking, the voucher and the reminders before departure. You can obtain a copy or ask for erasure from the “Your data” page.',
        ],
      },
    ],
  },
  es: {
    title: 'Condiciones de reserva',
    description:
      'Precio, pago, cancelación, cambio de fecha y reclamaciones: lo que se aplica a cada reserva hecha en Aslivo.',
    sections: [
      {
        heading: 'Quién hace qué',
        paragraphs: [
          'Cada experiencia la organiza el operador indicado en su ficha. Aslivo pone en contacto, cobra el pago por cuenta del operador y le entrega el bono.',
          'Los operadores se verifican antes de publicarse: licencia de guía y seguro de responsabilidad civil vigentes. Una experiencia cuyo documento caduca se retira de la venta.',
        ],
      },
      {
        heading: 'Precio y pago',
        paragraphs: [
          'El precio mostrado es el precio final, con impuestos y gastos incluidos. Se cobra en dírhams marroquíes (MAD); un importe mostrado en otra divisa es orientativo e indica el tipo y el margen aplicados.',
          'El pago se hace con tarjeta o monedero electrónico. Ningún dato de tarjeta pasa por Aslivo. Sus plazas se reservan quince minutos durante el pago.',
        ],
      },
      {
        heading: 'Si usted cancela',
        paragraphs: [
          'La cancelación es gratuita y se reembolsa íntegramente hasta al menos 24 horas antes de la salida. Algunos operadores piden más antelación; figura en la ficha y en su bono.',
          'Pasado ese plazo, puede cancelar pero no se reembolsa. Usted cancela desde el enlace de su pedido.',
        ],
      },
      {
        heading: 'Si el operador cancela',
        paragraphs: [
          'Si el operador cancela la salida (meteorología, avería, seguridad), se le avisa por correo con el motivo y se le reembolsa íntegramente en el medio de pago utilizado, sea cual sea la antelación.',
        ],
      },
      {
        heading: 'Cambio de fecha',
        paragraphs: [
          'Puede mover una reserva una vez, a otra salida de la misma experiencia al mismo precio o inferior, hasta dos horas antes de la salida inicial.',
        ],
      },
      {
        heading: 'El día de la salida',
        paragraphs: [
          'Presente su bono (código QR o código de seis cifras) en el punto de encuentro. Un viajero ausente a la hora de salida no se reembolsa.',
        ],
      },
      {
        heading: 'Reclamaciones e incidentes',
        paragraphs: [
          'Un problema durante o después de la experiencia se comunica con la referencia y el código de su bono. Una reclamación se resuelve en cinco días, en un día si afecta a la seguridad.',
          'Puede dejar una opinión en los noventa días siguientes a una salida realizada. Ninguna opinión se retira a petición de un operador.',
        ],
      },
      {
        heading: 'Sus datos',
        paragraphs: [
          'Sus datos sirven para la reserva, el envío del bono y los recordatorios antes de la salida. Puede obtener una copia o solicitar su supresión desde la página «Sus datos».',
        ],
      },
    ],
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = COPY[locale];
  const parts = { destination: 'conditions' } as const;

  return {
    title: copy.title,
    description: copy.description,
    alternates: {
      canonical: buildCanonical(site.url, { locale, ...parts }),
      languages: Object.fromEntries(
        buildAlternates(site.url, parts).map((a) => [a.hreflang, a.href]),
      ),
    },
  };
}

export default async function ConditionsPage({ params }: { params: Promise<{ locale: string }> }) {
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
        <h1>{copy.title}</h1>
        <p className="muted">{VERSION_LABEL[locale]}</p>
        <p>{copy.description}</p>

        {copy.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
      </main>
    </>
  );
}
