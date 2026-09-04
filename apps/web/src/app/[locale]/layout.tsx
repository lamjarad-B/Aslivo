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
  serialiseJsonLd,
} from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import { ServiceWorkerRegistration } from '@/components/service-worker';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { CurrencySwitch } from '@/components/currency-switch';
import { fetchCurrencies } from '@/lib/api';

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

  // Fetched in the layout so the choice is on every page, and cached for an
  // hour: rates are entered by hand and move on the scale of a week.
  const currencies = await fetchCurrencies();

  const organisation = organisationJsonLd({ name: site.name, url: site.url });
  const website = webSiteJsonLd({ name: site.name, url: site.url });

  return (
    <html lang={locale}>
      <body>
        {/*
          WCAG 2.4.1, and declared here rather than per page so it cannot be
          forgotten on a new one. It is the first focusable thing on every
          page, letting a keyboard or screen-reader user reach the content
          without walking the whole header each time. Visually hidden until
          focused — hiding it with `display: none` would take it out of the tab
          order and defeat the point.
        */}
        <a href="#contenu" className="skip-link">
          {messages[locale]['skipToContent']}
        </a>

        <SiteHeader locale={locale} />

        {children}

        {/*
          Prices stay in dirhams in the HTML — that is what is charged, settled
          and indexed. This annotates them client-side for a reader who wants a
          familiar number, and states the rate and its margin beside the choice
          (RG-164). Rendering the chosen currency on the server instead would
          make every catalogue page vary by a stored preference, costing the
          static rendering the whole SEO plan is built on.
        */}
        <CurrencySwitch locale={locale} currencies={currencies} />

        <SiteFooter locale={locale} />

        {/* Renders nothing; runs after hydration so it cannot affect what a
            crawler sees or delay the first paint. */}
        <ServiceWorkerRegistration />

        {/* Site-wide entities, emitted once per page. */}
        <script
          type="application/ld+json"
          // Serialised server-side from values the application controls; no
          // user input reaches this.
          dangerouslySetInnerHTML={{ __html: serialiseJsonLd([organisation, website]) }}
        />
      </body>
    </html>
  );
}
