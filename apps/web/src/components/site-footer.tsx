import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import { homeCopy } from '@/lib/home-copy';
import { Icon } from './icon';

export function SiteFooter({ locale }: { locale: TravellerLocale }) {
  const copy = homeCopy[locale];
  const ui = messages[locale];
  const root = `/${locale}/`;
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="foot">
          <Link href={root}>
            <img src="/marque/aslivo-inverse.svg" width="180" height="30" alt={site.name} />
          </Link>
          <div>
            <b>{ui['footerExplore']}</b>
            <Link href={root + 'experiences/'}>{ui['navExperiences']}</Link>
            <Link href={root + 'destinations/'}>{copy.destinations}</Link>
            <Link href={root + 'themes/'}>{ui['navThemes']}</Link>
          </div>
          <div>
            <b>{copy.travellers}</b>
            <Link href={root + 'retrouver/'}>{copy.bookings}</Link>
            <Link href={root + '#faq'}>{ui['footerHelp']}</Link>
            <Link href={root + 'contact/'}>{ui['footerContact']}</Link>
          </div>
          <div>
            <b>{ui['footerPartners']}</b>
            <Link href={root + 'hebergements/'}>
              {copy.hotels} <Icon name="up" size={15} />
            </Link>
            <a href={process.env['NEXT_PUBLIC_PRO_URL'] ?? 'http://localhost:3102/'} rel="noopener">
              {copy.guides} <Icon name="up" size={15} />
            </a>
          </div>
        </div>
        <div className="legal">
          <span>
            © {new Date().getFullYear()} {site.name}
          </span>
          <span>{ui['footerDemo']}</span>
          <span>
            <Link href={root + 'conditions/'}>{ui['footerTerms']}</Link> ·{' '}
            <Link href={root + 'donnees/'}>{ui['footerPrivacy']}</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
