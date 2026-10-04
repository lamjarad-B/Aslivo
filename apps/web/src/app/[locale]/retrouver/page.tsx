import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import { FindBooking } from '@/components/find-booking';

/**
 * Find my booking.
 *
 * A traveller has no account, so a lost confirmation email used to mean a call
 * to support before they could cancel or move anything. Not indexed: it is a
 * form, useful only to somebody who already booked, and it is reached from the
 * footer and the voucher page rather than from a search engine.
 */

const COPY: Record<TravellerLocale, { title: string; description: string }> = {
  fr: {
    title: 'Retrouver ma réservation',
    description:
      'Saisissez l’adresse e-mail utilisée pour réserver : nous vous renvoyons les liens de vos bons et de vos commandes à venir.',
  },
  en: {
    title: 'Find my booking',
    description:
      'Enter the email address you booked with: we will send you the links to your upcoming vouchers and orders again.',
  },
  es: {
    title: 'Recuperar mi reserva',
    description:
      'Introduzca el correo con el que reservó: le reenviamos los enlaces de sus bonos y pedidos próximos.',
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
  const parts = { destination: 'retrouver' } as const;

  return {
    title: copy.title,
    description: copy.description,
    robots: { index: false, follow: true },
    alternates: {
      canonical: buildCanonical(site.url, { locale, ...parts }),
      languages: Object.fromEntries(
        buildAlternates(site.url, parts).map((a) => [a.hreflang, a.href]),
      ),
    },
  };
}

export default async function FindBookingPage({ params }: { params: Promise<{ locale: string }> }) {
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
        <p>{copy.description}</p>

        <FindBooking
          // The browser's view of the API, not the renderer's.
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          locale={locale}
        />
      </main>
    </>
  );
}
