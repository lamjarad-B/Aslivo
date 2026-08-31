import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { TravellerLocale } from '@aslivo/seo';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import { PrivacyRequest } from '@/components/privacy-request';

/**
 * Your data (ENF-09).
 *
 * Indexed, deliberately, unlike every other page that touches a booking. It
 * carries nothing personal — it is a form — and a right somebody cannot find is
 * a right they do not have. The CNDP and the GDPR both expect it to be
 * reachable; a page reachable only by knowing its URL is not.
 *
 * What it does not do is explain the law. The processing register lives in
 * `docs/compliance/`, is maintained by the company, and is not a page: the
 * legal work is the user's, and inventing text here would be inventing
 * commitments.
 */

const COPY: Record<TravellerLocale, { title: string; description: string; keeping: string }> = {
  fr: {
    title: 'Vos données personnelles',
    description:
      'Obtenez une copie de vos données ou demandez leur effacement, avec la référence et le code de votre bon.',
    keeping:
      'Les factures, écritures comptables et paiements sont conservés dix ans au titre des obligations comptables. Après effacement, ils ne portent plus votre identité.',
  },
  en: {
    title: 'Your personal data',
    description:
      'Obtain a copy of your data or ask for it to be erased, using the reference and code on your voucher.',
    keeping:
      'Invoices, accounting entries and payments are kept for ten years under accounting obligations. After erasure they no longer carry your identity.',
  },
  es: {
    title: 'Sus datos personales',
    description:
      'Obtenga una copia de sus datos o solicite su supresión, con la referencia y el código de su bono.',
    keeping:
      'Las facturas, los asientos contables y los pagos se conservan diez años por obligaciones contables. Tras la supresión ya no llevan su identidad.',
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
  const parts = { destination: 'donnees' } as const;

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

export default async function DataPage({ params }: { params: Promise<{ locale: string }> }) {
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

        <PrivacyRequest
          // The browser's view of the API, not the renderer's.
          apiUrl={process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101'}
          locale={locale}
        />

        <p className="muted">{copy.keeping}</p>
      </main>
    </>
  );
}
