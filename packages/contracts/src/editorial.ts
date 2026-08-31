import { z } from 'zod';

/**
 * Destination and theme pages (EF-143, EF-298).
 *
 * Written in the back office, read by the traveller site. The marketing plan
 * publishes them two months before the commercial opening, so `published` is a
 * deliberate switch rather than a side effect of creating one: a page saved
 * mid-draft must not appear in a search result.
 */

export const editorialPageKindSchema = z.enum(['DESTINATION', 'THEME']);

export type EditorialPageKind = z.infer<typeof editorialPageKindSchema>;

/**
 * One language's copy.
 *
 * The body is plain text, and long: this is the content that ranks, and a
 * two-sentence page ranks for nothing. The floor is set where a page stops
 * being a stub rather than at an arbitrary round number.
 */
export const editorialTranslationSchema = z.object({
  lang: z.enum(['fr', 'en', 'es']),
  title: z.string().trim().min(3).max(160),
  summary: z.string().trim().min(20).max(320),
  body: z.string().trim().min(120).max(20_000),
});

export type EditorialTranslation = z.infer<typeof editorialTranslationSchema>;

export const editorialPageSchema = z.object({
  kind: editorialPageKindSchema,
  /** Lower-case, hyphenated: it is the URL. */
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Un identifiant en minuscules, séparé par des tirets'),
  /** A city name for a DESTINATION, a category slug for a THEME. */
  filterValue: z.string().trim().min(2).max(120),
  sortOrder: z.number().int().min(0).max(9999).default(100),
  published: z.boolean().default(false),
  /**
   * French is required, and that is a publication rule rather than a
   * preference: the site's own default locale is French, and a page whose
   * fallback is missing renders an empty article to the reader most likely to
   * land on it.
   */
  translations: z.array(editorialTranslationSchema).min(1).max(3),
});

export type EditorialPageInput = z.infer<typeof editorialPageSchema>;
