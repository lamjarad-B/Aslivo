import type { TravellerLocale } from '@aslivo/seo';

/**
 * The editorial copy of a destination or theme page (EF-143).
 *
 * Plain text, split on blank lines into paragraphs. Deliberately not HTML and
 * deliberately not Markdown: the body is written in the back office by whoever
 * is on content duty, and rendering their input as markup would make an
 * editorial field into a stored-XSS surface on the most-crawled pages of the
 * site. Paragraphs are all the structure this copy has ever needed.
 *
 * A first paragraph long enough to stand alone is lifted out as a lead, which
 * is the shape the SEO plan assumes: a summary a reader can act on before
 * scrolling, and a search engine can quote.
 */
export function EditorialBody({ body }: { body: string }) {
  const paragraphs = body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);

  if (paragraphs.length === 0) return null;

  const [lead, ...rest] = paragraphs;

  return (
    <div className="editorial-body">
      <p className="lead">{lead}</p>
      {rest.map((paragraph, index) => (
        // The index is the key because the paragraphs have no identity of their
        // own — this list never reorders, it is re-rendered whole or not at all.
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}

/**
 * Copy shared by both editorial route families.
 *
 * Kept together rather than duplicated per route: a destination index and a
 * theme index differ by two words, and two copies of the same nine strings is
 * how a translation gets fixed in one of them.
 */
export const EDITORIAL_COPY: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    destinationsTitle: 'Où aller au Maroc',
    destinationsIntro:
      'Neuf villes de départ, chacune avec ses expériences vérifiées et ses opérateurs agréés.',
    themesTitle: 'Que faire au Maroc',
    themesIntro: 'Par envie plutôt que par ville : ce que vous êtes venu chercher.',
    empty: 'Les pages sont en cours de rédaction.',
    experiencesHere: 'Les expériences',
    experiencesHereNone: 'Aucune expérience n’est ouverte à la réservation pour l’instant.',
    seeAll: 'Voir toutes les expériences',
    results: 'expériences',
    backToIndex: 'Toutes les destinations',
    backToThemes: 'Tous les thèmes',
  },
  en: {
    destinationsTitle: 'Where to go in Morocco',
    destinationsIntro:
      'Nine starting cities, each with its vetted experiences and licensed operators.',
    themesTitle: 'What to do in Morocco',
    themesIntro: 'By what you came for, rather than by where you are.',
    empty: 'These pages are being written.',
    experiencesHere: 'Experiences',
    experiencesHereNone: 'Nothing is open for booking here just now.',
    seeAll: 'See all experiences',
    results: 'experiences',
    backToIndex: 'All destinations',
    backToThemes: 'All themes',
  },
  es: {
    destinationsTitle: 'Dónde ir en Marruecos',
    destinationsIntro:
      'Nueve ciudades de partida, cada una con sus experiencias verificadas y operadores autorizados.',
    themesTitle: 'Qué hacer en Marruecos',
    themesIntro: 'Por lo que ha venido a buscar, más que por dónde está.',
    empty: 'Estas páginas se están redactando.',
    experiencesHere: 'Experiencias',
    experiencesHereNone: 'Ahora mismo no hay nada abierto a reserva aquí.',
    seeAll: 'Ver todas las experiencias',
    results: 'experiencias',
    backToIndex: 'Todos los destinos',
    backToThemes: 'Todos los temas',
  },
};
