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
 * Each language named in itself.
 *
 * "Spanish" in a French list is useless to the person who needs it — they are
 * looking for the word they recognise. Paired with `lang` on the link so a
 * screen reader pronounces each with its own phonetics rather than reading
 * "Español" as French (WCAG 3.1.2).
 */
export const ENDONYMS: Record<TravellerLocale, string> = {
  fr: 'Français',
  en: 'English',
  es: 'Español',
};

/** Two letters for the header, where the full endonym would not fit. */
export const LOCALE_SHORT: Record<TravellerLocale, string> = {
  fr: 'FR',
  en: 'EN',
  es: 'ES',
};

/**
 * Copy that must exist in every served locale.
 *
 * Typed as a total record over `TravellerLocale`, so adding a locale to the
 * platform fails to compile until its copy exists. A partial map would ship a
 * Spanish page rendering `undefined`, which is worse than not serving Spanish
 * at all — it looks deliberate.
 *
 * Written natively in each language, never machine-translated. An automatic
 * translation on an indexed page costs ranking and credibility with a native
 * reader, and the Spanish market arrives through the north — Tanger, Tétouan,
 * Chefchaouen — where a competitor listing in Spanish outranks a better
 * experience listed only in French (EF-323).
 */
export const messages: Record<TravellerLocale, Record<string, string>> = {
  fr: {
    tagline: 'Les vraies expériences du Maroc, à leur juste prix.',
    heroTitle: 'Le Maroc, par ceux qui y vivent',
    heroLead:
      'Des guides, des artisans et des coopératives d’ici. Prix affiché tout compris, place confirmée sur-le-champ, et un interlocuteur au bout du fil.',
    heroCta: 'Explorer les expériences',
    languageLabel: 'Langue',
    skipToContent: 'Aller au contenu principal',

    navExperiences: 'Expériences',
    navCities: 'Villes',
    navThemes: 'Thèmes',
    navOperators: 'Devenir partenaire',

    searchWhere: 'Où ?',
    searchWhereAny: 'Partout au Maroc',
    searchWho: 'Voyageurs',
    searchSubmit: 'Chercher',

    featuredTitle: 'À faire en ce moment',
    featuredLead: 'Des départs confirmés dans les prochains jours.',
    citiesTitle: 'Par ville',
    citiesLead: 'Neuf points de départ, du littoral aux dunes.',
    categoriesTitle: 'Par envie',
    seeAll: 'Tout voir',

    whyTitle: 'Pourquoi passer par nous',
    why1Title: 'Des opérateurs vérifiés',
    why1Body:
      'Registre du commerce, assurance en cours de validité, licence de guide quand elle est exigée. Un document qui expire retire l’annonce de la vente le jour même.',
    why2Title: 'Le prix que vous voyez',
    why2Body:
      'Tout compris, en dirhams, sans frais ajoutés à la dernière étape. Le devis affiche le détail avant que vous ne réserviez.',
    why3Title: 'Un bon qui marche sans réseau',
    why3Body:
      'Ouvert une fois, il reste lisible au point de rendez-vous. Et un code à six chiffres se lit à voix haute quand l’écran refuse.',

    emptyTitle: 'Aucune expérience ne correspond',
    emptyBody: 'Élargissez la recherche, ou revenez à la liste complète.',

    from: 'À partir de',
    perPerson: 'par personne',
    perGroup: 'par groupe',
    reviews: 'avis',
    noReviews: 'Pas encore d’avis',
    duration: 'Durée',
    languages: 'Langues',
    groupSize: 'Groupe',
    cancellation: 'Annulation',
    freeCancel: 'Annulation gratuite',
    seatsLeft: 'places restantes',
    lastSeats: 'Dernières places',
    book: 'Réserver',
    photoCredits: 'Photographies :',

    footerExplore: 'Explorer',
    footerCompany: 'Aslivo',
    footerHelp: 'Aide',
    footerPartners: 'Partenaires',
    footerAbout: 'À propos',
    footerContact: 'Contact',
    footerTerms: 'Conditions générales',
    footerPrivacy: 'Données personnelles',
    footerOperator: 'Espace opérateur',
    footerLegal: 'Tous droits réservés.',
    footerDemo:
      'Jeu de démonstration : opérateurs, textes et photographies servent aux essais et ne désignent aucune entreprise réelle.',
  },

  en: {
    tagline: 'Real Moroccan experiences, at a fair and stated price.',
    heroTitle: 'Morocco, by the people who live it',
    heroLead:
      'Local guides, craftspeople and cooperatives. One all-in price, your seat confirmed on the spot, and a person to call.',
    heroCta: 'Browse experiences',
    languageLabel: 'Language',
    skipToContent: 'Skip to main content',

    navExperiences: 'Experiences',
    navCities: 'Cities',
    navThemes: 'Themes',
    navOperators: 'Become a partner',

    searchWhere: 'Where?',
    searchWhereAny: 'Anywhere in Morocco',
    searchWho: 'Travellers',
    searchSubmit: 'Search',

    featuredTitle: 'Available right now',
    featuredLead: 'Departures confirmed over the coming days.',
    citiesTitle: 'By city',
    citiesLead: 'Nine starting points, from the coast to the dunes.',
    categoriesTitle: 'By mood',
    seeAll: 'See all',

    whyTitle: 'Why book here',
    why1Title: 'Operators we check',
    why1Body:
      'Trade register, insurance in force, guide licence where the law asks for one. A document that lapses takes the listing off sale the same day.',
    why2Title: 'The price you see',
    why2Body:
      'All-in, in dirhams, with nothing added at the last step. The quote shows the breakdown before you book.',
    why3Title: 'A voucher that works offline',
    why3Body:
      'Open it once and it stays readable at the meeting point. A six-digit code can be read aloud when the screen will not.',

    emptyTitle: 'Nothing matches that search',
    emptyBody: 'Widen it, or go back to the full list.',

    from: 'From',
    perPerson: 'per person',
    perGroup: 'per group',
    reviews: 'reviews',
    noReviews: 'No reviews yet',
    duration: 'Duration',
    languages: 'Languages',
    groupSize: 'Group',
    cancellation: 'Cancellation',
    freeCancel: 'Free cancellation',
    seatsLeft: 'seats left',
    lastSeats: 'Last seats',
    book: 'Book',
    photoCredits: 'Photographs:',

    footerExplore: 'Explore',
    footerCompany: 'Aslivo',
    footerHelp: 'Help',
    footerPartners: 'Partners',
    footerAbout: 'About',
    footerContact: 'Contact',
    footerTerms: 'Terms',
    footerPrivacy: 'Privacy',
    footerOperator: 'Operator area',
    footerLegal: 'All rights reserved.',
    footerDemo:
      'Demonstration data: operators, copy and photographs are for testing and name no real business.',
  },

  es: {
    tagline: 'Las verdaderas experiencias de Marruecos, a su precio justo.',
    heroTitle: 'Marruecos, por quienes lo viven',
    heroLead:
      'Guías, artesanos y cooperativas de aquí. Precio final desde el principio, plaza confirmada al instante y alguien al teléfono.',
    heroCta: 'Ver experiencias',
    languageLabel: 'Idioma',
    skipToContent: 'Saltar al contenido principal',

    navExperiences: 'Experiencias',
    navCities: 'Ciudades',
    navThemes: 'Temas',
    navOperators: 'Ser colaborador',

    searchWhere: '¿Dónde?',
    searchWhereAny: 'Todo Marruecos',
    searchWho: 'Viajeros',
    searchSubmit: 'Buscar',

    featuredTitle: 'Disponible ahora',
    featuredLead: 'Salidas confirmadas en los próximos días.',
    citiesTitle: 'Por ciudad',
    citiesLead: 'Nueve puntos de partida, de la costa a las dunas.',
    categoriesTitle: 'Por gustos',
    seeAll: 'Ver todo',

    whyTitle: 'Por qué reservar aquí',
    why1Title: 'Operadores verificados',
    why1Body:
      'Registro mercantil, seguro en vigor y licencia de guía cuando la ley la exige. Un documento caducado retira el anuncio ese mismo día.',
    why2Title: 'El precio que ve',
    why2Body:
      'Todo incluido, en dírhams, sin añadidos en el último paso. El presupuesto muestra el desglose antes de reservar.',
    why3Title: 'Un bono que funciona sin cobertura',
    why3Body:
      'Ábralo una vez y seguirá legible en el punto de encuentro. Y un código de seis cifras se dice en voz alta cuando la pantalla falla.',

    emptyTitle: 'No hay resultados',
    emptyBody: 'Amplíe la búsqueda o vuelva a la lista completa.',

    from: 'Desde',
    perPerson: 'por persona',
    perGroup: 'por grupo',
    reviews: 'opiniones',
    noReviews: 'Aún sin opiniones',
    duration: 'Duración',
    languages: 'Idiomas',
    groupSize: 'Grupo',
    cancellation: 'Cancelación',
    freeCancel: 'Cancelación gratuita',
    seatsLeft: 'plazas libres',
    lastSeats: 'Últimas plazas',
    book: 'Reservar',
    photoCredits: 'Fotografías:',

    footerExplore: 'Explorar',
    footerCompany: 'Aslivo',
    footerHelp: 'Ayuda',
    footerPartners: 'Colaboradores',
    footerAbout: 'Quiénes somos',
    footerContact: 'Contacto',
    footerTerms: 'Condiciones',
    footerPrivacy: 'Privacidad',
    footerOperator: 'Área de operadores',
    footerLegal: 'Todos los derechos reservados.',
    footerDemo:
      'Datos de demostración: operadores, textos y fotografías son de prueba y no designan ninguna empresa real.',
  },
};

