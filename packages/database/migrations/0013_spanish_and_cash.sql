-- =============================================================================
-- Phase 20 — Spanish (EF-323) and automated cash reconciliation (EF-211b)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- EF-323 — Spanish alternative text
--
-- `experience_i18n` already carries Spanish: its `lang` column is the `language`
-- enum, which has held 'es' since Phase 2. Media did not — alt text lived in two
-- hard-coded columns.
--
-- Serving a Spanish page whose images describe themselves in French is a
-- WCAG 1.1.1 failure, not a cosmetic gap: a screen reader announces the alt in
-- the page's declared language, so a French string under `lang="es"` is read
-- aloud with Spanish phonetics and is unintelligible.
-- -----------------------------------------------------------------------------

ALTER TABLE experience_media ADD COLUMN alt_es text;

COMMENT ON COLUMN experience_media.alt_es IS
  'Spanish alternative text. A missing value falls back to French in the query, '
  'which is a content gap rather than a reason to serve an image with no alt.';

-- -----------------------------------------------------------------------------
-- EF-211b — cash collected on site
--
-- `cash_collections` has existed since Phase 2 and nothing has ever written to
-- it or read from it. The ledger's CASH_OFFSET entry already nets the money off
-- the operator's next payout, which is what makes acceptance criterion 11 hold
-- — but it records an *expectation*, posted the moment the booking is
-- confirmed. Nothing until now recorded whether the money was actually handed
-- over, and nothing surfaced the cases where it was not.
--
-- Two columns turn the table from a record into a control.
-- -----------------------------------------------------------------------------

ALTER TABLE cash_collections
  -- One collection per booking, so a replayed confirmation cannot declare the
  -- same cash twice. Enforced below rather than trusted: the confirmation path
  -- is reached from a webhook, which providers redeliver by design.
  ADD COLUMN booking_reference text,

  -- Why a collection could not be reconciled automatically.
  --
  -- Written by the sweep, read by a person. A status alone says a human must
  -- look; this says what they are looking for, which is the difference between
  -- a queue somebody works and a queue somebody stops opening.
  ADD COLUMN discrepancy_reason text;

CREATE UNIQUE INDEX cash_collections_booking_unique ON cash_collections (booking_id);

-- The sweep's working set: what is still outstanding.
--
-- Partial, because reconciled collections accumulate for the life of the
-- platform and the sweep never looks at them again. Without it the nightly job
-- scans every cash booking ever taken, and gets slower every night.
CREATE INDEX cash_collections_outstanding_idx
  ON cash_collections (declared_at)
  WHERE status = 'DECLARED';

COMMENT ON COLUMN cash_collections.discrepancy_reason IS
  'Why the nightly sweep could not settle this collection. Read by a person: a '
  'status says somebody must look, this says what for.';
