import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';

/**
 * The offer to hotels and guesthouses (module 7).
 *
 * The marketing plan is unambiguous about where this business is won: a
 * majority of activities in Morocco are decided at the front desk, on arrival,
 * and the international platforms have no access to that counter. The traveller
 * site said nothing about it.
 *
 * What this page deliberately does not do is quote a rate. The commission and
 * the share returned to the establishment are commercial terms that belong in a
 * signed contract, not on a public page where they become an offer to the whole
 * market — and the plan's own figures are a target, not a tariff. The page
 * describes the mechanism and asks the reader to make contact.
 *
 * It also avoids "zéro risque" and "aucune responsabilité", which the marketing
 * plan proscribes from every support, spoken or written, until the legal review
 * has settled how liability is shared between the platform, the operator and
 * the establishment. What is written instead is who does what.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = messages[locale];
  const parts = { destination: 'hebergements' } as const;

  return {
    title: copy['hotelsTitle'] ?? '',
    description: copy['hotelsLead'] ?? '',
    alternates: {
      canonical: buildCanonical(site.url, { locale, ...parts }),
      languages: Object.fromEntries(
        buildAlternates(site.url, parts).map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
  };
}

export default async function HotelsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = messages[locale];

  return (
    <main id="contenu" className="wide">
      <h1>{copy['hotelsTitle']}</h1>
      <p className="lead">{copy['hotelsLead']}</p>

      <ul className="reasons">
        {(
          [
            ['hotels1Title', 'hotels1Body'],
            ['hotels2Title', 'hotels2Body'],
            ['hotels3Title', 'hotels3Body'],
          ] as const
        ).map(([title, body]) => (
          <li key={title}>
            <h2>{copy[title]}</h2>
            <p>{copy[body]}</p>
          </li>
        ))}
      </ul>

      <p className="hotels-cta">
        <Link href={`/${locale}/contact/`} className="btn">
          {copy['hotelsCta']}
        </Link>
      </p>
    </main>
  );
}