/**
 * The cities the catalogue is organised around.
 *
 * A fixed list rather than whatever the database happens to hold: these are the
 * pages the SEO plan publishes and links, and a navigation that reshuffles as
 * inventory changes is a navigation search engines never learn.
 */
export const CITIES = [
  'Marrakech',
  'Fès',
  'Chefchaouen',
  'Merzouga',
  'Essaouira',
  'Agadir',
  'Ouarzazate',
  'Rabat',
  'Tanger',
] as const;

/**
 * Where each city sits, `[longitude, latitude]` — the order PostGIS and the
 * `/catalog/map` viewport both use. Only a default centre for the interactive
 * map (EF-146): the pins themselves come from each experience's own meeting
 * point, not from this table.
 */
export const CITY_COORDS: Record<(typeof CITIES)[number], [number, number]> = {
  Marrakech: [-7.9811, 31.6295],
  Fès: [-5.0003, 34.0331],
  Chefchaouen: [-5.2636, 35.1688],
  Merzouga: [-4.0134, 31.0997],
  Essaouira: [-9.7595, 31.5085],
  Agadir: [-9.5981, 30.4278],
  Ouarzazate: [-6.937, 30.9335],
  Rabat: [-6.8416, 34.0209],
  Tanger: [-5.834, 35.7595],
};
