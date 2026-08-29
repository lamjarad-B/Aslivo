-- =============================================================================
-- Phase 16 — disputes and incidents
--
-- A dispute freezes an operator's payout for the booking it concerns. That is
-- the point of the table: `selectPayable` has read `hasOpenDispute` since Phase
-- 13, against a hardcoded `false`, precisely so this could be joined in without
-- touching the payout decision itself.
--
-- Incidents are separate and deliberately lighter. Their value is entirely in
-- arriving quickly — a report that waits for a workflow arrives after the day
-- is lost.
-- =============================================================================

CREATE TYPE dispute_reason AS ENUM (
  'SERVICE_NOT_DELIVERED',
  'NOT_AS_DESCRIBED',
  'SAFETY',
  'OPERATOR_NO_SHOW',
  'CUSTOMER_NO_SHOW',
  'BILLING',
  'OTHER'
);

CREATE TYPE dispute_status AS ENUM (
  'OPEN',
  'IN_REVIEW',
  'AWAITING_EVIDENCE',
  'RESOLVED',
  'CLOSED'
);

CREATE TYPE dispute_outcome AS ENUM (
  'REFUND_FULL',
  'REFUND_PARTIAL',
  'NO_REFUND',
  'GOODWILL',
  'WITHDRAWN'
);

CREATE TYPE incident_severity AS ENUM ('MINOR', 'MAJOR', 'CRITICAL');

CREATE TABLE disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  booking_id  uuid NOT NULL REFERENCES bookings (id),
  operator_id uuid NOT NULL REFERENCES operators (id),
  customer_id uuid REFERENCES customers (id),

  reason dispute_reason NOT NULL,
  status dispute_status NOT NULL DEFAULT 'OPEN',

  opened_by   actor_type NOT NULL,
  opened_at   timestamptz NOT NULL DEFAULT now(),
  -- Computed when the dispute is opened rather than derived on read: the target
  -- depends on the reason, and a rule change must not silently move the
  -- deadline of every dispute already in flight.
  resolution_due_at timestamptz NOT NULL,

  description text NOT NULL,

  outcome      dispute_outcome,
  refund_cents integer NOT NULL DEFAULT 0,
  resolution_note text,
  resolved_by  uuid,
  resolved_at  timestamptz,

  /** Links a new claim to the one it follows; a resolved dispute never reopens. */
  supersedes_id uuid REFERENCES disputes (id),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT disputes_refund_non_negative CHECK (refund_cents >= 0),
  -- A settled dispute states what was decided; an open one has decided nothing.
  -- Without this, a resolved dispute with no outcome would unfreeze a payout
  -- while nobody had actually ruled on it.
  CONSTRAINT disputes_resolution_is_complete CHECK (
    (status IN ('RESOLVED', 'CLOSED'))
      = (outcome IS NOT NULL AND resolved_at IS NOT NULL)
  ),
  -- `IS NOT NULL` is not redundant. A CHECK is violated only when it evaluates
  -- to FALSE, and `NULL IN (...)` evaluates to NULL — so without it, money
  -- could be attached to a dispute that has decided nothing, and the constraint
  -- would read as though it prevented exactly that.
  CONSTRAINT disputes_refund_needs_outcome CHECK (
    refund_cents = 0
      OR (outcome IS NOT NULL AND outcome IN ('REFUND_FULL', 'REFUND_PARTIAL', 'GOODWILL'))
  )
);

-- One open dispute per booking. A second concurrent claim on the same booking
-- would let two resolutions each refund it.
CREATE UNIQUE INDEX disputes_one_open_per_booking
  ON disputes (booking_id)
  WHERE status NOT IN ('RESOLVED', 'CLOSED');

-- The payout query's join: "does this booking have an open dispute?".
CREATE INDEX disputes_booking_open_idx
  ON disputes (booking_id)
  WHERE status NOT IN ('RESOLVED', 'CLOSED');

CREATE INDEX disputes_operator_idx ON disputes (operator_id, opened_at DESC);
-- The overdue queue.
CREATE INDEX disputes_due_idx
  ON disputes (resolution_due_at)
  WHERE status NOT IN ('RESOLVED', 'CLOSED');

COMMENT ON COLUMN disputes.resolution_due_at IS
  'Frozen when the dispute is opened. Deriving it on read would let a change to '
  'the target silently move the deadline of every dispute already in flight.';

-- -----------------------------------------------------------------------------
-- Messages and evidence
-- -----------------------------------------------------------------------------

CREATE TABLE dispute_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES disputes (id),
  author_type actor_type NOT NULL,
  author_id uuid,
  body text NOT NULL,
  /**
   * Internal notes are never shown to the operator or the traveller. Kept in
   * the same table so the timeline reads in one query — a moderator has to see
   * what was said and what was noted in order.
   */
  internal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dispute_messages_dispute_idx ON dispute_messages (dispute_id, created_at);

CREATE TABLE dispute_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES disputes (id),
  uploaded_by actor_type NOT NULL,
  file_url text NOT NULL,
  -- The hash is what proves the file examined is the file still served.
  file_hash_sha256 text NOT NULL,
  caption text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dispute_evidence_dispute_idx ON dispute_evidence (dispute_id, created_at);

-- -----------------------------------------------------------------------------
-- Incidents (EF-187)
-- -----------------------------------------------------------------------------

CREATE TABLE incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid REFERENCES bookings (id),
  slot_id    uuid REFERENCES availability_slots (id),
  operator_id uuid NOT NULL REFERENCES operators (id),

  severity incident_severity NOT NULL DEFAULT 'MINOR',
  reported_by actor_type NOT NULL,
  reporter_id uuid,
  description text NOT NULL,

  /** Set when the report went straight to a human rather than into a queue. */
  escalated_at timestamptz,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  /** A dispute that grew out of this report. An incident is not one itself. */
  dispute_id uuid REFERENCES disputes (id),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- An incident with neither a booking nor a departure cannot be investigated:
  -- there is nothing to look at.
  CONSTRAINT incidents_needs_context CHECK (booking_id IS NOT NULL OR slot_id IS NOT NULL)
);

CREATE INDEX incidents_operator_idx ON incidents (operator_id, created_at DESC);
-- What an operations screen opens on: escalated and not yet acknowledged.
CREATE INDEX incidents_unacknowledged_idx
  ON incidents (created_at)
  WHERE acknowledged_at IS NULL;

-- -----------------------------------------------------------------------------
-- Privileges
--
-- Ordinary tables: a dispute changes status and an incident is acknowledged.
-- Deletion is withheld all the same — a dispute is the record of a decision
-- about money, and an incident may be the only trace of a safety event.
-- -----------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON disputes          TO aslivo_app;
GRANT SELECT, INSERT, UPDATE ON dispute_messages  TO aslivo_app;
GRANT SELECT, INSERT, UPDATE ON dispute_evidence  TO aslivo_app;
GRANT SELECT, INSERT, UPDATE ON incidents         TO aslivo_app;

REVOKE DELETE ON disputes         FROM aslivo_app;
REVOKE DELETE ON dispute_messages FROM aslivo_app;
REVOKE DELETE ON dispute_evidence FROM aslivo_app;
REVOKE DELETE ON incidents        FROM aslivo_app;

CREATE TRIGGER disputes_touch_updated_at
  BEFORE UPDATE ON disputes
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER incidents_touch_updated_at
  BEFORE UPDATE ON incidents
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
