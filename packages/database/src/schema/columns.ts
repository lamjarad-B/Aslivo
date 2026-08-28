import { sql } from 'drizzle-orm';
import { bigint, customType, integer, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Shared column builders. Defining them once keeps the invariants — money as
 * integers, mandatory timestamps, logical deletion — impossible to forget on a
 * new table.
 */

// -----------------------------------------------------------------------------
// Identifiers
// -----------------------------------------------------------------------------

export const primaryId = () => uuid('id').primaryKey().defaultRandom();

// -----------------------------------------------------------------------------
// Money
// -----------------------------------------------------------------------------

/**
 * Unit amounts: a single booking, a single price line.
 *
 * `integer` caps at 2 147 483 647 centimes ≈ 21.5 M MAD, far above the largest
 * documented basket (40 000 MAD). Never a float: binary floating point cannot
 * represent decimal currency exactly, and rounding drift in a ledger is
 * unrecoverable.
 */
export const moneyCents = (name: string) => integer(name);

/**
 * Aggregates and running balances.
 *
 * `bigint` is mandatory here: year-3 GMV is 42.16 M MAD ≈ 4.2 billion centimes,
 * which overflows `integer`. Migrating an append-only ledger from integer to
 * bigint in production would be a high-risk operation, so the width is chosen
 * correctly from the start.
 *
 * `mode: 'bigint'` returns a JS bigint rather than a string, keeping arithmetic
 * exact and explicit at the call site.
 */
export const moneyCentsAggregate = (name: string) => bigint(name, { mode: 'bigint' });

// -----------------------------------------------------------------------------
// Timestamps
// -----------------------------------------------------------------------------

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/** Logical deletion. Business entities are never physically removed. */
export const deletedAt = () => timestamp('deleted_at', { withTimezone: true });

export const timestamps = () => ({
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const timestampsWithSoftDelete = () => ({
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: deletedAt(),
});

// -----------------------------------------------------------------------------
// PostGIS
// -----------------------------------------------------------------------------

/**
 * `geography(POINT, 4326)` — WGS84 coordinates.
 *
 * Geography rather than geometry: distance calculations are then in metres on
 * the spheroid, which is what "experiences available tomorrow, sorted by
 * distance" (the concierge module) actually needs. With `geometry`, distances
 * would come back in degrees and be wrong.
 *
 * Defined once here so SRID handling is never rediscovered per table.
 */
export const geographyPoint = customType<{
  data: { longitude: number; latitude: number };
  driverData: string;
}>({
  dataType() {
    return 'geography(Point,4326)';
  },
  toDriver(value) {
    // Longitude first: the standard axis order for WKT.
    return `SRID=4326;POINT(${value.longitude} ${value.latitude})`;
  },
  fromDriver(value) {
    // The driver returns WKB hex; callers that need coordinates select
    // ST_X/ST_Y explicitly. Parsing WKB here would add a dependency for a
    // value the application rarely reads back raw.
    throw new Error(
      `geographyPoint columns must be read via ST_X/ST_Y, not selected directly (got ${typeof value})`,
    );
  },
});

/** Helper for raw SQL that needs a point literal. */
export const pointLiteral = (longitude: number, latitude: number) =>
  sql`ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography`;
