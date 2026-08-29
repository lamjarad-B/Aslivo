-- =============================================================================
-- Phase 8 — a released hold must give its idempotency key back
--
-- `capacity_holds_idempotency_unique` was unconditional, so a key belonged to
-- its hold for ever — including after the hold was released.
--
-- What that meant in practice: a checkout whose first attempt failed after the
-- seats were held could never be retried. The seats came back, the client
-- retried with the same key exactly as designed, and the insert collided with
-- a released row. Every retry after any failure was refused, permanently, and
-- the traveller's only way forward was to start over from a new basket.
--
-- The invariant the constraint exists for is "one *live* hold per intent", not
-- "one row ever". A released hold is not live: its seats are back in the pool
-- and re-taking them is precisely what a retry should do. The lookup in
-- `holdCart` has always filtered on `released_at IS NULL`; the constraint now
-- agrees with it.
-- =============================================================================

ALTER TABLE capacity_holds DROP CONSTRAINT capacity_holds_idempotency_unique;

CREATE UNIQUE INDEX capacity_holds_live_idempotency_unique
  ON capacity_holds (idempotency_key)
  WHERE idempotency_key IS NOT NULL AND released_at IS NULL;

COMMENT ON INDEX capacity_holds_live_idempotency_unique IS
  'One live hold per idempotency key. Partial on released_at so a retry after '
  'a failed checkout can re-take the seats that were given back — the '
  'unconditional constraint this replaces made any such retry impossible.';
