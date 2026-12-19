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
 * The customer service channels (module 9 of the functional specification).
 *
 * Read from the environment and never defaulted. A support promise printed with
 * a placeholder behind it is worse than no promise: the reader acts on it, gets
 * nowhere, and the one channel that was supposed to rescue a booking has cost
 * the trust instead. Everything that offers these — the guarantee strip, the
 * contact page, the footer — checks for them first and simply does not appear
 * when they are unset.
 *
 * `NEXT_PUBLIC_` because the pages that render them are statically generated:
 * a server-only variable would be undefined at build time and the channels
 * would silently vanish from the built HTML.
 */
export const support = {
  /** International format, digits only — what wa.me expects after the slash. */
  whatsapp: process.env['NEXT_PUBLIC_SUPPORT_WHATSAPP']?.replace(/[^\d]/g, '') || null,
  /** Printed as written, so it can be dialled by eye as well as tapped. */
  phone: process.env['NEXT_PUBLIC_SUPPORT_PHONE'] || null,
  email: process.env['NEXT_PUBLIC_SUPPORT_EMAIL'] || null,
} as const;

/** True when at least one channel is configured, so a contact page is worth serving. */
export const hasSupport = Boolean(support.whatsapp || support.phone || support.email);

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
    heroCity: 'Tout ce qui part aujourd’hui à {city}.',
    allCities: 'Toutes les villes',
    guidesTitle: 'Nos guides de destination',

    uspCancelTitle: 'Annulation gratuite',
    uspCancelBody: 'Jusqu’à 24 h avant le départ',
    uspPriceTitle: 'Prix affiché, prix payé',
    uspPriceBody: 'Aucun frais ajouté, en dirhams',
    uspVerifiedTitle: 'Opérateurs vérifiés',
    uspVerifiedBody: 'Registre, assurance, licence',
    uspAccountTitle: 'Sans création de compte',
    uspAccountBody: 'Un courriel suffit',
    uspTitle: 'Ce qui est garanti à chaque réservation',
    uspSeatTitle: 'Place confirmée sur-le-champ',
    uspSeatBody: 'La place est prise à la réservation',
    uspSupportTitle: 'Une vraie personne, 7j/7',
    uspSupportBody: 'WhatsApp, urgences 24h/24',

    whenMorning: 'départs avant midi',
    whenAfternoon: 'départs après midi',
    whenTomorrow: 'réservez ce soir, partez demain',

    activityLine: '{n} réservations confirmées ces sept derniers jours.',

    hotelBandTitle: 'Vous tenez un hébergement ?',
    hotelBandBody:
      'Réservez pour vos clients au comptoir, en moins d’une minute, et touchez une commission déclarée sur chaque réservation.',
    hotelBandCta: 'Voir l’offre hébergements',

    contactTitle: 'Nous joindre',
    contactLead: 'Une question avant de réserver, un imprévu le jour même : quelqu’un répond.',
    contactWhatsapp: 'WhatsApp, 7j/7',
    contactPhone: 'Numéro d’urgence, 24h/24',
    contactEmail: 'Courriel',
    contactHours: 'Le jour d’une prestation, appelez plutôt que d’écrire.',
    contactNone: 'Les canaux d’assistance ne sont pas encore ouverts.',
    navContact: 'Nous joindre',

    howEyebrow: 'Comment ça marche',
    howTitle: 'Du choix au départ, sans surprise',
    howLead:
      'Pas de compte à créer, pas de frais ajoutés à la dernière étape, et un bon qui fonctionne même sans réseau.',
    how1Title: 'Choisissez',
    how1Body:
      'Des expériences vérifiées une par une, avec l’heure du prochain départ affichée dès la liste — pas seulement une activité, un départ.',
    how2Title: 'Réservez',
    how2Body:
      'Sans créer de compte. Votre place est retenue le temps du paiement, et le prix affiché est celui que vous réglez.',
    how3Title: 'Vivez-la',
    how3Body:
      'Votre bon arrive par courriel et par WhatsApp. Il reste lisible hors ligne, et porte un code à six chiffres quand l’écran refuse.',
    howCta: 'Explorer les expériences',
    faqTitle: 'Questions fréquentes',
    faq1Q: 'Dois-je créer un compte pour réserver ?',
    faq1A:
      'Non. Une adresse de courriel suffit : elle sert à vous envoyer le bon d’échange et à retrouver votre réservation.',
    faq2Q: 'Comment puis-je payer ?',
    faq2A:
      'Par carte internationale ou marocaine, et par portefeuille électronique marocain. Le paiement se fait en dirhams, au prix affiché.',
    faq3Q: 'Puis-je annuler ?',
    faq3A:
      'Oui, en autonomie, gratuitement jusqu’à 24 heures avant le départ pour la plupart des expériences. Le délai exact est écrit sur chaque fiche et rappelé avant le paiement.',
    faq4Q: 'Que se passe-t-il si je n’ai pas de réseau au point de rendez-vous ?',
    faq4A:
      'Le bon d’échange reste lisible hors ligne une fois ouvert, et il porte un code à six chiffres qui se lit à voix haute quand l’écran ou le scanner refusent.',
    faq5Q: 'Qui sont les opérateurs ?',
    faq5A:
      'Des entreprises et coopératives marocaines vérifiées avant la mise en vente : registre du commerce, assurance responsabilité civile professionnelle, et licence de guide quand elle est exigée. Un document qui expire retire l’expérience de la vente le jour même.',
    faq6Q: 'Le prix affiché est-il le prix final ?',
    faq6A:
      'Oui. Aucun frais de service n’est ajouté à l’étape du paiement. Le devis affiche le détail avant que vous ne confirmiez.',

    hotelsTitle: 'Aslivo pour les hébergements',
    hotelsLead:
      'Au Maroc, une grande partie des activités se décide au comptoir, à l’arrivée. Ce comptoir, c’est le vôtre.',
    hotels1Title: 'Réservez pour votre client en moins d’une minute',
    hotels1Body:
      'Une page dédiée à votre établissement, les départs disponibles aujourd’hui et demain triés par distance, une fiche client courte, et le bon envoyé par WhatsApp. Accès par code personnel, sans compte à gérer.',
    hotels2Title: 'Une commission déclarée, versée à l’établissement',
    hotels2Body:
      'La part qui revient à l’hébergement est affichée en temps réel au moment de la réservation, et elle est versée à l’établissement — jamais au salarié. Cela met fin à l’arrangement en espèces au comptoir, et cela se déclare.',
    hotels3Title: 'Des prestataires vérifiés, une facture conforme',
    hotels3Body:
      'Chaque opérateur est contrôlé avant la mise en vente, et chaque réservation produit une trace horodatée. Qui vend, qui exécute et qui assure est écrit noir sur blanc.',
    hotelsCta: 'Nous joindre pour en parler',
    heroLead:
      'Des guides, des artisans et des coopératives d’ici. Prix affiché tout compris, place confirmée sur-le-champ, et un interlocuteur au bout du fil.',
    heroCta: 'Explorer les expériences',
    languageLabel: 'Langue',
    skipToContent: 'Aller au contenu principal',

    navExperiences: 'Expériences',
    navCities: 'Villes',
    navThemes: 'Thèmes',
    navOperators: 'Devenir partenaire',

    searchWhere: 'Où',
    searchWhereAny: 'Partout au Maroc',
    searchWhen: 'Quand',
    searchWho: 'Participants',
    searchSubmit: 'Chercher',
    /* Written out in the control, so the value reads as an answer to the label
       above it rather than as a bare digit. */
    paxOne: '{n} participant',
    paxMany: '{n} participants',
    chipAll: 'Tout',

    proofExperiences: 'expériences en vente',
    proofCities: 'villes de départ',
    proofFee: 'de frais de service, toujours',
    proofLine: '{n} expériences, {c} villes de départ. Prix affiché, prix payé.',
    departuresCount: 'départs',
    shelfPrev: 'Rayon précédent',
    shelfNext: 'Rayon suivant',
    countOf: '{n} sur {total}',
    accessible: 'Accessible',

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
    pickup: 'Transfert inclus',
    departsAt: 'Départ',
    shelfMorning: 'Ce matin',
    shelfAfternoon: 'Cet après-midi',
    shelfTomorrow: 'Demain',
    shelfLead: 'Départs classés par heure, pas par thème.',
    moreTitle: 'Le reste du catalogue',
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
    footerFindBooking: 'Retrouver ma réservation',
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
    heroCity: 'Everything leaving today from {city}.',
    allCities: 'All cities',
    guidesTitle: 'Our destination guides',

    uspCancelTitle: 'Free cancellation',
    uspCancelBody: 'Up to 24 h before departure',
    uspPriceTitle: 'The price shown is the price paid',
    uspPriceBody: 'Nothing added, in dirhams',
    uspVerifiedTitle: 'Operators we check',
    uspVerifiedBody: 'Register, cover, licence',
    uspAccountTitle: 'No account needed',
    uspAccountBody: 'An email address is enough',
    uspTitle: 'What every booking comes with',
    uspSeatTitle: 'Your seat, confirmed at once',
    uspSeatBody: 'Taken as you book, not later',
    uspSupportTitle: 'A real person, seven days a week',
    uspSupportBody: 'WhatsApp, 24-hour emergencies',

    whenMorning: 'departures before noon',
    whenAfternoon: 'departures after noon',
    whenTomorrow: 'book tonight, leave tomorrow',

    activityLine: '{n} bookings confirmed over the last seven days.',

    hotelBandTitle: 'Do you run a guesthouse or a hotel?',
    hotelBandBody:
      'Book for your guests at the desk in under a minute, and earn a declared commission on every booking.',
    hotelBandCta: 'See the offer for accommodation',

    contactTitle: 'Contact us',
    contactLead: 'A question before booking, something unexpected on the day: someone answers.',
    contactWhatsapp: 'WhatsApp, seven days a week',
    contactPhone: 'Emergency line, 24 hours',
    contactEmail: 'Email',
    contactHours: 'On the day of an experience, call rather than write.',
    contactNone: 'The support channels are not open yet.',
    navContact: 'Contact',

    howEyebrow: 'How it works',
    howTitle: 'From choosing to leaving, with no surprises',
    howLead:
      'No account to create, nothing added at the last step, and a voucher that works with no signal.',
    how1Title: 'Choose',
    how1Body:
      'Experiences checked one by one, with the next departure time on the tile — not an activity, a departure.',
    how2Title: 'Book',
    how2Body:
      'Without creating an account. Your seat is held while you pay, and the price shown is the price you settle.',
    how3Title: 'Go',
    how3Body:
      'Your voucher arrives by email and WhatsApp. It stays readable offline, and carries a six-digit code for when the screen will not.',
    howCta: 'Browse the experiences',
    faqTitle: 'Common questions',
    faq1Q: 'Do I need an account to book?',
    faq1A:
      'No. An email address is enough: it is what your voucher is sent to and what your booking is found by.',
    faq2Q: 'How can I pay?',
    faq2A:
      'By international or Moroccan card, and by Moroccan e-wallet. Payment is taken in dirhams, at the price shown.',
    faq3Q: 'Can I cancel?',
    faq3A:
      'Yes, on your own, free of charge up to 24 hours before departure on most experiences. The exact window is written on each listing and repeated before payment.',
    faq4Q: 'What if I have no signal at the meeting point?',
    faq4A:
      'The voucher stays readable offline once opened, and it carries a six-digit code that can be read aloud when the screen or the scanner will not cooperate.',
    faq5Q: 'Who are the operators?',
    faq5A:
      'Moroccan businesses and cooperatives checked before they go on sale: trade register, professional civil liability cover, and a guide licence where the law requires one. A document that lapses takes the experience off sale the same day.',
    faq6Q: 'Is the price shown the final price?',
    faq6A:
      'Yes. No service fee is added at the payment step. The quote shows the breakdown before you confirm.',

    hotelsTitle: 'Aslivo for accommodation',
    hotelsLead:
      'In Morocco a great many activities are decided at the front desk, on arrival. That desk is yours.',
    hotels1Title: 'Book for your guest in under a minute',
    hotels1Body:
      'A page of your own, departures available today and tomorrow sorted by distance, a short guest form, and the voucher sent over WhatsApp. Access by personal code, with no account to administer.',
    hotels2Title: 'A declared commission, paid to the establishment',
    hotels2Body:
      'The share owed to the property is shown live as the booking is made, and it is paid to the establishment — never to the member of staff. That ends the cash arrangement at the desk, and it can be declared.',
    hotels3Title: 'Checked providers, a compliant invoice',
    hotels3Body:
      'Every operator is vetted before going on sale, and every booking leaves a timestamped trace. Who sells, who runs it and who insures it is written down.',
    hotelsCta: 'Get in touch about it',
    heroLead:
      'Local guides, craftspeople and cooperatives. One all-in price, your seat confirmed on the spot, and a person to call.',
    heroCta: 'Browse experiences',
    languageLabel: 'Language',
    skipToContent: 'Skip to main content',

    navExperiences: 'Experiences',
    navCities: 'Cities',
    navThemes: 'Themes',
    navOperators: 'Become a partner',

    searchWhere: 'Where',
    searchWhereAny: 'Anywhere in Morocco',
    searchWhen: 'When',
    searchWho: 'Participants',
    searchSubmit: 'Search',
    paxOne: '{n} participant',
    paxMany: '{n} participants',
    chipAll: 'All',

    proofExperiences: 'experiences on sale',
    proofCities: 'departure cities',
    proofFee: 'service fee, always',
    proofLine: '{n} experiences, {c} departure cities. The price shown is the price paid.',
    departuresCount: 'departures',
    shelfPrev: 'Previous cards',
    shelfNext: 'Next cards',
    countOf: '{n} of {total}',
    accessible: 'Accessible',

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
    pickup: 'Hotel pickup included',
    departsAt: 'Departs',
    shelfMorning: 'This morning',
    shelfAfternoon: 'This afternoon',
    shelfTomorrow: 'Tomorrow',
    shelfLead: 'Departures grouped by hour, not by theme.',
    moreTitle: 'The rest of the catalogue',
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
    footerFindBooking: 'Find my booking',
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
    heroCity: 'Todo lo que sale hoy desde {city}.',
    allCities: 'Todas las ciudades',
    guidesTitle: 'Nuestras guías de destino',

    uspCancelTitle: 'Cancelación gratuita',
    uspCancelBody: 'Hasta 24 h antes de la salida',
    uspPriceTitle: 'El precio mostrado es el que se paga',
    uspPriceBody: 'Sin añadidos, en dírhams',
    uspVerifiedTitle: 'Operadores verificados',
    uspVerifiedBody: 'Registro, seguro, licencia',
    uspAccountTitle: 'Sin crear una cuenta',
    uspAccountBody: 'Basta un correo electrónico',
    uspTitle: 'Lo que incluye cada reserva',
    uspSeatTitle: 'Plaza confirmada al instante',
    uspSeatBody: 'Se descuenta al reservar',
    uspSupportTitle: 'Una persona de verdad, 7 días',
    uspSupportBody: 'WhatsApp, urgencias 24 h',

    whenMorning: 'salidas antes del mediodía',
    whenAfternoon: 'salidas después del mediodía',
    whenTomorrow: 'reserve esta noche, salga mañana',

    activityLine: '{n} reservas confirmadas en los últimos siete días.',

    hotelBandTitle: '¿Gestiona un alojamiento?',
    hotelBandBody:
      'Reserve para sus clientes en el mostrador en menos de un minuto y cobre una comisión declarada por cada reserva.',
    hotelBandCta: 'Ver la oferta para alojamientos',

    contactTitle: 'Contacto',
    contactLead: 'Una duda antes de reservar, un imprevisto el mismo día: alguien responde.',
    contactWhatsapp: 'WhatsApp, 7 días',
    contactPhone: 'Número de urgencia, 24 h',
    contactEmail: 'Correo electrónico',
    contactHours: 'El día de la actividad, llame en lugar de escribir.',
    contactNone: 'Los canales de asistencia aún no están abiertos.',
    navContact: 'Contacto',

    howEyebrow: 'Cómo funciona',
    howTitle: 'De la elección a la salida, sin sorpresas',
    howLead:
      'Sin cuenta que crear, sin añadidos en el último paso, y un bono que funciona sin cobertura.',
    how1Title: 'Elija',
    how1Body:
      'Experiencias verificadas una a una, con la hora de la próxima salida ya en la lista: no una actividad, una salida.',
    how2Title: 'Reserve',
    how2Body:
      'Sin crear una cuenta. Su plaza queda retenida mientras paga, y el precio mostrado es el que abona.',
    how3Title: 'Vívala',
    how3Body:
      'Su bono llega por correo y por WhatsApp. Sigue siendo legible sin conexión y lleva un código de seis cifras para cuando la pantalla falla.',
    howCta: 'Ver las experiencias',
    faqTitle: 'Preguntas frecuentes',
    faq1Q: '¿Hace falta crear una cuenta para reservar?',
    faq1A:
      'No. Basta un correo electrónico: es a donde se envía el bono y con lo que se localiza su reserva.',
    faq2Q: '¿Cómo puedo pagar?',
    faq2A:
      'Con tarjeta internacional o marroquí, y con monedero electrónico marroquí. El cobro se hace en dírhams, al precio indicado.',
    faq3Q: '¿Puedo cancelar?',
    faq3A:
      'Sí, por su cuenta y gratis hasta 24 horas antes de la salida en la mayoría de las experiencias. El plazo exacto figura en cada ficha y se recuerda antes del pago.',
    faq4Q: '¿Y si no tengo cobertura en el punto de encuentro?',
    faq4A:
      'El bono sigue siendo legible sin conexión una vez abierto, y lleva un código de seis cifras que se puede decir en voz alta cuando la pantalla o el escáner fallan.',
    faq5Q: '¿Quiénes son los operadores?',
    faq5A:
      'Empresas y cooperativas marroquíes verificadas antes de publicarse: registro mercantil, seguro de responsabilidad civil profesional y licencia de guía cuando se exige. Un documento caducado retira la experiencia de la venta ese mismo día.',
    faq6Q: '¿El precio mostrado es el precio final?',
    faq6A:
      'Sí. No se añade ninguna comisión de servicio al pagar. El presupuesto muestra el desglose antes de que confirme.',

    hotelsTitle: 'Aslivo para alojamientos',
    hotelsLead:
      'En Marruecos buena parte de las actividades se decide en el mostrador, al llegar. Ese mostrador es el suyo.',
    hotels1Title: 'Reserve para su cliente en menos de un minuto',
    hotels1Body:
      'Una página propia, las salidas disponibles hoy y mañana ordenadas por distancia, una ficha breve del cliente y el bono enviado por WhatsApp. Acceso con código personal, sin cuentas que administrar.',
    hotels2Title: 'Una comisión declarada, pagada al establecimiento',
    hotels2Body:
      'La parte que corresponde al alojamiento se muestra en tiempo real al reservar y se abona al establecimiento, nunca al empleado. Eso pone fin al acuerdo en efectivo en el mostrador, y se puede declarar.',
    hotels3Title: 'Proveedores verificados, factura conforme',
    hotels3Body:
      'Cada operador se controla antes de publicarse y cada reserva deja un rastro con fecha y hora. Quién vende, quién ejecuta y quién asegura queda por escrito.',
    hotelsCta: 'Escríbanos para hablarlo',
    heroLead:
      'Guías, artesanos y cooperativas de aquí. Precio final desde el principio, plaza confirmada al instante y alguien al teléfono.',
    heroCta: 'Ver experiencias',
    languageLabel: 'Idioma',
    skipToContent: 'Saltar al contenido principal',

    navExperiences: 'Experiencias',
    navCities: 'Ciudades',
    navThemes: 'Temas',
    navOperators: 'Ser colaborador',

    searchWhere: 'Dónde',
    searchWhereAny: 'Todo Marruecos',
    searchWhen: 'Cuándo',
    searchWho: 'Participantes',
    searchSubmit: 'Buscar',
    paxOne: '{n} participante',
    paxMany: '{n} participantes',
    chipAll: 'Todo',

    proofExperiences: 'experiencias a la venta',
    proofCities: 'ciudades de salida',
    proofFee: 'de gastos de gestión, siempre',
    proofLine: '{n} experiencias, {c} ciudades de salida. El precio mostrado es el que se paga.',
    departuresCount: 'salidas',
    shelfPrev: 'Tarjetas anteriores',
    shelfNext: 'Tarjetas siguientes',
    countOf: '{n} de {total}',
    accessible: 'Accesible',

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
    pickup: 'Traslado incluido',
    departsAt: 'Salida',
    shelfMorning: 'Esta mañana',
    shelfAfternoon: 'Esta tarde',
    shelfTomorrow: 'Mañana',
    shelfLead: 'Salidas agrupadas por hora, no por tema.',
    moreTitle: 'El resto del catálogo',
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
    footerFindBooking: 'Recuperar mi reserva',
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
  'Agafay',
  'Imlil',
  'Safi',
  'Taghazout',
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
  Agafay: [-8.236, 31.493],
  Imlil: [-7.918, 31.136],
  Safi: [-9.237, 32.303],
  Taghazout: [-9.711, 30.544],
};

/**
 * Where to open a map scoped to one city, falling back to Marrakech.
 *
 * The fallback is not a default so much as a refusal to open a map on the null
 * island: a city the catalogue does not publish a page for still has to put the
 * viewport somewhere, and the busiest city in the catalogue is the least wrong
 * answer.
 */
export function cityCenter(city: string | undefined): [number, number] {
  if (city && Object.prototype.hasOwnProperty.call(CITY_COORDS, city)) {
    return CITY_COORDS[city as keyof typeof CITY_COORDS];
  }

  return CITY_COORDS.Marrakech;
}
