import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  TRAVELLER_LOCALES,
  buildAlternates,
  buildCanonical,
  isTravellerLocale,
  organisationJsonLd,
  webSiteJsonLd,
} from '@aslivo/seo';
import { site } from '@/lib/site';
import { ServiceWorkerRegistration } from '@/components/service-worker';

/**
 * Locale segment layout.
 *
 * The locale is in the URL, never inferred from a header. Redirecting a visitor
 * by Accept-Language gives one page two addresses, hides the other language
 * from crawlers, and traps anyone whose browser language is not what they want
 * to read.
 */

export function generateStaticParams(): { locale: string }[] {
  return TRAVELLER_LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const alternates = buildAlternates(site.url, {});

  return {
    metadataBase: new URL(site.url),
    alternates: {
      canonical: buildCanonical(site.url, { locale }),
      languages: Object.fromEntries(
        alternates.map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  // An unserved locale is a 404, not a silent fallback: serving French content
  // under /es/ would be a duplicate page in the wrong language.
  if (!isTravellerLocale(locale)) notFound();

  const organisation = organisationJsonLd({ name: site.name, url: site.url });
  const website = webSiteJsonLd({ name: site.name, url: site.url });

  return (
    <html lang={locale}>
      <body>
        {children}

        {/* Renders nothing; runs after hydration so it cannot affect what a
            crawler sees or delay the first paint. */}
        <ServiceWorkerRegistration />

        {/* Site-wide entities, emitted once per page. */}
        <script
          type="application/ld+json"
          // Serialised server-side from values the application controls; no
          // user input reaches this.
          dangerouslySetInnerHTML={{ __html: JSON.stringify([organisation, website]) }}
        />
      </body>
    </html>
  );
}
