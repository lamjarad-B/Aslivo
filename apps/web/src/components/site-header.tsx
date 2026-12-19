import { MobileMenu } from './mobile-menu';
import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import { messages, site } from '@/lib/site';
import { homeCopy } from '@/lib/home-copy';
import type { DisplayCurrency } from '@/lib/api';
import { CartLink } from './cart-link';
import { CurrencySwitch } from './currency-switch';
import { Icon } from './icon';

export function SiteHeader({
  locale,
  currencies,
}: {
  locale: TravellerLocale;
  currencies: DisplayCurrency[];
}) {
  const ui = messages[locale];
  const copy = homeCopy[locale];
  const root = `/${locale}/`;
  const links = (
    <>
      <Link href={root + 'experiences/'}>{ui['navExperiences']}</Link>
      <Link href={root + '#villes'}>{copy.destinations}</Link>
      <Link href={root + 'themes/'}>
        {ui['navThemes']} <Icon name="down" size={15} />
      </Link>
    </>
  );
  return (
    <header className="site-header">
      <div className="wrap bar">
        <Link href={root} className="logo">
          <img src="/marque/aslivo-principal.svg" width="181" height="30" alt={site.name} />
        </Link>
        <nav aria-label={site.name}>{links}</nav>
        <div className="account">
          <CurrencySwitch locale={locale} currencies={currencies} />
          <CartLink locale={locale} />
          <Link className="outline bookings" href={root + 'retrouver/'}>
            <Icon name="ticket" size={19} />
            {copy.bookings}
          </Link>
          <button type="button" className="mobilemenu" aria-label="Menu" popoverTarget="site-menu">
            <Icon name="menu" size={23} />
          </button>
        </div>
      </div>
      <MobileMenu>
        <div className="panel-title">
          Menu
          <button
            type="button"
            popoverTarget="site-menu"
            popoverTargetAction="hide"
            aria-label={copy.close}
          >
            <Icon name="close" />
          </button>
        </div>
        {links}
        <Link href={root + 'retrouver/'}>{copy.bookings}</Link>
        <Link href={root + '#faq'}>{ui['footerHelp']}</Link>
      </MobileMenu>
    </header>
  );
}
