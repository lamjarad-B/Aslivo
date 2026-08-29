import { z } from 'zod';

/**
 * Shared primitives. Defining them once means a rule like "money is an integer
 * number of centimes" is stated in exactly one place and cannot drift between
 * endpoints.
 */

export const uuidSchema = z.string().uuid();

/**
 * Money crossing the API boundary.
 *
 * Always an integer number of centimes. A float would silently lose precision
 * in transit, and a ledger cannot recover from that.
 */
export const moneyCentsSchema = z
  .number()
  .int('Amounts are expressed in centimes, as integers')
  .nonnegative();

/** Commission and tax rates, in basis points: 2200 = 22 %. */
export const basisPointsSchema = z.number().int().min(0).max(10_000);

export const currencySchema = z.enum(['MAD', 'EUR', 'USD', 'GBP']);

/**
 * Traveller-facing languages in the committed scope.
 *
 * Spanish from Phase 20 (EF-323). Arabic is deliberately absent: it is served
 * in the operator space, where the interface is right-to-left throughout, and
 * adding it here would mean an RTL layout for the whole public catalogue.
 */
export const travellerLanguageSchema = z.enum(['fr', 'en', 'es']);
export type TravellerLanguage = z.infer<typeof travellerLanguageSchema>;

/** Operator-facing languages. */
export const operatorLanguageSchema = z.enum(['fr', 'ar']);

/**
 * URL slug. Stable for the life of the entity: changing one without a
 * permanent redirect breaks both inbound links and search rankings.
 */
export const slugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and single hyphens only');

/** WGS84 coordinates. Longitude first, matching the PostGIS convention. */
export const coordinatesSchema = z.object({
  longitude: z.number().min(-180).max(180),
  latitude: z.number().min(-90).max(90),
});

/**
 * Cursor pagination. Offsets drift when rows are inserted between pages, which
 * for a booking list means a customer sees a duplicate or misses an entry.
 */
export const paginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function paginatedSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
  });
}

export type Coordinates = z.infer<typeof coordinatesSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
