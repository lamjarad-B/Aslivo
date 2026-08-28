-- =============================================================================
-- Database bootstrap — runs once, on an empty data volume.
--
-- Extensions only. Tables, roles and append-only enforcement are created by
-- versioned migrations in Phase 2, never here: an init script that runs a
-- single time cannot be a substitute for a reversible migration history.
-- =============================================================================

-- Geography for meeting points and hotel locations, plus distance search,
-- which the concierge module needs ("available tomorrow, sorted by distance").
CREATE EXTENSION IF NOT EXISTS postgis;

-- Full-text search tolerant of typos and missing accents. Sufficient for the
-- initial 250-experience catalogue; Typesense is only justified beyond 2 000.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Exclusion constraints over ranges, used by the pricing rules to make
-- overlapping seasonal periods impossible rather than merely discouraged.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Server-side UUID generation.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
