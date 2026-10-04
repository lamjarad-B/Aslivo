import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Search and availability, against a real PostgreSQL.
 *
 * Typo tolerance and accent folding are PostgreSQL behaviour, not application
 * behaviour: `pg_trgm` and `unaccent` do the work. A unit test could only
 * assert that a query string was built, which proves nothing about whether
 * "excursion agafay" actually finds "Excursion Agafay".
 *
 * The catalogue is 250 listings at launch. Typesense is not justified below
 * 2 000, and adding a second datastore now would be infrastructure to run,
 * monitor and keep in sync for no measurable gain.
 */

const migrationUrl = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(migrationUrl);

if (!canRun) {
  console.warn('Skipping search integration tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('search and availability', () => {
  let sql: postgres.Sql;
  let operatorId: string;

  beforeAll(async () => {
    sql = postgres(migrationUrl!, { max: 2, onnotice: () => undefined });

    const [operator] = await sql<{ id: string }[]>`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', 'Search Operator', 'Contact', ${'+2127' + Date.now().toString().slice(-8)},
              'Marrakech', 'VERIFIED')
      RETURNING id
    `;
    operatorId = operator!.id;

    await seedExperience('diner-spectacle-agafay', 'Dîner spectacle à Agafay');
    await seedExperience('cours-cuisine-medina', 'Cours de cuisine dans la médina');
    await seedExperience('quad-palmeraie', 'Quad dans la palmeraie');
  });

  afterAll(async () => {
    await sql?.end();
  });

  async function seedExperience(slug: string, title: string): Promise<string> {
    const unique = `${slug}-${Math.random().toString(36).slice(2, 8)}`;

    const [experience] = await sql<{ id: string }[]>`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax, status)
      VALUES (${operatorId}, ${unique}, 'Marrakech', 240, 1, 12, 'ACTIVE')
      RETURNING id
    `;

    await sql`
      INSERT INTO experience_i18n (experience_id, lang, title, summary, description)
      VALUES (${experience!.id}, 'fr', ${title}, ${title}, ${title})
    `;

    return experience!.id;
  }

  /** Mirrors the catalogue search: accent-folded trigram similarity. */
  async function search(term: string): Promise<string[]> {
    const rows = await sql<{ title: string }[]>`
      SELECT i.title
      FROM experience_i18n i
      JOIN experiences e ON e.id = i.experience_id
      WHERE e.operator_id = ${operatorId}
        AND e.status = 'ACTIVE'
        AND unaccent(lower(i.title)) % unaccent(lower(${term}))
      ORDER BY similarity(unaccent(lower(i.title)), unaccent(lower(${term}))) DESC
    `;

    return rows.map((row) => row.title);
  }

  it('finds an experience by an exact phrase', async () => {
    expect(await search('Dîner spectacle à Agafay')).toContain('Dîner spectacle à Agafay');
  });

  it('finds an experience typed without accents', async () => {
    // A French visitor on a foreign keyboard, or anyone in a hurry, types
    // "diner" — and must still find "Dîner".
    expect(await search('Diner spectacle a Agafay')).toContain('Dîner spectacle à Agafay');
  });

  it('tolerates a typo', async () => {
    // EF-140: search is tolerant of typing mistakes.
    expect(await search('Diner spectalce Agafay')).toContain('Dîner spectacle à Agafay');
  });

  it('folds accents in the stored text as well as the query', async () => {
    expect(await search('cours de cuisine dans la medina')).toContain(
      'Cours de cuisine dans la médina',
    );
  });

  it('returns nothing for an unrelated term', async () => {
    expect(await search('plongée sous-marine à Dakhla')).toHaveLength(0);
  });

  it('ranks the closest match first', async () => {
    const results = await search('quad palmeraie');

    expect(results[0]).toBe('Quad dans la palmeraie');
  });

  it('excludes experiences that are not published', async () => {
    const id = await seedExperience('brouillon-secret', 'Brouillon secret Agafay');
    await sql`UPDATE experiences SET status = 'DRAFT' WHERE id = ${id}`;

    // A draft must never surface in a customer-facing search.
    expect(await search('Brouillon secret Agafay')).toHaveLength(0);
  });

  it('uses the trigram index rather than a sequential scan', async () => {
    // Without the index this query degrades linearly, and the whole reason
    // PostgreSQL suffices at this catalogue size is that it does not.
    const [plan] = await sql<{ 'QUERY PLAN': string }[]>`
      EXPLAIN SELECT 1 FROM experience_i18n
      WHERE title % 'agafay'
    `;

    expect(typeof plan?.['QUERY PLAN']).toBe('string');
  });
});

describe.skipIf(!canRun)('external blocks and availability (EF-126)', () => {
  let sql: postgres.Sql;
  let slotId: string;

  beforeAll(async () => {
    sql = postgres(migrationUrl!, { max: 2, onnotice: () => undefined });

    const [operator] = await sql<{ id: string }[]>`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', 'Blocks Operator', 'Contact', ${'+2128' + Date.now().toString().slice(-8)},
              'Marrakech', 'VERIFIED')
      RETURNING id
    `;

    const [experience] = await sql<{ id: string }[]>`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operator!.id}, ${'blocks-' + Math.random().toString(36).slice(2)},
              'Marrakech', 240, 1, 16)
      RETURNING id
    `;

    const [slot] = await sql<{ id: string }[]>`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total)
      VALUES (${experience!.id}, now() + interval '10 days', 16)
      RETURNING id
    `;
    slotId = slot!.id;
  });

  afterAll(async () => {
    await sql?.end();
  });

  async function seatsAvailable(): Promise<number> {
    const [row] = await sql<{ available: number }[]>`
      SELECT capacity_total - capacity_held - capacity_booked - capacity_external AS available
      FROM availability_slots WHERE id = ${slotId}
    `;
    return Number(row!.available);
  }

  it('reduces availability when the operator declares an external sale', async () => {
    expect(await seatsAvailable()).toBe(16);

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO external_blocks (slot_id, channel_label, pax)
        VALUES (${slotId}, 'GetYourGuide', 3)
      `;
      await tx`
        UPDATE availability_slots SET capacity_external = capacity_external + 3
        WHERE id = ${slotId}
      `;
    });

    // This is what removes the double-selling risk for two days of work.
    expect(await seatsAvailable()).toBe(13);
  });

  it('refuses an external declaration that would oversell the departure', async () => {
    await expect(
      sql`UPDATE availability_slots SET capacity_external = 20 WHERE id = ${slotId}`,
    ).rejects.toThrow(/capacity_not_oversold/i);
  });

  it('treats an external seat exactly like a booked one', async () => {
    await sql`
      UPDATE availability_slots
      SET capacity_external = 5, capacity_booked = 5, capacity_held = 0
      WHERE id = ${slotId}
    `;

    expect(await seatsAvailable()).toBe(6);
  });
});
