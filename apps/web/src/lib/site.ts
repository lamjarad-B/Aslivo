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

/**
 * Copy that must exist in every served locale.
 *
 * Typed as a total record over `TravellerLocale`, so adding a locale to the
 * platform fails to compile until its copy exists. A partial map would ship a
 * Spanish page rendering `undefined`, which is worse than not serving Spanish
 * at all — it looks deliberate.
 */
export const messages: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    tagline: 'Les vraies expériences du Maroc, à leur juste prix.',
    catalogueSoon: 'Le catalogue arrive avec les premières expériences publiées.',
    languageLabel: 'Langue',
    skipToContent: 'Aller au contenu principal',
  },
  en: {
    tagline: 'Real Moroccan experiences, at a fair and stated price.',
    catalogueSoon: 'The catalogue arrives with the first published experiences.',
    languageLabel: 'Language',
    skipToContent: 'Skip to main content',
  },
  // EF-323. Spain is the second source market and arrives through the north —
  // Tanger, Tétouan, Chefchaouen — where a competitor listing in Spanish
  // outranks a better experience listed only in French.
  es: {
    tagline: 'Las verdaderas experiencias de Marruecos, a su precio justo.',
    catalogueSoon: 'El catálogo llegará con las primeras experiencias publicadas.',
    languageLabel: 'Idioma',
    skipToContent: 'Saltar al contenido principal',
  },
};
