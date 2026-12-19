/**
 * The demonstration catalogue.
 *
 * Twelve experiences across nine cities, with an operator behind each. Nothing
 * here names a real business: the legal names, ICE numbers and telephone
 * numbers are invented, and the footer says so on every page. A demonstration
 * that does not admit it is a demonstration that misleads.
 *
 * The copy is written natively in each language rather than translated from
 * the French. That is the platform's own rule (EF-323) and it is not a
 * formality: a machine-translated page reads like one to a native speaker, and
 * Spanish is the second source market — it arrives through Tanger, Tétouan and
 * Chefchaouen, where a competitor listing in Spanish outranks a better
 * experience listed only in French.
 *
 * `photoQuery` feeds a Wikimedia Commons search. The photographs are real,
 * freely licensed and credited; see `seed-demo.mjs`.
 */

/** Two hours in minutes, and so on — spelled out where it reads better. */
const H = 60;

export const OPERATORS = [
  {
    key: 'atlas-medina',
    legalName: 'Atlas Medina Tours SARL',
    tradeName: 'Atlas Medina',
    city: 'Marrakech',
    contactName: 'Youssef Belkacem',
    phone: '+212600000101',
    guide: { fullName: 'Youssef Belkacem', licenseNumber: 'GD-MRK-4471', category: 'CITY_CIRCUIT' },
  },
  {
    key: 'dar-zellij',
    legalName: 'Dar Zellij Ateliers',
    tradeName: 'Dar Zellij',
    city: 'Marrakech',
    contactName: 'Khadija Ait Ourir',
    phone: '+212600000102',
  },
  {
    key: 'erg-chebbi',
    legalName: 'Erg Chebbi Nomades SARL',
    tradeName: 'Erg Chebbi Nomades',
    city: 'Merzouga',
    contactName: 'Brahim Ould Salem',
    phone: '+212600000103',
  },
  {
    key: 'rif-bleu',
    legalName: 'Rif Bleu Excursions',
    tradeName: 'Rif Bleu',
    city: 'Chefchaouen',
    contactName: 'Salma Bennani',
    phone: '+212600000104',
  },
  {
    key: 'fes-artisans',
    legalName: 'Fès Artisans Coopérative',
    tradeName: 'Fès Artisans',
    city: 'Fès',
    contactName: 'Abdelilah Tazi',
    phone: '+212600000105',
    guide: { fullName: 'Abdelilah Tazi', licenseNumber: 'GD-FES-2210', category: 'CITY_CIRCUIT' },
  },
  {
    key: 'mogador-surf',
    legalName: 'Mogador Surf School',
    tradeName: 'Mogador Surf',
    city: 'Essaouira',
    contactName: 'Hamza Chraibi',
    phone: '+212600000106',
  },
  {
    key: 'souss-nature',
    legalName: 'Souss Nature Aventure',
    tradeName: 'Souss Nature',
    city: 'Agadir',
    contactName: 'Nadia Oufkir',
    phone: '+212600000107',
  },
  {
    key: 'ouarzazate-cine',
    legalName: 'Ouarzazate Ciné Tours SARL',
    tradeName: 'Ouarzazate Ciné',
    city: 'Ouarzazate',
    contactName: 'Rachid El Glaoui',
    phone: '+212600000108',
    guide: { fullName: 'Rachid El Glaoui', licenseNumber: 'GD-OZZ-8834', category: 'CITY_CIRCUIT' },
  },
  {
    key: 'oudayas',
    legalName: 'Oudayas Découverte',
    tradeName: 'Oudayas Découverte',
    city: 'Rabat',
    contactName: 'Meryem Alaoui',
    phone: '+212600000109',
    guide: { fullName: 'Meryem Alaoui', licenseNumber: 'GD-RBA-1907', category: 'CITY_CIRCUIT' },
  },
  {
    key: 'detroit',
    legalName: 'Détroit Excursions',
    tradeName: 'Détroit Excursions',
    city: 'Tanger',
    contactName: 'Omar Sebti',
    phone: '+212600000110',
  },
];

