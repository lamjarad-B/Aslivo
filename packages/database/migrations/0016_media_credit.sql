-- =============================================================================
-- 0016 — Photograph credit
--
-- A marketplace does not own the photographs it publishes. An operator may have
-- licensed one from a photographer, and the licence usually requires the credit
-- to appear beside the image — not in a file somewhere.
--
-- Nullable, because most operator photographs are the operator's own and need
-- no line. What it must not be is absent: a credit that has nowhere to live
-- becomes a credit nobody displays, and the obligation is on whoever publishes.
-- =============================================================================

ALTER TABLE experience_media ADD COLUMN credit text;

COMMENT ON COLUMN experience_media.credit IS
  'Attribution shown beside the photograph. Null when the operator owns it.';
