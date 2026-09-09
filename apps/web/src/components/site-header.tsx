import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { TRAVELLER_LOCALES } from '@aslivo/seo';
import { ENDONYMS, LOCALE_SHORT, messages, site } from '@/lib/site';
import { AslivoMark } from '@/components/aslivo-mark';
import { CartLink } from '@/components/cart-link';

/**
 * The site header.
 *
 * A server component with no client JavaScript, like everything else on the
 * traveller site: search is the first acquisition channel, and a header that
 * needs hydration to render its own links is a header a crawler may never see.
 *
 * The language switcher is real links, one per locale, never an automatic
 * redirect on Accept-Language. Redirecting gives one page two addresses, hides
 * the other language from crawlers, and traps anyone whose browser language is
 * not what they want to read.
 */
export function SiteHeader({ locale }: { locale: TravellerLocale }) {
  const copy = messages[locale];

  return (
    <header className="site-header">
      <div className="header-inner">
        {/*
          Sign then logotype — the charter's lock-up for the traveller site.
          The name is set in capitals by the stylesheet rather than written in
          them here, so `site.name` stays the brand's actual spelling for every
          other thing that reads it.
        */}
        <Link href={`/${locale}/`} className="wordmark">
          <AslivoMark />
          <span className="letters">{site.name}</span>
        </Link>

        <nav className="site-nav" aria-label={site.name}>
          <ul>
            <li>
              <Link href={`/${locale}/experiences/`}>{copy['navExperiences']}</Link>
            </li>
            <li>
              <Link href={`/${locale}/destinations/`}>{copy['navCities']}</Link>
            </li>
            <li>
              <Link href={`/${locale}/themes/`}>{copy['navThemes']}</Link>
            </li>
            {/* Appears only once there is something in it. */}
            <CartLink locale={locale} />
          </ul>
        </nav>

        {/*
          `aria-current` is set here and not on the navigation above, because
          the layout knows the locale and does not know the page. Marking the
          wrong link as current is worse than marking none: it tells a screen
          reader user they are somewhere they are not.
        */}
        <div className="lang-switch">
          <nav aria-label={copy['languageLabel']}>
            <ul>
              {TRAVELLER_LOCALES.map((available) => (
                <li key={available}>
                  <Link
                    href={`/${available}/`}
                    hrefLang={available}
                    lang={available}
                    {...(available === locale ? { 'aria-current': 'page' as const } : {})}
                  >
                    {/*
                      Two letters are what fits, but two letters are not a
                      language name. The endonym is announced instead, in its
                      own language, so the choice is intelligible to somebody
                      who cannot see the abbreviation.
                    */}
                    <span aria-hidden="true">{LOCALE_SHORT[available]}</span>
                    <span className="sr-only" lang={available}>
                      {ENDONYMS[available]}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
    </header>
  );
}
