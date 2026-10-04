import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { CITIES, messages, site } from '@/lib/site';

/**
 * The site footer.
 *
 * Carries the city links the SEO plan depends on: those pages are published
 * before the booking funnel opens (M4 for an M6 launch), and a page nothing
 * links to is a page that ranks for nothing.
 *
 * The legal links point at pages that do not exist yet. They are still listed,
 * because the terms are the user's own work and the footer is where the
 * placeholder has to be visible rather than forgotten — a missing legal link
 * discovered at launch is worse than an obvious gap now.
 */
export function SiteFooter({ locale }: { locale: TravellerLocale }) {
  const copy = messages[locale];
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div>
          <h2>{copy['footerExplore']}</h2>
          <ul>
            <li>
              <Link href={`/${locale}/experiences/`}>{copy['navExperiences']}</Link>
            </li>
            {CITIES.slice(0, 4).map((city) => (
              <li key={city}>
                <Link href={`/${locale}/experiences/?city=${encodeURIComponent(city)}`}>
                  {city}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2>{copy['citiesTitle']}</h2>
          <ul>
            {CITIES.slice(4).map((city) => (
              <li key={city}>
                <Link href={`/${locale}/experiences/?city=${encodeURIComponent(city)}`}>
                  {city}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2>{copy['footerPartners']}</h2>
          <ul>
            <li>
              {/*
                The operator space is a separate origin, so this leaves the
                site. `rel="noopener"` because the target controls a session
                that can publish; a page reached from here must never hold a
                handle back to this one.
              */}
              <a href="http://localhost:3102/" rel="noopener">
                {copy['footerOperator']}
              </a>
            </li>
            <li>
              <Link href={`/${locale}/hebergements/`}>{copy['hotelBandTitle']}</Link>
            </li>
          </ul>
        </div>

        <div>
          <h2>{copy['footerHelp']}</h2>
          <ul>
            <li>
              {/* A real destination as of this pass: the contact page carries
                  whichever support channels are configured. */}
              <Link href={`/${locale}/contact/`}>{copy['footerContact']}</Link>
            </li>
            <li>
              {/* Without an account, the confirmation email is the only copy
                  of a traveller's links; this is the way back when it is lost. */}
              <Link href={`/${locale}/retrouver/`}>{copy['footerFindBooking']}</Link>
            </li>
            <li>
              {/* The conditions every traveller accepts before paying. */}
              <Link href={`/${locale}/conditions/`}>{copy['footerTerms']}</Link>
            </li>
            <li>
              {/*
                The page where somebody exercises the rights the label names
                (ENF-09). A right nobody can find is a right they do not have.
              */}
              <Link href={`/${locale}/donnees/`}>{copy['footerPrivacy']}</Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="footer-legal">
        <p>
          © {year} {site.name}. {copy['footerLegal']}
        </p>
        {/*
          Said plainly on every page while the catalogue is fixtures. Somebody
          shown this site should not have to wonder whether these operators
          exist, and a demonstration that does not say it is one is a
          demonstration that misleads.
        */}
        <p>{copy['footerDemo']}</p>
      </div>
    </footer>
  );
}