export const EXPERIENCES = [
  // ---------------------------------------------------------------- Marrakech
  {
    slug: 'marrakech-medina-au-lever-du-jour',
    operator: 'atlas-medina',
    category: 'culture-et-patrimoine',
    city: 'Marrakech',
    durationMinutes: 3 * H,
    minPax: 1,
    maxPax: 8,
    priceAdultCents: 32000,
    priceChildCents: 16000,
    difficulty: 'EASY',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: true,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 24,
    photoQuery: 'Marrakech medina souk',
    photoCategory: 'Medina of Marrakech',
    fr: {
      title: 'La médina de Marrakech au lever du jour',
      summary:
        'Les souks avant la foule, avec un guide qui y a grandi. Trois heures, du fondouk des teinturiers à la place encore vide.',
      description:
        'On part à sept heures, quand les charrettes livrent et que les boutiques ouvrent leurs volets. C’est la seule heure où l’on entend la médina plutôt que de la subir.\n\nLe parcours suit le travail : les teinturiers qui essorent la laine, le four à pain du quartier, les tourneurs sur bois du souk Seffarine. On s’arrête là où quelqu’un accepte d’expliquer ce qu’il fait, pas devant des vitrines. Retour à la place Jemaa el-Fna vers dix heures, avant que la chaleur ne s’installe.',
      highlights: [
        'Départ à 7 h, avant l’ouverture des boutiques à touristes',
        'Trois ateliers en activité, pas des démonstrations',
        'Guide national agréé, né dans la médina',
        'Groupe de huit personnes au maximum',
      ],
      included: [
        'Guide agréé francophone',
        'Thé et pain au four du quartier',
        'Prise en charge à l’hôtel',
      ],
      notIncluded: ['Achats dans les souks', 'Pourboires'],
      toBring: ['Chaussures fermées', 'Eau', 'Un peu de monnaie pour les ateliers'],
      meetingInstructions:
        'Prise en charge à votre riad si vous êtes dans la médina, sinon devant le café de France, place Jemaa el-Fna, à 6 h 50.',
    },
    en: {
      title: 'Marrakech medina at first light',
      summary:
        'The souks before the crowds, with a guide who grew up in them. Three hours, from the dyers’ courtyard to a square still empty.',
      description:
        'We start at seven, while the carts are still delivering and the shutters are going up. It is the one hour when you hear the medina rather than endure it.\n\nThe walk follows the work: dyers wringing out wool, the neighbourhood bread oven, the wood turners of Souk Seffarine. We stop where somebody is willing to explain what they are doing, not in front of display windows. Back at Jemaa el-Fna by ten, before the heat settles in.',
      highlights: [
        'Starts at 7am, before the tourist shops open',
        'Three working workshops, not demonstrations',
        'Licensed national guide, born in the medina',
        'Eight people maximum',
      ],
      included: [
        'Licensed English-speaking guide',
        'Mint tea and bread from the local oven',
        'Hotel pickup',
      ],
      notIncluded: ['Anything you buy in the souks', 'Tips'],
      toBring: ['Closed shoes', 'Water', 'Some change for the workshops'],
      meetingInstructions:
        'Pickup at your riad if you are inside the medina, otherwise in front of Café de France on Jemaa el-Fna at 6:50am.',
    },
    es: {
      title: 'La medina de Marrakech al amanecer',
      summary:
        'Los zocos antes del gentío, con un guía que creció allí. Tres horas, del patio de los tintoreros a la plaza aún vacía.',
      description:
        'Salimos a las siete, cuando los carros aún reparten y los comercios abren sus persianas. Es la única hora en que se escucha la medina en lugar de padecerla.\n\nEl recorrido sigue el trabajo: los tintoreros escurriendo la lana, el horno de pan del barrio, los torneros del zoco Seffarine. Paramos donde alguien acepta explicar lo que hace, no ante escaparates. Regreso a Yamaa el Fna hacia las diez, antes de que apriete el calor.',
      highlights: [
        'Salida a las 7 h, antes de que abran las tiendas para turistas',
        'Tres talleres en activo, no demostraciones',
        'Guía nacional acreditado, nacido en la medina',
        'Grupo de ocho personas como máximo',
      ],
      included: [
        'Guía acreditado de habla hispana',
        'Té y pan del horno del barrio',
        'Recogida en el hotel',
      ],
      notIncluded: ['Compras en los zocos', 'Propinas'],
      toBring: ['Calzado cerrado', 'Agua', 'Algo de efectivo para los talleres'],
      meetingInstructions:
        'Recogida en su riad si está dentro de la medina; si no, frente al Café de France, plaza Yamaa el Fna, a las 6:50.',
    },
  },

  {
    slug: 'marrakech-atelier-tajine-en-famille',
    operator: 'dar-zellij',
    category: 'gastronomie-et-ateliers',
    city: 'Marrakech',
    durationMinutes: 4 * H,
    minPax: 2,
    maxPax: 10,
    priceAdultCents: 45000,
    priceChildCents: 22500,
    difficulty: 'EASY',
    languages: ['fr', 'en'],
    requiresGuideLicense: false,
    wheelchairAccess: true,
    hotelPickup: false,
    cancellationHours: 48,
    photoQuery: 'Moroccan tagine cooking',
    photoCategory: 'Tajines',
    fr: {
      title: 'Atelier tajine dans une maison de famille',
      summary:
        'Le marché, puis la cuisine de Khadija. On repart avec le tour de main, pas avec une fiche recette.',
      description:
        'On commence au marché de Bab Doukkala, où l’on choisit les légumes et où Khadija explique comment on reconnaît un bon smen et pourquoi le safran vendu au coin de la rue n’en est pas.\n\nEnsuite on cuisine, chez elle, sur un vrai feu de charbon. Deux tajines, une salade de saison, du pain. Le déjeuner, c’est ce que vous avez fait — et il y a toujours trop, c’est le principe.',
      highlights: [
        'Courses au marché de quartier, pas dans une boutique',
        'Cuisson au charbon, pas à la plaque électrique',
        'Dix personnes au maximum, autour d’une seule table',
        'Adapté aux enfants dès six ans',
      ],
      included: ['Tous les ingrédients', 'Le déjeuner', 'Tablier et recettes imprimées'],
      notIncluded: ['Transport jusqu’à la maison', 'Boissons alcoolisées'],
      toBring: ['De l’appétit', 'Un sac pour les restes'],
      meetingInstructions:
        'Rendez-vous à 9 h devant Bab Doukkala, côté fontaine. La maison est à huit minutes à pied.',
    },
    en: {
      title: 'Tagine workshop in a family home',
      summary:
        'The market, then Khadija’s kitchen. You leave with the technique, not with a printed recipe.',
      description:
        'We start at Bab Doukkala market, choosing vegetables while Khadija explains how to tell good smen from bad, and why the saffron sold on the corner is not saffron.\n\nThen we cook, in her home, over a real charcoal fire. Two tagines, a seasonal salad, bread. Lunch is what you made — and there is always too much, which is the point.',
      highlights: [
        'Shopping in a neighbourhood market, not a boutique',
        'Cooked over charcoal, not an electric hob',
        'Ten people maximum, around one table',
        'Works for children from six',
      ],
      included: ['All ingredients', 'Lunch', 'Apron and printed recipes'],
      notIncluded: ['Transport to the house', 'Alcoholic drinks'],
      toBring: ['An appetite', 'A bag for the leftovers'],
      meetingInstructions:
        'Meet at 9am in front of Bab Doukkala, by the fountain. The house is an eight-minute walk.',
    },
    es: {
      title: 'Taller de tajine en una casa familiar',
      summary:
        'El mercado y luego la cocina de Jadiya. Se lleva la técnica, no una hoja de recetas.',
      description:
        'Empezamos en el mercado de Bab Doukkala, eligiendo verduras mientras Jadiya explica cómo se reconoce un buen smen y por qué el azafrán de la esquina no lo es.\n\nDespués cocinamos en su casa, sobre fuego de carbón de verdad. Dos tajines, una ensalada de temporada y pan. La comida es lo que usted ha hecho, y siempre sobra: de eso se trata.',
      highlights: [
        'Compra en un mercado de barrio, no en una tienda',
        'Cocción al carbón, no en placa eléctrica',
        'Diez personas como máximo, en una sola mesa',
        'Apto para niños desde los seis años',
      ],
      included: ['Todos los ingredientes', 'La comida', 'Delantal y recetas impresas'],
      notIncluded: ['Transporte hasta la casa', 'Bebidas alcohólicas'],
      toBring: ['Apetito', 'Una bolsa para las sobras'],
      meetingInstructions:
        'Cita a las 9 h frente a Bab Doukkala, junto a la fuente. La casa está a ocho minutos a pie.',
    },
  },

  // ----------------------------------------------------------------- Merzouga
  {
    slug: 'merzouga-nuit-au-campement-erg-chebbi',
    operator: 'erg-chebbi',
    category: 'desert-et-4x4',
    city: 'Merzouga',
    durationMinutes: 20 * H,
    minPax: 2,
    maxPax: 12,
    priceAdultCents: 95000,
    priceChildCents: 60000,
    difficulty: 'MODERATE',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: false,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 72,
    photoQuery: 'Erg Chebbi dunes Merzouga',
    photoCategory: 'Erg Chebbi',
    fr: {
      title: 'Nuit au campement, dunes de l’Erg Chebbi',
      summary:
        'Dromadaire au coucher du soleil, dîner sous la tente, et le silence. Retour le lendemain après le lever du jour.',
      description:
        'Départ de Merzouga en fin d’après-midi, une heure et demie de dromadaire jusqu’au campement, au creux des grandes dunes. Le coucher du soleil se regarde depuis la crête, à dix minutes de marche.\n\nLe dîner est préparé sur place : harira, tajine, pain cuit dans le sable. Ensuite il y a les tambours, et ensuite il n’y a plus rien — c’est le meilleur moment. Tentes individuelles avec de vrais lits. Réveil avant l’aube pour ceux qui veulent voir le soleil se lever depuis la dune.',
      highlights: [
        'Campement à l’écart, hors du couloir des grands groupes',
        'Tentes individuelles, lits et draps, sanitaires propres',
        'Dîner cuisiné sur place par la famille',
        'Retour en dromadaire ou en 4×4, au choix',
      ],
      included: [
        'Dromadaire aller-retour',
        'Dîner et petit-déjeuner',
        'Nuit sous tente privative',
        'Transfert depuis votre hôtel de Merzouga',
      ],
      notIncluded: ['Boissons hors thé et eau', 'Sandboard (100 MAD sur place)'],
      toBring: [
        'Une polaire — les nuits sont froides',
        'Lampe frontale',
        'Lunettes de soleil et foulard',
      ],
      meetingInstructions:
        'Prise en charge à votre hôtel de Merzouga ou Hassilabied à 16 h 30 en été, 15 h 30 en hiver.',
    },
    en: {
      title: 'A night in camp, Erg Chebbi dunes',
      summary:
        'Camel at sunset, dinner under canvas, and the silence. Back the next morning after sunrise.',
      description:
        'We leave Merzouga in the late afternoon, an hour and a half by camel to the camp, tucked in among the big dunes. Sunset is watched from the ridge, ten minutes on foot.\n\nDinner is cooked on site: harira, tagine, bread baked in the sand. Then there are the drums, and then there is nothing at all — which is the best part. Private tents with real beds. An early call for anyone who wants the sunrise from the dune.',
      highlights: [
        'Camp set apart, off the coach-party corridor',
        'Private tents, real beds and linen, clean washrooms',
        'Dinner cooked on site by the family',
        'Return by camel or 4×4, your choice',
      ],
      included: [
        'Camel both ways',
        'Dinner and breakfast',
        'Night in a private tent',
        'Transfer from your Merzouga hotel',
      ],
      notIncluded: ['Drinks other than tea and water', 'Sandboard (100 MAD on site)'],
      toBring: ['A fleece — the nights are cold', 'Head torch', 'Sunglasses and a scarf'],
      meetingInstructions:
        'Pickup from your hotel in Merzouga or Hassilabied at 4:30pm in summer, 3:30pm in winter.',
    },
    es: {
      title: 'Noche en el campamento, dunas de Erg Chebbi',
      summary:
        'Dromedario al atardecer, cena bajo la jaima y el silencio. Regreso al día siguiente tras el amanecer.',
      description:
        'Salimos de Merzouga a última hora de la tarde, hora y media en dromedario hasta el campamento, entre las grandes dunas. La puesta de sol se ve desde la cresta, a diez minutos a pie.\n\nLa cena se cocina allí mismo: harira, tajine y pan hecho en la arena. Después vienen los tambores, y después no queda nada: ese es el mejor momento. Jaimas individuales con camas de verdad. Quien quiera ver salir el sol desde la duna, se levanta antes del alba.',
      highlights: [
        'Campamento apartado, fuera del circuito de los grupos grandes',
        'Jaimas individuales, camas y ropa de cama, aseos limpios',
        'Cena preparada in situ por la familia',
        'Vuelta en dromedario o en 4×4, a elegir',
      ],
      included: [
        'Dromedario ida y vuelta',
        'Cena y desayuno',
        'Noche en jaima privada',
        'Traslado desde su hotel de Merzouga',
      ],
      notIncluded: ['Bebidas salvo té y agua', 'Sandboard (100 MAD in situ)'],
      toBring: [
        'Un forro polar: las noches son frías',
        'Linterna frontal',
        'Gafas de sol y pañuelo',
      ],
      meetingInstructions:
        'Recogida en su hotel de Merzouga o Hassilabied a las 16:30 en verano, 15:30 en invierno.',
    },
  },

  // -------------------------------------------------------------- Chefchaouen
  {
    slug: 'chefchaouen-la-ville-bleue-a-pied',
    operator: 'rif-bleu',
    category: 'culture-et-patrimoine',
    city: 'Chefchaouen',
    durationMinutes: 150,
    minPax: 1,
    maxPax: 10,
    priceAdultCents: 22000,
    priceChildCents: 11000,
    difficulty: 'EASY',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: false,
    wheelchairAccess: false,
    hotelPickup: false,
    cancellationHours: 24,
    photoQuery: 'Chefchaouen blue city',
    photoCategory: 'Medina of Chefchaouen',
    fr: {
      title: 'Chefchaouen, la ville bleue à pied',
      summary:
        'Deux heures et demie dans la médina, et la montée à la mosquée espagnole pour la vue au coucher du soleil.',
      description:
        'Pourquoi le bleu ? Les versions divergent, et Salma les donne toutes plutôt que de choisir celle qui plaît. On traverse la médina par les ruelles où l’on vit encore, on passe devant les lavoirs de Ras el-Maa, on s’arrête chez un tisserand.\n\nLa montée à la mosquée espagnole prend vingt minutes et se fait doucement. La ville vue de là, à l’heure où le bleu vire au violet, c’est la photo que tout le monde vient chercher — et elle est meilleure sans la foule de midi.',
      highlights: [
        'Les ruelles habitées, pas seulement les façades photogéniques',
        'Les lavoirs de Ras el-Maa, encore utilisés',
        'Montée à la mosquée espagnole au bon moment',
        'Départ en fin d’après-midi',
      ],
      included: ['Accompagnateur local', 'Thé à la menthe en cours de route'],
      notIncluded: ['Transport depuis Tanger', 'Repas'],
      toBring: ['Chaussures de marche', 'Une veste pour la montée'],
      meetingInstructions:
        'Place Outa el-Hammam, devant la kasbah, à 16 h 30. Cherchez le parasol bleu.',
    },
    en: {
      title: 'Chefchaouen, the blue city on foot',
      summary:
        'Two and a half hours through the medina, then up to the Spanish mosque for the view at sunset.',
      description:
        'Why blue? The accounts disagree, and Salma gives you all of them rather than picking the one that flatters. We cross the medina through lanes people still live in, past the Ras el-Maa washing places, and stop at a weaver’s.\n\nThe climb to the Spanish mosque takes twenty minutes at an easy pace. The town from up there, at the hour the blue turns violet, is the photograph everyone comes for — and it is better without the midday crowd.',
      highlights: [
        'Lived-in lanes, not only the photogenic walls',
        'The Ras el-Maa washing places, still in use',
        'Up to the Spanish mosque at the right hour',
        'Late-afternoon start',
      ],
      included: ['Local guide', 'Mint tea along the way'],
      notIncluded: ['Transport from Tangier', 'Meals'],
      toBring: ['Walking shoes', 'A jacket for the climb'],
      meetingInstructions:
        'Place Outa el-Hammam, in front of the kasbah, 4:30pm. Look for the blue parasol.',
    },
    es: {
      title: 'Chefchaouen, la ciudad azul a pie',
      summary:
        'Dos horas y media por la medina y subida a la mezquita española para ver la puesta de sol.',
      description:
        '¿Por qué azul? Las versiones no coinciden, y Salma las cuenta todas en vez de quedarse con la más agradecida. Cruzamos la medina por callejones donde aún se vive, pasamos por los lavaderos de Ras el-Maa y paramos en el taller de un tejedor.\n\nLa subida a la mezquita española lleva veinte minutos a paso tranquilo. El pueblo visto desde allí, cuando el azul se vuelve violeta, es la foto que todos vienen a buscar, y sale mejor sin el gentío del mediodía.',
      highlights: [
        'Callejones habitados, no solo fachadas fotogénicas',
        'Los lavaderos de Ras el-Maa, todavía en uso',
        'Subida a la mezquita española a la hora justa',
        'Salida a última hora de la tarde',
      ],
      included: ['Acompañante local', 'Té con menta por el camino'],
      notIncluded: ['Transporte desde Tánger', 'Comidas'],
      toBring: ['Calzado de marcha', 'Una chaqueta para la subida'],
      meetingInstructions:
        'Plaza Outa el-Hammam, frente a la kasbah, a las 16:30. Busque la sombrilla azul.',
    },
  },

  // ---------------------------------------------------------------------- Fès
  {
    slug: 'fes-tanneries-et-metiers-de-la-medina',
    operator: 'fes-artisans',
    category: 'artisanat-et-cooperatives',
    city: 'Fès',
    durationMinutes: 4 * H,
    minPax: 1,
    maxPax: 8,
    priceAdultCents: 38000,
    priceChildCents: 19000,
    difficulty: 'MODERATE',
    languages: ['fr', 'en'],
    requiresGuideLicense: true,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 24,
    photoQuery: 'Fes tannery Chouara',
    photoCategory: 'Chouara Tannery',
    fr: {
      title: 'Fès : tanneries et métiers de la médina',
      summary:
        'Chouara vue depuis la terrasse, puis les dinandiers, les tisserands et la mosaïque. Quatre heures, sans boutique imposée.',
      description:
        'Les tanneries de Chouara se regardent d’en haut, et l’odeur fait partie de la visite — on vous donne de la menthe, comme à tout le monde, et elle ne sert pas à grand-chose. Abdelilah explique le procédé, qui n’a pas changé depuis le onzième siècle, et ce qu’il coûte à ceux qui y travaillent.\n\nEnsuite la médina : la place Seffarine et le bruit des dinandiers, un atelier de zellige où l’on taille encore à la main, un tisserand. Aucun arrêt commercial n’est imposé — c’est la différence, et c’est écrit.',
      highlights: [
        'Terrasse sur les cuves de Chouara',
        'Aucun arrêt en boutique imposé',
        'Guide national agréé, huit personnes au maximum',
        'Atelier de zellige taillé à la main',
      ],
      included: ['Guide national agréé', 'Accès aux terrasses', 'Prise en charge à l’hôtel'],
      notIncluded: ['Déjeuner', 'Achats'],
      toBring: ['Chaussures fermées', 'Eau'],
      meetingInstructions: 'Prise en charge à votre riad, ou Bab Boujloud à 9 h.',
    },
    en: {
      title: 'Fez: tanneries and the medina’s trades',
      summary:
        'Chouara from the terrace, then coppersmiths, weavers and mosaic. Four hours, with no shopping stop imposed.',
      description:
        'The Chouara tanneries are seen from above, and the smell is part of it — you get the sprig of mint everyone gets, and it does very little. Abdelilah explains the process, unchanged since the eleventh century, and what it costs the people who do it.\n\nThen the medina: Seffarine square and the noise of the coppersmiths, a zellige workshop where the tiles are still cut by hand, a weaver. No shopping stop is imposed — that is the difference, and it is in writing.',
      highlights: [
        'Terrace over the Chouara pits',
        'No imposed shopping stops',
        'Licensed national guide, eight people maximum',
        'Zellige workshop, still cut by hand',
      ],
      included: ['Licensed national guide', 'Terrace access', 'Hotel pickup'],
      notIncluded: ['Lunch', 'Purchases'],
      toBring: ['Closed shoes', 'Water'],
      meetingInstructions: 'Pickup at your riad, or Bab Boujloud at 9am.',
    },
    es: {
      title: 'Fez: curtidurías y oficios de la medina',
      summary:
        'Chouara desde la terraza y después caldereros, tejedores y mosaico. Cuatro horas, sin parada comercial obligada.',
      description:
        'Las curtidurías de Chouara se ven desde arriba, y el olor forma parte de la visita: le darán menta, como a todo el mundo, y no sirve de gran cosa. Abdelilah explica el proceso, que no ha cambiado desde el siglo XI, y lo que cuesta a quienes trabajan allí.\n\nDespués la medina: la plaza Seffarine y el ruido de los caldereros, un taller de zellige donde aún se corta a mano, un tejedor. No se impone ninguna parada comercial: esa es la diferencia, y está por escrito.',
      highlights: [
        'Terraza sobre las cubas de Chouara',
        'Ninguna parada comercial obligada',
        'Guía nacional acreditado, ocho personas máximo',
        'Taller de zellige cortado a mano',
      ],
      included: ['Guía nacional acreditado', 'Acceso a las terrazas', 'Recogida en el hotel'],
      notIncluded: ['Comida', 'Compras'],
      toBring: ['Calzado cerrado', 'Agua'],
      meetingInstructions: 'Recogida en su riad, o Bab Boujloud a las 9 h.',
    },
  },

  // ---------------------------------------------------------------- Essaouira
  {
    slug: 'essaouira-premiere-vague-cours-de-surf',
    operator: 'mogador-surf',
    category: 'mer-et-sports-nautiques',
    city: 'Essaouira',
    durationMinutes: 3 * H,
    minPax: 1,
    maxPax: 8,
    priceAdultCents: 28000,
    priceChildCents: 22000,
    difficulty: 'MODERATE',
    languages: ['fr', 'en'],
    requiresGuideLicense: false,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 24,
    photoQuery: 'Essaouira beach surf',
    photoCategory: 'Surfing in Morocco',
    fr: {
      title: 'Essaouira : première vague, cours de surf',
      summary:
        'Trois heures sur la plage de Sidi Kaouki, deux moniteurs pour huit. Pour ceux qui n’ont jamais tenu une planche.',
      description:
        'Essaouira a du vent presque toute l’année, ce qui est une plaie pour le surf et une bénédiction pour apprendre : la houle y est régulière et les vagues de la plage nord cassent doucement, sur du sable.\n\nUne demi-heure à terre — sécurité, position, comment se relever — puis deux heures dans l’eau avec deux moniteurs pour huit personnes. La plupart des gens sont debout à la fin de la séance. Combinaison et planche fournies, taille enfant comprise.',
      highlights: [
        'Deux moniteurs pour huit élèves au maximum',
        'Plage de sable, vagues qui cassent doucement',
        'Combinaison intégrale fournie, toutes tailles',
        'À partir de huit ans',
      ],
      included: ['Combinaison et planche', 'Deux moniteurs diplômés', 'Transfert depuis Essaouira'],
      notIncluded: ['Photos', 'Rafraîchissements'],
      toBring: ['Maillot de bain', 'Serviette', 'Crème solaire résistante à l’eau'],
      meetingInstructions:
        'Prise en charge devant Bab Marrakech à 9 h 30. La plage est à vingt-cinq minutes.',
    },
    en: {
      title: 'Essaouira: your first wave, surf lesson',
      summary:
        'Three hours at Sidi Kaouki, two instructors to eight. For people who have never held a board.',
      description:
        'Essaouira is windy most of the year, which is a nuisance for surfing and a gift for learning: the swell is steady and the north-beach waves break gently, over sand.\n\nHalf an hour on the beach — safety, stance, how to get up — then two hours in the water with two instructors for eight people. Most people are standing by the end. Wetsuit and board included, children’s sizes too.',
      highlights: [
        'Two instructors to eight students maximum',
        'Sand beach, gently breaking waves',
        'Full wetsuit provided, every size',
        'From eight years old',
      ],
      included: ['Wetsuit and board', 'Two qualified instructors', 'Transfer from Essaouira'],
      notIncluded: ['Photos', 'Refreshments'],
      toBring: ['Swimwear', 'Towel', 'Water-resistant sunscreen'],
      meetingInstructions:
        'Pickup in front of Bab Marrakech at 9:30am. The beach is twenty-five minutes away.',
    },
    es: {
      title: 'Esauira: tu primera ola, clase de surf',
      summary:
        'Tres horas en Sidi Kaouki, dos monitores para ocho. Para quien nunca ha cogido una tabla.',
      description:
        'En Esauira hay viento casi todo el año, lo que fastidia al surf y va de maravilla para aprender: el oleaje es constante y las olas de la playa norte rompen suave, sobre arena.\n\nMedia hora en la playa —seguridad, postura, cómo levantarse— y luego dos horas en el agua con dos monitores para ocho personas. La mayoría acaba de pie. Traje de neopreno y tabla incluidos, también en tallas infantiles.',
      highlights: [
        'Dos monitores para ocho alumnos como máximo',
        'Playa de arena, olas que rompen suave',
        'Neopreno completo incluido, todas las tallas',
        'A partir de ocho años',
      ],
      included: ['Neopreno y tabla', 'Dos monitores titulados', 'Traslado desde Esauira'],
      notIncluded: ['Fotos', 'Refrescos'],
      toBring: ['Bañador', 'Toalla', 'Crema solar resistente al agua'],
      meetingInstructions:
        'Recogida frente a Bab Marrakech a las 9:30. La playa está a veinticinco minutos.',
    },
  },

  {
    slug: 'essaouira-port-remparts-et-poisson-grille',
    operator: 'mogador-surf',
    category: 'gastronomie-et-ateliers',
    city: 'Essaouira',
    durationMinutes: 2 * H,
    minPax: 2,
    maxPax: 12,
    priceAdultCents: 19000,
    priceChildCents: 9500,
    difficulty: 'EASY',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: false,
    wheelchairAccess: true,
    hotelPickup: false,
    cancellationHours: 12,
    photoQuery: 'Essaouira port fishing boats',
    photoCategory: 'Port of Essaouira',
    fr: {
      title: 'Essaouira : le port, les remparts, le poisson grillé',
      summary:
        'La criée, les barques bleues, les remparts portugais — et le déjeuner acheté sur l’étal puis grillé devant vous.',
      description:
        'Le port d’Essaouira travaille encore, et à onze heures on voit rentrer les barques. On regarde la criée, on comprend qui achète quoi, et on choisit son poisson sur l’étal.\n\nIl part directement au grill, à cinquante mètres. C’est la meilleure adresse de la ville et c’est aussi la moins chère : le prix, c’est celui du poisson. Ensuite on marche sur la Skala, les remparts face à l’Atlantique.',
      highlights: [
        'La criée du port à l’heure où elle a lieu',
        'Poisson choisi sur l’étal, grillé devant vous',
        'Les remparts de la Skala et les canons portugais',
        'Accessible en fauteuil sur tout le parcours',
      ],
      included: ['Accompagnateur', 'Le poisson et le pain'],
      notIncluded: ['Boissons', 'Crustacés au-delà du menu'],
      toBring: ['Un coupe-vent — il y a toujours du vent'],
      meetingInstructions: 'Devant la porte de la Marine, à 11 h.',
    },
    en: {
      title: 'Essaouira: the port, the ramparts, grilled fish',
      summary:
        'The auction, the blue boats, the Portuguese ramparts — and lunch bought off the stall and grilled in front of you.',
      description:
        'Essaouira’s port still works, and at eleven you watch the boats come in. We watch the auction, work out who is buying what, and pick a fish off the stall.\n\nIt goes straight to the grill, fifty metres away. It is the best food in town and also the cheapest: the price is the price of the fish. Then we walk the Skala, the ramparts facing the Atlantic.',
      highlights: [
        'The port auction at the hour it happens',
        'Fish chosen off the stall, grilled in front of you',
        'The Skala ramparts and the Portuguese cannon',
        'Step-free throughout',
      ],
      included: ['Guide', 'The fish and bread'],
      notIncluded: ['Drinks', 'Shellfish beyond the set menu'],
      toBring: ['A windbreaker — there is always wind'],
      meetingInstructions: 'In front of Porte de la Marine, 11am.',
    },
    es: {
      title: 'Esauira: el puerto, las murallas y el pescado a la brasa',
      summary:
        'La lonja, las barcas azules, las murallas portuguesas y la comida comprada en el puesto y asada delante de usted.',
      description:
        'El puerto de Esauira sigue trabajando, y a las once se ve entrar a las barcas. Miramos la lonja, entendemos quién compra qué y elegimos el pescado en el puesto.\n\nVa directo a la brasa, a cincuenta metros. Es lo mejor que se come en la ciudad y también lo más barato: el precio es el del pescado. Después paseamos por la Skala, las murallas frente al Atlántico.',
      highlights: [
        'La lonja del puerto a la hora en que ocurre',
        'Pescado elegido en el puesto y asado delante de usted',
        'Las murallas de la Skala y los cañones portugueses',
        'Accesible en silla de ruedas en todo el recorrido',
      ],
      included: ['Acompañante', 'El pescado y el pan'],
      notIncluded: ['Bebidas', 'Marisco fuera del menú'],
      toBring: ['Un cortavientos: siempre hay viento'],
      meetingInstructions: 'Frente a la Puerta de la Marina, a las 11 h.',
    },
  },

  // ------------------------------------------------------------------- Agadir
  {
    slug: 'agadir-vallee-du-paradis-et-cascades',
    operator: 'souss-nature',
    category: 'montagne-et-randonnee',
    city: 'Agadir',
    durationMinutes: 8 * H,
    minPax: 2,
    maxPax: 14,
    priceAdultCents: 42000,
    priceChildCents: 21000,
    difficulty: 'MODERATE',
    languages: ['fr', 'en'],
    requiresGuideLicense: false,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 24,
    photoQuery: 'Paradise Valley Morocco waterfall',
    photoCategory: 'Paradise Valley, Morocco',
    fr: {
      title: 'Vallée du Paradis : baignade et cascades',
      summary:
        'Une heure de route, deux heures de marche, et des vasques d’eau claire dans la roche. Journée complète depuis Agadir.',
      description:
        'La route qui monte vers Imouzzer traverse les gorges, et on s’arrête là où ça vaut la peine plutôt qu’aux points de vue fléchés. À partir du parking, deux heures de marche facile le long de l’oued, avec les pieds dans l’eau sur la fin.\n\nLes vasques sont profondes et l’eau est froide toute l’année. Déjeuner chez une famille, sur une terrasse au-dessus de la vallée : tajine, huile d’argan de la coopérative d’à côté, miel de thym.',
      highlights: [
        'Baignade dans les vasques naturelles',
        'Déjeuner chez l’habitant, pas au restaurant à cars',
        'Passage par une coopérative d’argan tenue par des femmes',
        'Marche facile, deux heures aller-retour',
      ],
      included: ['Transport en minibus climatisé', 'Guide de montagne', 'Déjeuner', 'Eau'],
      notIncluded: ['Boissons supplémentaires', 'Pourboires'],
      toBring: ['Maillot de bain', 'Chaussures qui peuvent être mouillées', 'Serviette'],
      meetingInstructions:
        'Prise en charge à votre hôtel d’Agadir ou Taghazout entre 8 h et 8 h 45.',
    },
    en: {
      title: 'Paradise Valley: pools and waterfalls',
      summary:
        'An hour’s drive, two hours’ walk, and clear pools cut into the rock. A full day out of Agadir.',
      description:
        'The road up towards Imouzzer runs through the gorges, and we stop where it is worth stopping rather than at the signposted viewpoints. From the car park it is two easy hours along the riverbed, ankle-deep towards the end.\n\nThe pools are deep and the water is cold all year. Lunch with a family, on a terrace above the valley: tagine, argan oil from the cooperative next door, thyme honey.',
      highlights: [
        'Swimming in the natural pools',
        'Lunch in a family home, not a coach restaurant',
        'A stop at a women-run argan cooperative',
        'Easy walking, two hours there and back',
      ],
      included: ['Air-conditioned minibus', 'Mountain guide', 'Lunch', 'Water'],
      notIncluded: ['Extra drinks', 'Tips'],
      toBring: ['Swimwear', 'Shoes that can get wet', 'Towel'],
      meetingInstructions: 'Pickup from your hotel in Agadir or Taghazout between 8 and 8:45am.',
    },
    es: {
      title: 'Valle del Paraíso: pozas y cascadas',
      summary:
        'Una hora de carretera, dos de marcha y pozas de agua clara en la roca. Día completo desde Agadir.',
      description:
        'La carretera que sube hacia Imouzzer atraviesa las gargantas, y paramos donde merece la pena, no en los miradores señalizados. Desde el aparcamiento son dos horas de marcha fácil junto al cauce, con los pies en el agua al final.\n\nLas pozas son profundas y el agua está fría todo el año. Comida en casa de una familia, en una terraza sobre el valle: tajine, aceite de argán de la cooperativa vecina y miel de tomillo.',
      highlights: [
        'Baño en las pozas naturales',
        'Comida en casa particular, no en restaurante de autobuses',
        'Parada en una cooperativa de argán dirigida por mujeres',
        'Marcha fácil, dos horas ida y vuelta',
      ],
      included: ['Minibús con aire acondicionado', 'Guía de montaña', 'Comida', 'Agua'],
      notIncluded: ['Bebidas adicionales', 'Propinas'],
      toBring: ['Bañador', 'Calzado que se pueda mojar', 'Toalla'],
      meetingInstructions: 'Recogida en su hotel de Agadir o Taghazout entre las 8:00 y las 8:45.',
    },
  },

  // --------------------------------------------------------------- Ouarzazate
  {
    slug: 'ait-ben-haddou-et-les-studios',
    operator: 'ouarzazate-cine',
    category: 'culture-et-patrimoine',
    city: 'Ouarzazate',
    durationMinutes: 6 * H,
    minPax: 1,
    maxPax: 12,
    priceAdultCents: 46000,
    priceChildCents: 23000,
    difficulty: 'EASY',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: true,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 24,
    photoQuery: 'Ait Benhaddou kasbah',
    photoCategory: 'Aït Benhaddou',
    fr: {
      title: 'Aït Ben Haddou et les studios de Ouarzazate',
      summary:
        'Le ksar classé, monté jusqu’au grenier fortifié, puis les décors de cinéma. Six heures, guide agréé.',
      description:
        'Aït Ben Haddou est inscrit à l’UNESCO depuis 1987 et sert de décor depuis bien plus longtemps. On traverse l’oued, on monte jusqu’à l’agadir en haut — vingt minutes, en montant doucement — et la vue sur la vallée justifie la montée.\n\nRachid a travaillé sur les tournages et raconte le métier vu d’en bas : les figurants, les décors qu’on reconstruit trois fois, ce qui est en pisé et ce qui est en polystyrène. Ensuite, visite des studios Atlas.',
      highlights: [
        'Montée jusqu’au grenier fortifié, vue sur toute la vallée',
        'Guide agréé qui a travaillé sur les tournages',
        'Studios Atlas, décors debout',
        'Déjeuner face au ksar',
      ],
      included: [
        'Transport 4×4 climatisé',
        'Guide national agréé',
        'Entrée aux studios',
        'Déjeuner',
      ],
      notIncluded: ['Boissons', 'Pourboires'],
      toBring: ['Chapeau', 'Chaussures de marche'],
      meetingInstructions: 'Prise en charge à votre hôtel de Ouarzazate à 8 h 30.',
    },
    en: {
      title: 'Aït Ben Haddou and the Ouarzazate studios',
      summary:
        'The listed ksar, climbed to the fortified granary, then the film sets. Six hours, licensed guide.',
      description:
        'Aït Ben Haddou has been UNESCO-listed since 1987 and a film set for much longer. We cross the riverbed and climb to the agadir at the top — twenty gentle minutes — and the view over the valley earns the climb.\n\nRachid has worked on the shoots and tells it from the bottom up: the extras, the sets rebuilt three times, what is rammed earth and what is polystyrene. Then the Atlas studios.',
      highlights: [
        'Up to the fortified granary, the whole valley below',
        'Licensed guide who has worked on the shoots',
        'Atlas studios, sets still standing',
        'Lunch facing the ksar',
      ],
      included: ['Air-conditioned 4×4', 'Licensed national guide', 'Studio entry', 'Lunch'],
      notIncluded: ['Drinks', 'Tips'],
      toBring: ['A hat', 'Walking shoes'],
      meetingInstructions: 'Pickup at your Ouarzazate hotel at 8:30am.',
    },
    es: {
      title: 'Ait Ben Haddou y los estudios de Uarzazate',
      summary:
        'El ksar declarado patrimonio, subida al granero fortificado y después los decorados de cine. Seis horas, guía acreditado.',
      description:
        'Ait Ben Haddou es Patrimonio de la Humanidad desde 1987 y decorado de cine desde mucho antes. Cruzamos el cauce y subimos al agadir de arriba —veinte minutos a paso tranquilo— y la vista del valle compensa la subida.\n\nRachid ha trabajado en los rodajes y lo cuenta desde abajo: los figurantes, los decorados que se levantan tres veces, qué es tapial y qué es poliestireno. Después, los estudios Atlas.',
      highlights: [
        'Subida al granero fortificado, con todo el valle debajo',
        'Guía acreditado que ha trabajado en los rodajes',
        'Estudios Atlas, con los decorados en pie',
        'Comida frente al ksar',
      ],
      included: [
        '4×4 con aire acondicionado',
        'Guía nacional acreditado',
        'Entrada a los estudios',
        'Comida',
      ],
      notIncluded: ['Bebidas', 'Propinas'],
      toBring: ['Sombrero', 'Calzado de marcha'],
      meetingInstructions: 'Recogida en su hotel de Uarzazate a las 8:30.',
    },
  },

  // -------------------------------------------------------------------- Rabat
  {
    slug: 'rabat-oudayas-et-chellah',
    operator: 'oudayas',
    category: 'culture-et-patrimoine',
    city: 'Rabat',
    durationMinutes: 3 * H,
    minPax: 1,
    maxPax: 10,
    priceAdultCents: 26000,
    priceChildCents: 13000,
    difficulty: 'EASY',
    languages: ['fr', 'en'],
    requiresGuideLicense: true,
    wheelchairAccess: false,
    hotelPickup: false,
    cancellationHours: 24,
    photoQuery: 'Kasbah Oudayas Rabat',
    photoCategory: 'Kasbah of the Udayas',
    fr: {
      title: 'Rabat : la kasbah des Oudayas et Chellah',
      summary:
        'La kasbah bleue et blanche au-dessus du Bouregreg, puis la nécropole mérinide et ses cigognes.',
      description:
        'On commence par la porte almohade des Oudayas, un des plus beaux ouvrages du douzième siècle au Maroc, puis les ruelles bleues et blanches jusqu’au jardin andalou et à la plateforme du sémaphore, face à l’océan.\n\nChellah est autre chose : une nécropole mérinide construite sur une ville romaine, envahie de figuiers et de cigognes. C’est calme, c’est étrange, et c’est le lieu que les visiteurs de Rabat manquent le plus souvent.',
      highlights: [
        'La porte des Oudayas et le jardin andalou',
        'Vue sur l’embouchure du Bouregreg et Salé',
        'Chellah : romain, mérinide, et les cigognes',
        'Guide agréé, dix personnes au maximum',
      ],
      included: ['Guide régional agréé', 'Entrée à Chellah'],
      notIncluded: ['Transport entre les deux sites', 'Repas'],
      toBring: ['Chaussures confortables', 'Eau'],
      meetingInstructions: 'Devant la porte des Oudayas, en haut de la rampe, à 9 h 30.',
    },
    en: {
      title: 'Rabat: the Oudayas kasbah and Chellah',
      summary:
        'The blue-and-white kasbah above the Bouregreg, then the Merinid necropolis and its storks.',
      description:
        'We start at the Almohad gate of the Oudayas, one of the finest twelfth-century works in Morocco, then the blue-and-white lanes up to the Andalusian garden and the signal platform facing the ocean.\n\nChellah is something else: a Merinid necropolis built on a Roman town, overrun with fig trees and storks. It is quiet, it is strange, and it is the place visitors to Rabat most often miss.',
      highlights: [
        'The Oudayas gate and the Andalusian garden',
        'The Bouregreg mouth and Salé across the water',
        'Chellah: Roman, Merinid, and the storks',
        'Licensed guide, ten people maximum',
      ],
      included: ['Licensed regional guide', 'Chellah entry'],
      notIncluded: ['Transport between the two sites', 'Meals'],
      toBring: ['Comfortable shoes', 'Water'],
      meetingInstructions: 'In front of the Oudayas gate, top of the ramp, 9:30am.',
    },
    es: {
      title: 'Rabat: la kasbah de los Udayas y Chellah',
      summary:
        'La kasbah azul y blanca sobre el Bouregreg y después la necrópolis meriní y sus cigüeñas.',
      description:
        'Empezamos en la puerta almohade de los Udayas, una de las mejores obras del siglo XII en Marruecos, y seguimos por los callejones azules y blancos hasta el jardín andalusí y la plataforma del semáforo, frente al océano.\n\nChellah es otra cosa: una necrópolis meriní levantada sobre una ciudad romana, invadida por higueras y cigüeñas. Es tranquilo, es extraño y es el lugar que más se pierden los visitantes de Rabat.',
      highlights: [
        'La puerta de los Udayas y el jardín andalusí',
        'Vista de la desembocadura del Bouregreg y Salé',
        'Chellah: romano, meriní y las cigüeñas',
        'Guía acreditado, diez personas como máximo',
      ],
      included: ['Guía regional acreditado', 'Entrada a Chellah'],
      notIncluded: ['Transporte entre los dos sitios', 'Comidas'],
      toBring: ['Calzado cómodo', 'Agua'],
      meetingInstructions: 'Frente a la puerta de los Udayas, al final de la rampa, a las 9:30.',
    },
  },

  // ------------------------------------------------------------------- Tanger
  {
    slug: 'tanger-cap-spartel-et-grottes-d-hercule',
    operator: 'detroit',
    category: 'aventure-et-sensations',
    city: 'Tanger',
    durationMinutes: 4 * H,
    minPax: 2,
    maxPax: 12,
    priceAdultCents: 24000,
    priceChildCents: 12000,
    difficulty: 'EASY',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: false,
    wheelchairAccess: false,
    hotelPickup: true,
    cancellationHours: 12,
    photoQuery: 'Cap Spartel Tangier',
    photoCategory: 'Cape Spartel',
    fr: {
      title: 'Cap Spartel et les grottes d’Hercule',
      summary:
        'Là où l’Atlantique rencontre la Méditerranée, le phare, et la grotte ouverte en forme de carte d’Afrique.',
      description:
        'La route de la corniche sort de Tanger vers l’ouest et longe la falaise. Au cap Spartel, le phare de 1864 marque la limite officielle entre les deux mers — la ligne est visible quand la lumière s’y prête, et Omar vous dira honnêtement les jours où elle ne l’est pas.\n\nLes grottes d’Hercule s’ouvrent sur l’océan par une brèche dont la forme rappelle le continent africain. Le site est aménagé et touristique, on ne le cache pas ; il reste spectaculaire à marée basse.',
      highlights: [
        'Le phare du cap Spartel et la rencontre des deux mers',
        'Les grottes d’Hercule, ouverture sur l’Atlantique',
        'Arrêt à la plage de Robinson',
        'Départ l’après-midi, retour au coucher du soleil',
      ],
      included: ['Transport climatisé', 'Accompagnateur', 'Entrée aux grottes'],
      notIncluded: ['Consommations', 'Balade à dromadaire sur la plage'],
      toBring: ['Un coupe-vent', 'Chaussures antidérapantes'],
      meetingInstructions: 'Prise en charge à votre hôtel de Tanger à partir de 14 h 30.',
    },
    en: {
      title: 'Cap Spartel and the Caves of Hercules',
      summary:
        'Where the Atlantic meets the Mediterranean, the lighthouse, and the sea cave shaped like Africa.',
      description:
        'The corniche road leaves Tangier westward along the cliff. At Cap Spartel the 1864 lighthouse marks the official boundary between the two seas — the line is visible when the light is right, and Omar will tell you honestly on the days it is not.\n\nThe Caves of Hercules open onto the ocean through a gap whose shape recalls the African continent. The site is developed and touristy, and we say so; it is still striking at low tide.',
      highlights: [
        'Cap Spartel lighthouse and the meeting of two seas',
        'The Caves of Hercules, open to the Atlantic',
        'A stop at Robinson beach',
        'Afternoon start, back at sunset',
      ],
      included: ['Air-conditioned transport', 'Guide', 'Cave entry'],
      notIncluded: ['Refreshments', 'Camel ride on the beach'],
      toBring: ['A windbreaker', 'Shoes with grip'],
      meetingInstructions: 'Pickup at your Tangier hotel from 2:30pm.',
    },
    es: {
      title: 'Cabo Espartel y las Cuevas de Hércules',
      summary:
        'Donde el Atlántico se encuentra con el Mediterráneo, el faro y la cueva abierta con forma de África.',
      description:
        'La carretera de la cornisa sale de Tánger hacia el oeste bordeando el acantilado. En el cabo Espartel, el faro de 1864 marca el límite oficial entre los dos mares: la línea se ve cuando la luz acompaña, y Omar le dirá con franqueza los días en que no.\n\nLas Cuevas de Hércules se abren al océano por una brecha cuya forma recuerda al continente africano. El sitio está acondicionado y es turístico, y no lo ocultamos; sigue siendo espectacular con marea baja.',
      highlights: [
        'El faro del cabo Espartel y el encuentro de los dos mares',
        'Las Cuevas de Hércules, abiertas al Atlántico',
        'Parada en la playa Robinson',
        'Salida por la tarde, regreso al atardecer',
      ],
      included: ['Transporte con aire acondicionado', 'Acompañante', 'Entrada a las cuevas'],
      notIncluded: ['Consumiciones', 'Paseo en dromedario por la playa'],
      toBring: ['Un cortavientos', 'Calzado antideslizante'],
      meetingInstructions: 'Recogida en su hotel de Tánger a partir de las 14:30.',
    },
  },

  {
    slug: 'marrakech-hammam-et-gommage-traditionnel',
    operator: 'dar-zellij',
    category: 'bien-etre-et-hammam',
    city: 'Marrakech',
    durationMinutes: 90,
    minPax: 1,
    maxPax: 6,
    priceAdultCents: 30000,
    priceChildCents: null,
    difficulty: 'EASY',
    languages: ['fr', 'en', 'es'],
    requiresGuideLicense: false,
    wheelchairAccess: false,
    hotelPickup: false,
    cancellationHours: 24,
    photoQuery: 'Moroccan hammam',
    photoCategory: 'Riads in Marrakech',
    photoQueryFallback: 'Moroccan riad courtyard architecture',
    fr: {
      title: 'Hammam et gommage au savon noir',
      summary:
        'Un vrai hammam de quartier, pas un spa d’hôtel. Savon noir, gant de kessa, rhassoul et une heure et demie.',
      description:
        'Le hammam est d’abord un lieu social, et celui-ci l’est resté : on y vient entre voisines, on y reste longtemps, et l’on y parle. Les séances pour visiteurs se tiennent sur des créneaux réservés, pour que personne ne se sente observé — ni vous, ni les habituées.\n\nLa séance suit l’ordre habituel : chaleur, savon noir, gommage au gant de kessa par une professionnelle, argile rhassoul, rinçage, repos et thé. On ressort dans un état difficile à décrire et facile à recommander.',
      highlights: [
        'Hammam de quartier, créneau réservé',
        'Gommage par une professionnelle, pas en autonomie',
        'Savon noir et rhassoul inclus',
        'Espaces séparés femmes et hommes',
      ],
      included: ['Savon noir, gant de kessa, rhassoul', 'Serviettes', 'Thé et repos'],
      notIncluded: ['Massage à l’huile d’argan (en supplément)', 'Transport'],
      toBring: ['Un maillot de bain', 'Des sous-vêtements de rechange'],
      meetingInstructions: 'Quartier Bab Doukkala. L’adresse exacte est sur votre bon d’échange.',
    },
    en: {
      title: 'Hammam and black-soap scrub',
      summary:
        'A real neighbourhood hammam, not a hotel spa. Black soap, kessa glove, rhassoul clay, ninety minutes.',
      description:
        'A hammam is a social place first, and this one still is: neighbours come together, stay a long time, and talk. Visitor sessions are held in reserved slots, so nobody feels watched — neither you nor the regulars.\n\nThe session follows the usual order: heat, black soap, a scrub with the kessa glove by a professional, rhassoul clay, rinse, rest and tea. You come out in a state that is hard to describe and easy to recommend.',
      highlights: [
        'Neighbourhood hammam, reserved slot',
        'Scrubbed by a professional, not left to yourself',
        'Black soap and rhassoul included',
        'Separate women’s and men’s areas',
      ],
      included: ['Black soap, kessa glove, rhassoul', 'Towels', 'Tea and rest'],
      notIncluded: ['Argan oil massage (extra)', 'Transport'],
      toBring: ['Swimwear', 'A change of underwear'],
      meetingInstructions: 'Bab Doukkala district. The exact address is on your voucher.',
    },
    es: {
      title: 'Hamam y exfoliación con jabón negro',
      summary:
        'Un hamam de barrio de verdad, no un spa de hotel. Jabón negro, guante de kessa, rhassoul y hora y media.',
      description:
        'El hamam es ante todo un lugar social, y este lo sigue siendo: se viene entre vecinas, se está mucho rato y se habla. Las sesiones para visitantes se hacen en franjas reservadas, para que nadie se sienta observado, ni usted ni las habituales.\n\nLa sesión sigue el orden de siempre: calor, jabón negro, exfoliación con guante de kessa a cargo de una profesional, arcilla rhassoul, aclarado, reposo y té. Se sale en un estado difícil de describir y fácil de recomendar.',
      highlights: [
        'Hamam de barrio, franja reservada',
        'Exfoliación a cargo de una profesional, no por su cuenta',
        'Jabón negro y rhassoul incluidos',
        'Zonas separadas para mujeres y hombres',
      ],
      included: ['Jabón negro, guante de kessa, rhassoul', 'Toallas', 'Té y descanso'],
      notIncluded: ['Masaje con aceite de argán (aparte)', 'Transporte'],
      toBring: ['Bañador', 'Ropa interior de recambio'],
      meetingInstructions: 'Barrio de Bab Doukkala. La dirección exacta figura en su bono.',
    },
  },
];
