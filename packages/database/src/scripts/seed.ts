import postgres from 'postgres';

/**
 * Development seed.
 *
 * Deliberately minimal: enough referential data to exercise the stack, and
 * nothing that pretends to be real. Fabricated operators, reviews or bookings
 * would give a false impression of readiness — the catalogue is built from real
 * operators in Phase 4.
 *
 * Idempotent, so it can be run repeatedly against a running database.
 */

interface CategorySeed {
  slug: string;
  fr: string;
  en: string;
}

/** The ten categories of the reference taxonomy (EF-102). */
const CATEGORIES: CategorySeed[] = [
  { slug: 'desert-et-4x4', fr: 'Désert et 4×4', en: 'Desert and 4×4' },
  { slug: 'montagne-et-randonnee', fr: 'Montagne et randonnée', en: 'Mountains and hiking' },
  { slug: 'culture-et-patrimoine', fr: 'Culture et patrimoine', en: 'Culture and heritage' },
  { slug: 'gastronomie-et-ateliers', fr: 'Gastronomie et ateliers', en: 'Food and workshops' },
  { slug: 'bien-etre-et-hammam', fr: 'Bien-être et hammam', en: 'Wellness and hammam' },
  { slug: 'mer-et-sports-nautiques', fr: 'Mer et sports nautiques', en: 'Sea and water sports' },
  { slug: 'aventure-et-sensations', fr: 'Aventure et sensations', en: 'Adventure and thrills' },
  {
    slug: 'artisanat-et-cooperatives',
    fr: 'Artisanat et coopératives',
    en: 'Crafts and cooperatives',
  },
  { slug: 'transferts-et-mobilite', fr: 'Transferts et mobilité', en: 'Transfers and mobility' },
  { slug: 'sur-mesure-et-prive', fr: 'Sur mesure et privé', en: 'Bespoke and private' },
];

async function run(): Promise<void> {
  const url = process.env['DATABASE_MIGRATION_URL'];
  if (!url) {
    throw new Error('DATABASE_MIGRATION_URL is required to seed.');
  }

  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Refusing to seed a production database.');
  }

  const sql = postgres(url, { max: 1, onnotice: () => undefined });

  try {
    let inserted = 0;

    for (const [index, category] of CATEGORIES.entries()) {
      const rows = await sql<{ id: string }[]>`
        INSERT INTO categories (slug, level, sort_order)
        VALUES (${category.slug}, 2, ${index})
        ON CONFLICT (slug) DO NOTHING
        RETURNING id
      `;

      const id =
        rows[0]?.id ??
        (await sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = ${category.slug}`)[0]
          ?.id;

      if (!id) continue;

      // Editorial content is written natively per language, never machine
      // translated — an automatic translation on an indexed page costs ranking
      // and credibility with a native reader.
      await sql`
        INSERT INTO category_i18n (category_id, lang, name)
        VALUES (${id}, 'fr', ${category.fr}), (${id}, 'en', ${category.en})
        ON CONFLICT (category_id, lang) DO UPDATE SET name = EXCLUDED.name
      `;

      if (rows[0]) inserted += 1;
    }

    console.warn(
      `Seed complete: ${CATEGORIES.length} categories present (${inserted} newly created).`,
    );
  } finally {
    await sql.end();
  }
}

run().catch((error: unknown) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
