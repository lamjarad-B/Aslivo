-- =============================================================================
-- Phase 17 — self-service date change (EF-167)
--
-- A traveller's alternative today is to cancel and rebook. Inside the free
-- window that risks the new departure filling while they do it; outside it,
-- cancelling forfeits the whole amount. Both are worse for everyone than moving
-- the booking — an operator would rather run a full departure on Thursday than
-- an empty one on Wednesday and a refund.
-- =============================================================================

ALTER TABLE bookings
  -- Counted rather than inferred from the history table: the rule is "once",
  -- and deriving it from booking_events would make the limit depend on which
  -- events happened to be written.
  ADD COLUMN moves_used integer NOT NULL DEFAULT 0,
  ADD COLUMN last_moved_at timestamptz;

ALTER TABLE bookings
  ADD CONSTRAINT bookings_moves_non_negative CHECK (moves_used >= 0);

COMMENT ON COLUMN bookings.moves_used IS
  'Self-service date changes made by the traveller. A booking that moves '
  'repeatedly holds a seat on every departure it touches and lands on none.';
