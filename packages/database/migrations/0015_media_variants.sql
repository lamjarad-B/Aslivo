-- =============================================================================
-- 0015 — Responsive variants for experience photographs
--
-- Acceptance criterion 4. The photographic charter enforces a *minimum* of
-- 1600 px on the long edge, and the catalogue renders those files into a grid
-- track of about 200 CSS pixels. Every visitor therefore downloads roughly
-- sixty times the pixels their screen shows, five times over on a listing page.
-- That is the Largest Contentful Paint, and no amount of server speed offsets
-- it: the API answers in 42 ms and the phone still waits on the image.
--
-- Variants are generated once, in the worker, and stored beside the original.
-- The alternative — resizing per request through the application — would put
-- the whole catalogue's image traffic on the server that has to answer inside
-- ENF-04's budget.
-- =============================================================================

-- The storage key, kept alongside the public URL rather than derived from it.
--
-- Deriving it means parsing the URL back through whatever S3_PUBLIC_URL was set
-- to at upload time. Change the public origin — move to a CDN, which is the
-- expected end state — and every derivation silently starts pointing at objects
-- that are not there.
ALTER TABLE experience_media ADD COLUMN storage_key text;

-- What the worker produced: an array of {format, width, url, bytes}.
--
-- jsonb rather than a child table because these rows are written once, read as
-- a whole, and never queried by their contents. A join per photograph on every
-- catalogue page would cost more than it could ever return.
ALTER TABLE experience_media
  ADD COLUMN variants jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE experience_media ADD COLUMN variants_generated_at timestamptz;

-- An empty array is not "no variants wanted"; it is "not generated yet", and
-- the catalogue falls back to the original. Distinguishing the two states is
-- what lets a photograph go live immediately and get lighter a minute later,
-- rather than being invisible until the encoder catches up.
COMMENT ON COLUMN experience_media.variants IS
  'Generated renditions. Empty means not yet generated — serve the original.';

-- Finds the backlog: photographs still waiting for their variants. Partial, so
-- it holds only the work outstanding rather than the whole catalogue.
CREATE INDEX experience_media_pending_variants_idx
  ON experience_media (id)
  WHERE variants_generated_at IS NULL AND type = 'PHOTO';

-- No GRANT here on purpose. `experience_media` is not append-only — it is not
-- among the tables 0001 revokes UPDATE on — so the application role can already
-- write these columns. Adding a column-level grant beside an existing
-- table-level one would read as a restriction that is not actually in force.
