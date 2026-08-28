import { DEFAULT_LOCALE, type TravellerLocale } from '@aslivo/seo';

/**
 * Brand and site configuration, resolved once.
 *
 * Centralised so the brand name is never scattered through the codebase: a
 * rename must be a configuration change, not a search-and-replace across
 * templates.
 */
export const site = {
  name: process.env['BRAND_NAME'] ?? 'Aslivo',
  url: process.env['NEXT_PUBLIC_SITE_URL'] ?? 'http://localhost:3100',
  defaultLocale: DEFAULT_LOCALE,
} as const;

/** Copy that must exist in every served locale. */
export const messages: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    tagline: 'Les vraies expériences du Maroc, à leur juste prix.',
    catalogueSoon: 'Le catalogue arrive avec les premières expériences publiées.',
    languageLabel: 'Langue',
  },
  en: {
    tagline: 'Real Moroccan experiences, at a fair and stated price.',
    catalogueSoon: 'The catalogue arrives with the first published experiences.',
    languageLabel: 'Language',
  },
};
