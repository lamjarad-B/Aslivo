import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { isTravellerLocale } from '@aslivo/seo';

/**
 * The voucher.
 *
 * Rendered on the server and cached by the service worker, so it opens at a
 * meeting point with no signal — acceptance criterion 6. Three mechanisms
 * overlap deliberately: this page, a PDF sent by email and WhatsApp, and a
 * six-digit code that can be read out loud. No single failure should leave
 * someone stranded.
 *
 * Never indexed. It is a personal document reachable by reference, and a
 * search engine listing one would expose a customer's booking.
 */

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
}: {
  params: Promise<{ locale: string; reference: string }>;
}) {
  const { locale, reference } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const labels =
    locale === 'fr'
      ? {
          title: 'Bon d’échange',
          reference: 'Référence',
          offline: 'Ce bon reste consultable sans connexion.',
          shortCodeHint: 'Si le scan est impossible, communiquez le code à six chiffres.',
        }
      : {
          title: 'Voucher',
          reference: 'Reference',
          offline: 'This voucher stays readable without a connection.',
          shortCodeHint: 'If scanning is not possible, read out the six-digit code.',
        };

  // The booking is loaded in Phase 11, once the operator space can create one.
  // Rendering a fabricated booking here would be a screen that demonstrates
  // nothing and hides the work still to do.
  return (
    <main>
      <h1>{labels.title}</h1>
      <p>
        {labels.reference} : <strong>{reference}</strong>
      </p>
      <p>{labels.offline}</p>
      <p>{labels.shortCodeHint}</p>
    </main>
  );
}
