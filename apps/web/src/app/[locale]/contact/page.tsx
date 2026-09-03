import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { hasSupport, messages, site, support } from '@/lib/site';

/**
 * How to reach a person (module 9).
 *
 * The specification puts a WhatsApp channel seven days a week and a 24-hour
 * emergency number in the V1 scope; until this pass the site carried neither,
 * so the guarantee strip could not honestly offer support and a traveller with
 * a problem on the morning of a departure had nowhere to go.
 *
 * Every channel is read from the environment and none is invented. With nothing
 * configured the page still answers — it says the channels are not open yet,
 * which is true and is better than a page that 404s — and the strip on the home
 * page stays silent about support.
 *
 * Indexed: a support page nobody can find is a support page that does not
 * exist, and it carries nothing personal.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = messages[locale];
  const parts = { destination: 'contact' } as const;

  return {
    title: copy['contactTitle'] ?? 'Contact',
    description: copy['contactLead'] ?? '',
    alternates: {
      canonical: buildCanonical(site.url, { locale, ...parts }),
      languages: Object.fromEntries(
        buildAlternates(site.url, parts).map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
  };
}

export default async function ContactPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = messages[locale];

  return (
    <main id="contenu">
      <h1>{copy['contactTitle']}</h1>
      <p className="lead">{copy['contactLead']}</p>

      {hasSupport ? (
        <>
          <ul className="channels">
            {support.whatsapp ? (
              <li>
                <span className="channel-label">{copy['contactWhatsapp']}</span>
                {/*
                  wa.me rather than a raw number: it opens the application on a
                  phone and the web client on a desktop, which is the difference
                  between a link somebody uses and a number they have to copy.
                */}
                <a href={`https://wa.me/${support.whatsapp}`} rel="noopener">
                  +{support.whatsapp}
                </a>
              </li>
            ) : null}

            {support.phone ? (
              <li>
                <span className="channel-label">{copy['contactPhone']}</span>
                {/* Dialable on a phone, readable on everything else — the digits
                    are printed as written rather than hidden behind a word. */}
                <a href={`tel:${support.phone.replace(/[^\d+]/g, '')}`}>{support.phone}</a>
              </li>
            ) : null}

            {support.email ? (
              <li>
                <span className="channel-label">{copy['contactEmail']}</span>
                <a href={`mailto:${support.email}`}>{support.email}</a>
              </li>
            ) : null}
          </ul>

          <p className="muted">{copy['contactHours']}</p>
        </>
      ) : (
        <p className="muted">{copy['contactNone']}</p>
      )}
    </main>
  );
}
