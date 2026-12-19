// Local test listings from the Aslivo prototype. Images are labelled as illustrations.
const listings = [
  {
    slug: 'marrakech-vol-en-montgolfiere',
    operator: 'atlas-medina',
    category: 'aventure-et-sensations',
    city: 'Marrakech',
    photo: 'ballon',
    start: '06:30',
    seats: 5,
    maxPax: 12,
    durationMinutes: 240,
    priceAdultCents: 155000,
    hotelPickup: true,
    fr: {
      title: 'Vol en montgolfière à l’aube',
      description:
        'Survolez la plaine, puis partagez un petit déjeuner après l’atterrissage. Transfert aller-retour inclus.',
      meetingInstructions: 'Prise en charge à l’hôtel',
    },
    en: {
      title: 'Sunrise hot air balloon flight',
      description:
        'Fly over the plains and enjoy breakfast after landing. Return transfers included.',
      meetingInstructions: 'Hotel pickup',
    },
    es: {
      title: 'Vuelo en globo al amanecer',
      description:
        'Sobrevuela la llanura y desayuna después del aterrizaje. Traslado de ida y vuelta incluido.',
      meetingInstructions: 'Recogida en el hotel',
    },
  },
  {
    slug: 'taghazout-initiation-au-surf',
    operator: 'mogador-surf',
    category: 'mer-et-sports-nautiques',
    city: 'Taghazout',
    photo: 'surf',
    start: '09:00',
    seats: 4,
    maxPax: 8,
    durationMinutes: 120,
    priceAdultCents: 30000,
    hotelPickup: false,
    fr: {
      title: 'Premier cours de surf',
      description:
        'Apprenez à vous lever sur une planche et prenez vos premières vagues avec un moniteur. Planche et combinaison fournies.',
      meetingInstructions: 'Plage de Taghazout',
    },
    en: {
      title: 'Your first surf lesson',
      description:
        'Practise standing up on the beach, then catch your first waves with an instructor. Board and wetsuit included.',
      meetingInstructions: 'Taghazout beach',
    },
    es: {
      title: 'Tu primera clase de surf',
      description:
        'Practica en la arena y coge tus primeras olas con un instructor. Tabla y traje de neopreno incluidos.',
      meetingInstructions: 'Playa de Taghazout',
    },
  },
  {
    slug: 'safi-atelier-de-poterie',
    operator: 'fes-artisans',
    category: 'artisanat-et-cooperatives',
    city: 'Safi',
    photo: 'poterie',
    start: '14:00',
    seats: 2,
    maxPax: 8,
    durationMinutes: 120,
    priceAdultCents: 25000,
    hotelPickup: false,
    fr: {
      title: 'Initiation au tour de potier',
      description:
        'Sur la colline des Potiers, apprenez à centrer l’argile et à tourner un bol. Terre et matériel inclus, sans cuisson.',
      meetingInstructions: 'Colline des Potiers',
    },
    en: {
      title: 'Pottery wheel workshop',
      description:
        'Learn to centre the clay and throw a bowl on Potters’ Hill. Clay and tools included. Firing is not included.',
      meetingInstructions: 'Potters’ Hill',
    },
    es: {
      title: 'Taller de torno alfarero',
      description:
        'Aprende a centrar el barro y tornear un cuenco en la colina de los Alfareros. Incluye arcilla y herramientas, sin cocción.',
      meetingInstructions: 'Colina de los Alfareros',
    },
  },
  {
    slug: 'merzouga-balade-au-coucher-du-soleil',
    operator: 'erg-chebbi',
    category: 'desert-et-4x4',
    city: 'Merzouga',
    photo: 'erg',
    start: '16:30',
    seats: 6,
    maxPax: 10,
    durationMinutes: 180,
    priceAdultCents: 45000,
    hotelPickup: false,
    fr: {
      title: 'Dunes au coucher du soleil',
      description:
        'Traversez les dunes de l’erg Chebbi à dos de dromadaire avec un guide. Pause au coucher du soleil et retour au village.',
      meetingInstructions: 'Place principale de Merzouga',
    },
    en: {
      title: 'Sunset trek across the dunes',
      description:
        'Cross the Erg Chebbi dunes by camel with a guide. Stop for sunset before heading back to the village.',
      meetingInstructions: 'Merzouga main square',
    },
    es: {
      title: 'Paseo por las dunas al atardecer',
      description:
        'Cruza las dunas del erg Chebbi en dromedario con un guía. Parada al atardecer y regreso al pueblo.',
      meetingInstructions: 'Plaza principal de Merzouga',
    },
  },
  {
    slug: 'imlil-randonnee-haut-atlas',
    operator: 'souss-nature',
    category: 'montagne-et-randonnee',
    city: 'Imlil',
    photo: 'atlas',
    start: '08:00',
    seats: 5,
    maxPax: 8,
    durationMinutes: 360,
    priceAdultCents: 50000,
    hotelPickup: false,
    fr: {
      title: 'Randonnée dans le Haut Atlas',
      description:
        'Parcourez les sentiers entre les villages au départ d’Imlil. Déjeuner inclus et retour à pied avec votre guide.',
      meetingInstructions: 'Place centrale d’Imlil',
    },
    en: {
      title: 'Hiking in the High Atlas',
      description: 'Walk between villages from Imlil. Lunch and a guided walk back are included.',
      meetingInstructions: 'Imlil central square',
    },
    es: {
      title: 'Senderismo en el Alto Atlas',
      description:
        'Recorre los senderos entre los pueblos desde Imlil. Incluye almuerzo y regreso a pie con el guía.',
      meetingInstructions: 'Plaza central de Imlil',
    },
  },
  {
    slug: 'agafay-diner-sous-les-tentes',
    operator: 'dar-zellij',
    category: 'gastronomie-et-ateliers',
    city: 'Agafay',
    photo: 'agafay',
    start: '16:00',
    seats: 8,
    maxPax: 12,
    durationMinutes: 240,
    priceAdultCents: 35000,
    hotelPickup: true,
    fr: {
      title: 'Dîner dans le désert d’Agafay',
      description:
        'Dînez sous une tente ouverte sur les collines d’Agafay. Transfert aller-retour depuis Marrakech et dîner inclus.',
      meetingInstructions: 'Prise en charge à Marrakech',
    },
    en: {
      title: 'Dinner in the Agafay desert',
      description:
        'Dine in an open tent overlooking the hills of Agafay. Dinner and return transfers from Marrakech included.',
      meetingInstructions: 'Pickup in Marrakech',
    },
    es: {
      title: 'Cena en el desierto de Agafay',
      description:
        'Cena en una jaima abierta a las colinas de Agafay. Cena y traslado de ida y vuelta desde Marrakech incluidos.',
      meetingInstructions: 'Recogida en Marrakech',
    },
  },
];

export const KIT_EXPERIENCES = listings.map((listing) => {
  const translations = {};
  for (const lang of ['fr', 'en', 'es']) {
    const copy = listing[lang];
    translations[lang] = {
      ...copy,
      summary: copy.description,
      highlights: [],
      included: [],
      notIncluded: [],
      toBring: [],
    };
  }
  return {
    ...listing,
    ...translations,
    minPax: 1,
    languages: ['fr', 'en', 'es'],
    cancellationHours: 24,
    wheelchairAccess: false,
    difficulty: ['surf', 'atlas'].includes(listing.photo) ? 'MODERATE' : 'EASY',
    requiresGuideLicense: false,
  };
});
