-- =============================================================================
-- Phase 17 — shared resources
--
-- A guide, a minibus or a venue is consumed by a **departure**, not by a
-- passenger: one minibus carries the whole group, and booking a second seat
-- does not need a second minibus. Resources are therefore allocated per slot
-- and for the slot's duration, and two departures that overlap in time compete
-- for them.
--
-- This is what makes the constraint cross-experience. An operator running a
-- desert tour and a city circuit with one minibus cannot sell both at nine in
-- the morning, and neither experience's own capacity says so.
--
-- The concurrency path is deliberately unchanged: `acquireCapacity` already
-- takes a *set* of lock targets sorted by hashed key, and resources simply join
-- that set. The 200-request seat-lock proof from Phase 6 must keep passing
-- identically.
-- =============================================================================

CREATE TYPE resource_kind AS ENUM ('GUIDE', 'VEHICLE', 'VENUE', 'EQUIPMENT');

CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES operators (id),

  kind resource_kind NOT NULL,
  name text NOT NULL,

  /**
   * How many of this resource exist and can run at once.
   *
   * One minibus is capacity 1. Three interchangeable guides of the same
   * qualification can be one resource of capacity 3 — modelling them
   * separately would force the operator to decide *which* guide at booking
   * time, months ahead, and then reshuffle every allocation when one is ill.
   */
  capacity integer NOT NULL DEFAULT 1,

  /** Seats the vehicle carries, or people the venue holds. Informational. */
  seats integer,

  active boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT resources_capacity_positive CHECK (capacity > 0),
  CONSTRAINT resources_seats_positive CHECK (seats IS NULL OR seats > 0)
);

CREATE INDEX resources_operator_idx ON resources (operator_id, kind) WHERE active;

-- -----------------------------------------------------------------------------
-- What each experience needs
-- -----------------------------------------------------------------------------

CREATE TABLE experience_resources (
  experience_id uuid NOT NULL REFERENCES experiences (id) ON DELETE CASCADE,
  resource_id   uuid NOT NULL REFERENCES resources (id),
  /** Units taken per departure, not per passenger. */
  units integer NOT NULL DEFAULT 1,

  created_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (experience_id, resource_id),
  CONSTRAINT experience_resources_units_positive CHECK (units > 0)
);

CREATE INDEX experience_resources_resource_idx ON experience_resources (resource_id);

-- -----------------------------------------------------------------------------
-- What is actually committed
-- -----------------------------------------------------------------------------

CREATE TABLE resource_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources (id),
  slot_id     uuid NOT NULL REFERENCES availability_slots (id) ON DELETE CASCADE,

  units integer NOT NULL DEFAULT 1,

  /**
   * Denormalised from the slot and its experience duration.
   *
   * Overlap is asked on every hold, and computing it through two joins on the
   * hot path would put the experience table inside the seat lock. The window is
   * fixed when the allocation is made; a departure that moves gets a new
   * allocation.
   */
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT resource_allocations_units_positive CHECK (units > 0),
  CONSTRAINT resource_allocations_window_ordered CHECK (ends_at > starts_at)
);

-- One allocation per resource per departure. A retried hold must not commit the
-- minibus twice.
CREATE UNIQUE INDEX resource_allocations_unique ON resource_allocations (resource_id, slot_id);

-- The overlap query: every allocation of one resource whose window meets a
-- candidate window. GIST over the range, because that is the operator the
-- question actually uses.
CREATE INDEX resource_allocations_window_idx
  ON resource_allocations
  USING gist (resource_id, tstzrange(starts_at, ends_at, '[)'));

CREATE INDEX resource_allocations_slot_idx ON resource_allocations (slot_id);

COMMENT ON TABLE resource_allocations IS
  'A resource committed to a departure for its duration. Capacity above one is '
  'checked under an advisory lock rather than by an EXCLUDE constraint: '
  'EXCLUDE can forbid any overlap, but not "at most three at once".';

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON resources            TO aslivo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON experience_resources TO aslivo_app;
-- Allocations are released when a departure is cancelled, so DELETE stays.
GRANT SELECT, INSERT, UPDATE, DELETE ON resource_allocations TO aslivo_app;

CREATE TRIGGER resources_touch_updated_at
  BEFORE UPDATE ON resources
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
