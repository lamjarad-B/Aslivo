import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { EditorialPageInput } from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Destination and theme pages (EF-143, EF-298).
 *
 * Written in the back office, read by the traveller site — and the two reads
 * are deliberately different. The back office wants every page in every
 * language, drafts included. The public site wants one published page in one
 * language, with the French fallback the rest of the catalogue uses, because a
 * Spanish reader landing on a page nobody has translated should get the French
 * copy rather than an empty article.
 */

export interface EditorialPageSummary {
  id: string;
  kind: string;
  slug: string;
  filterValue: string;
  sortOrder: number;
  published: boolean;
  title: string | null;
  languages: string[];
}

export interface EditorialPageDetail {
  id: string;
  kind: string;
  slug: string;
  filterValue: string;
  sortOrder: number;
  published: boolean;
  translations: { lang: string; title: string; summary: string; body: string }[];
}

export interface PublicEditorialPage {
  kind: string;
  slug: string;
  filterValue: string;
  lang: string;
  title: string;
  summary: string;
  body: string;
}

@Injectable()
export class EditorialService {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  // ---------------------------------------------------------------------------
  // Back office
  // ---------------------------------------------------------------------------

  async list(): Promise<EditorialPageSummary[]> {
    const rows = await this.db.execute<{
      id: string;
      kind: string;
      slug: string;
      filter_value: string;
      sort_order: number;
      published: boolean;
      title: string | null;
      languages: string[];
    }>(sql`
      SELECT p.id, p.kind::text, p.slug, p.filter_value, p.sort_order, p.published,
             (SELECT t.title FROM editorial_page_i18n t
              WHERE t.page_id = p.id ORDER BY (t.lang = 'fr') DESC LIMIT 1) AS title,
             coalesce(
               (SELECT array_agg(t.lang::text ORDER BY t.lang)
                FROM editorial_page_i18n t WHERE t.page_id = p.id),
               ARRAY[]::text[]
             ) AS languages
      FROM editorial_pages p
      ORDER BY p.kind, p.sort_order, p.slug
      LIMIT 300
    `);

    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      slug: row.slug,
      filterValue: row.filter_value,
      sortOrder: row.sort_order,
      published: row.published,
      title: row.title,
      languages: row.languages,
    }));
  }

  async detail(id: string): Promise<EditorialPageDetail> {
    const pages = await this.db.execute<{
      id: string;
      kind: string;
      slug: string;
      filter_value: string;
      sort_order: number;
      published: boolean;
    }>(sql`
      SELECT id, kind::text, slug, filter_value, sort_order, published
      FROM editorial_pages WHERE id = ${id}
    `);

    const page = pages[0];
    if (!page) throw ApiException.notFound('Editorial page');

    const translations = await this.db.execute<{
      lang: string;
      title: string;
      summary: string;
      body: string;
    }>(sql`
      SELECT lang::text, title, summary, body
      FROM editorial_page_i18n WHERE page_id = ${id} ORDER BY lang
    `);

    return {
      id: page.id,
      kind: page.kind,
      slug: page.slug,
      filterValue: page.filter_value,
      sortOrder: page.sort_order,
      published: page.published,
      translations: translations.map((entry) => ({
        lang: entry.lang,
        title: entry.title,
        summary: entry.summary,
        body: entry.body,
      })),
    };
  }

  /**
   * Creates or replaces a page and its copy, in one transaction.
   *
   * The translations are replaced wholesale rather than merged: a page saved
   * with French only, after having had Spanish, means the Spanish was
   * deliberately removed — merging would make deleting a translation
   * impossible through the only interface that writes them.
   */
  async save(input: EditorialPageInput, id?: string): Promise<{ id: string }> {
    if (!input.translations.some((entry) => entry.lang === 'fr')) {
      throw ApiException.validation([
        {
          path: 'translations',
          message:
            'La version française est obligatoire : c’est la langue de repli du site, et une page sans elle s’affiche vide.',
        },
      ]);
    }

    return this.db.transaction(async (tx) => {
      const saved = await tx.execute<{ id: string }>(
        id
          ? sql`
              UPDATE editorial_pages
              SET kind = ${input.kind}::editorial_page_kind, slug = ${input.slug},
                  filter_value = ${input.filterValue}, sort_order = ${input.sortOrder},
                  published = ${input.published}, updated_at = now()
              WHERE id = ${id}
              RETURNING id
            `
          : sql`
              INSERT INTO editorial_pages (kind, slug, filter_value, sort_order, published)
              VALUES (${input.kind}::editorial_page_kind, ${input.slug}, ${input.filterValue},
                      ${input.sortOrder}, ${input.published})
              RETURNING id
            `,
      );

      const pageId = saved[0]?.id;
      if (!pageId) throw ApiException.notFound('Editorial page');

      await tx.execute(sql`DELETE FROM editorial_page_i18n WHERE page_id = ${pageId}`);

      for (const entry of input.translations) {
        await tx.execute(sql`
          INSERT INTO editorial_page_i18n (page_id, lang, title, summary, body)
          VALUES (${pageId}, ${entry.lang}::language, ${entry.title}, ${entry.summary},
                  ${entry.body})
        `);
      }

      return { id: pageId };
    });
  }

  async remove(id: string): Promise<{ deleted: boolean }> {
    const removed = await this.db.execute<{ id: string }>(sql`
      DELETE FROM editorial_pages WHERE id = ${id} RETURNING id
    `);

    return { deleted: removed.length > 0 };
  }

  // ---------------------------------------------------------------------------
  // Traveller site
  // ---------------------------------------------------------------------------

  /** Published pages of one kind, for an index page and the sitemap. */
  async published(kind: 'DESTINATION' | 'THEME', lang: string) {
    const rows = await this.db.execute<{
      slug: string;
      filter_value: string;
      title: string;
      summary: string;
    }>(sql`
      SELECT p.slug, p.filter_value, t.title, t.summary
      FROM editorial_pages p
      -- LATERAL rather than a join on the language: it resolves the fallback
      -- per row, so a page translated into French only still appears on the
      -- Spanish index instead of vanishing from it.
      JOIN LATERAL (
        SELECT title, summary FROM editorial_page_i18n
        WHERE page_id = p.id
        ORDER BY (lang::text = ${lang}) DESC, (lang = 'fr') DESC
        LIMIT 1
      ) t ON true
      WHERE p.kind = ${kind}::editorial_page_kind AND p.published
      ORDER BY p.sort_order, p.slug
    `);

    return rows.map((row) => ({
      slug: row.slug,
      filterValue: row.filter_value,
      title: row.title,
      summary: row.summary,
    }));
  }

  /** One published page, or null — never a draft. */
  async bySlug(
    kind: 'DESTINATION' | 'THEME',
    slug: string,
    lang: string,
  ): Promise<PublicEditorialPage | null> {
    const rows = await this.db.execute<{
      kind: string;
      slug: string;
      filter_value: string;
      lang: string;
      title: string;
      summary: string;
      body: string;
    }>(sql`
      SELECT p.kind::text, p.slug, p.filter_value, t.lang::text, t.title, t.summary, t.body
      FROM editorial_pages p
      JOIN LATERAL (
        SELECT lang, title, summary, body FROM editorial_page_i18n
        WHERE page_id = p.id
        ORDER BY (lang::text = ${lang}) DESC, (lang = 'fr') DESC
        LIMIT 1
      ) t ON true
      WHERE p.kind = ${kind}::editorial_page_kind AND p.slug = ${slug} AND p.published
    `);

    const row = rows[0];
    if (!row) return null;

    return {
      kind: row.kind,
      slug: row.slug,
      filterValue: row.filter_value,
      lang: row.lang,
      title: row.title,
      summary: row.summary,
      body: row.body,
    };
  }
}
