import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { TRAVELLER_LOCALES, buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import type { TravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';

/** One written title per served locale. */
const TITLES: Record<TravellerLocale, string> = {
  fr: 'Expériences et activités au Maroc',
  en: 'Experiences and activities in Morocco',
  es: 'Experiencias y actividades en Marruecos',
};

/**
 * Each language named in itself.
 *
 * "Spanish" in a French list is useless to the person who needs it — they are
 * looking for the word they recognise. Paired with `lang` on the link so a
 * screen reader pronounces each with its own phonetics rather than reading
 * "Español" as French (WCAG 3.1.2).
 */
const ENDONYMS: Record<TravellerLocale, string> = {
  fr: 'Français',
  en: 'English',
  es: 'Español',
};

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
    // Written per locale, never generated from a template. A title assembled by
    // machine reads like one, and it is the first thing a searcher sees. Held
    // in a total record so a new locale cannot silently inherit another's.
    title: TITLES[locale],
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
    <>
      {/*
        WCAG 2.4.1. The first focusable thing on the page, letting a keyboard or
        screen-reader user reach the content without walking the whole language
        switcher on every page. Visually hidden until focused — hiding it with
        `display: none` would take it out of the tab order and defeat the point.
      */}
      <a href="#contenu" className="skip-link">
        {copy['skipToContent']}
      </a>

      <main id="contenu">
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
                <Link
                  href={`/${available}/`}
                  hrefLang={available}
                  lang={available}
                  // WCAG 2.4.8. A switcher that does not say which language you
                  // are already reading makes someone guess, and a screen
                  // reader announces three identical-sounding choices.
                  {...(available === locale ? { 'aria-current': 'page' as const } : {})}
                >
                  {ENDONYMS[available]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </main>
    </>
  );
}
