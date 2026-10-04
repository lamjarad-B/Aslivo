import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../client';

/**
 * Retired slugs (RG-141): "un changement de titre ne modifie jamais le slug
 * sans redirection permanente".
 *
 * The rule lives entirely in a database trigger, so it is worth testing where
 * it lives. A slug can be renamed from the operator space and from the back
 * office, and a rule enforced in one service is a rule that holds until
 * somebody writes a second one.
 */

const url = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(url);

if (!canRun) {
  console.warn('Skipping slug history tests: DATABASE_MIGRATION_URL is required.');
}

describe.skipIf(!canRun)('slug history', () => {
  let db: Database;
  let close: () => Promise<void>;
  let operatorId: string;
  let suffix: string;

  beforeAll(async () => {
    const created = createDatabase({ url: url!, max: 4 });
    db = created.db;
    close = () => created.client.end();

    suffix = Date.now().toString(36);

    const [operator] = await db.execute<{ id: string }>(sql`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', ${'Slug Operator ' + suffix}, 'Contact',
              ${'+2124' + suffix.slice(-8).padStart(8, '0')}, 'Fès', 'VERIFIED')
      RETURNING id
    `);
    operatorId = operator!.id;
  });

  afterAll(async () => {
    await close?.();
  });

  let index = 0;

  async function experience(slug: string): Promise<string> {
    index += 1;

    const [row] = await db.execute<{ id: string }>(sql`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax)
      VALUES (${operatorId}, ${slug}, 'Fès', 90, 1, 10)
      RETURNING id
    `);
    return row!.id;
  }

  async function history(slug: string): Promise<string | null> {
    const [row] = await db.execute<{ experience_id: string }>(sql`
      SELECT experience_id FROM experience_slug_history WHERE slug = ${slug}
    `);
    return row?.experience_id ?? null;
  }

  it('records the old slug when a listing is renamed', async () => {
    const before = `tannery-tour-${suffix}-${index}`;
    const id = await experience(before);
    const after = `${before}-medina`;

    await db.execute(sql`UPDATE experiences SET slug = ${after} WHERE id = ${id}`);

    expect(await history(before)).toBe(id);
  });

  it('records every rename, so the first URL keeps working after the second', async () => {
    const first = `dye-pits-${suffix}-${index}`;
    const id = await experience(first);
    const second = `${first}-b`;
    const third = `${first}-c`;

    await db.execute(sql`UPDATE experiences SET slug = ${second} WHERE id = ${id}`);
    await db.execute(sql`UPDATE experiences SET slug = ${third} WHERE id = ${id}`);

    expect(await history(first)).toBe(id);
    expect(await history(second)).toBe(id);
  });

  it('writes nothing when an edit leaves the slug alone', async () => {
    const slug = `weavers-${suffix}-${index}`;
    const id = await experience(slug);

    await db.execute(sql`UPDATE experiences SET duration_minutes = 120 WHERE id = ${id}`);

    expect(await history(slug)).toBeNull();
  });

  /**
   * The failure this guards against is the worst one available: a redirect that
   * outlives its slug sends readers away from a page that exists, and towards
   * a listing that is not the one they asked for.
   */
  it('drops a redirect the moment its slug goes live again', async () => {
    const slug = `souk-walk-${suffix}-${index}`;
    const first = await experience(slug);

    await db.execute(sql`UPDATE experiences SET slug = ${slug + '-old'} WHERE id = ${first}`);
    expect(await history(slug)).toBe(first);

    // Another listing takes the freed slug.
    const second = await experience(slug);

    expect(await history(slug)).toBeNull();

    const [live] = await db.execute<{ id: string }>(sql`
      SELECT id FROM experiences WHERE slug = ${slug}
    `);
    expect(live!.id).toBe(second);

    // And the listing that was renamed away is still reachable, at the slug it
    // now lives on — which carries no redirect of its own, because a live slug
    // that is also a redirect is the failure this whole test guards against.
    expect(await history(slug + '-old')).toBeNull();

    const [moved] = await db.execute<{ id: string }>(sql`
      SELECT id FROM experiences WHERE slug = ${slug + '-old'}
    `);
    expect(moved!.id).toBe(first);
  });

  it('follows the most recent owner when a slug is retired twice', async () => {
    const shared = `riad-lunch-${suffix}-${index}`;
    const first = await experience(shared);

    await db.execute(sql`UPDATE experiences SET slug = ${shared + '-1'} WHERE id = ${first}`);

    const second = await experience(shared);
    await db.execute(sql`UPDATE experiences SET slug = ${shared + '-2'} WHERE id = ${second}`);

    expect(await history(shared)).toBe(second);
  });

  it('forgets the redirects of a deleted listing', async () => {
    const slug = `gone-${suffix}-${index}`;
    const id = await experience(slug);

    await db.execute(sql`UPDATE experiences SET slug = ${slug + '-new'} WHERE id = ${id}`);
    expect(await history(slug)).toBe(id);

    await db.execute(sql`DELETE FROM experiences WHERE id = ${id}`);

    // A 301 to a listing that no longer exists is a redirect chain ending in a
    // 404, which is worse for a crawler than the 404 on its own.
    expect(await history(slug)).toBeNull();
  });
});
