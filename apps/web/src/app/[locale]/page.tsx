import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { TRAVELLER_LOCALES, buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';

/**
 * Home page.
 *
 * A server component with no client JavaScript. Search is the first
 * acquisition channel, and a page that needs JavaScript to show its content is
 * a page with no organic traffic.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = messages[locale];

  return {
    // Written, never generated from a template: a title assembled by machine
    // reads like one, and it is the first thing a searcher sees.
    title:
      locale === 'fr'
        ? 'Expériences et activités au Maroc'
        : 'Experiences and activities in Morocco',
    description: copy['tagline'],
    // `alternates` is replaced wholesale by the deepest segment that declares
    // it, not merged — so the language cluster must be restated here or the
    // hreflang tags silently disappear from the rendered page.
    alternates: {
      canonical: buildCanonical(site.url, { locale }),
      languages: Object.fromEntries(
        buildAlternates(site.url, {}).map((alternate) => [alternate.hreflang, alternate.href]),
      ),
    },
    openGraph: {
      title: site.name,
      description: copy['tagline'],
      url: buildCanonical(site.url, { locale }),
      siteName: site.name,
      locale,
      type: 'website',
    },
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = messages[locale];

  return (
    <main>
      <h1>{site.name}</h1>
      <p>{copy['tagline']}</p>
      <p>{copy['catalogueSoon']}</p>

      {/*
        A visible language switcher, with a real link per locale. Automatic
        redirection would hide the other language from crawlers and from any
        visitor whose browser language is not what they want to read.
      */}
      <nav aria-label={copy['languageLabel']}>
        <ul>
          {TRAVELLER_LOCALES.map((available) => (
            <li key={available}>
              <Link href={`/${available}/`} hrefLang={available} lang={available}>
                {available === 'fr' ? 'Français' : 'English'}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
