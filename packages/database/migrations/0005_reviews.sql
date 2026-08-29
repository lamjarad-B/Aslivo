-- =============================================================================
-- Phase 15 — reviews and reputation
--
-- Two guarantees live here rather than in the application, because both are
-- rules an operator has a direct incentive to work around:
--
--   * one review per booking, enforced by a unique constraint;
--   * no review is ever deleted (RG-251), enforced by revoking DELETE from the
--     application role and by a trigger that survives a future mistaken grant.
--
-- Reviews are not append-only: a status changes under moderation, and an
-- operator has a right of reply. Only deletion is impossible.
-- =============================================================================

CREATE TYPE review_status AS ENUM ('PUBLISHED', 'PENDING', 'REJECTED');

CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- One review per booking, and a booking is one traveller on one departure.
  -- Unique rather than checked in code: "have they already reviewed this?" is
  -- a race between two submissions from the same tab.
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings (id),

  -- Denormalised from the booking so the catalogue can aggregate without
  -- joining three tables on every page, and so a review survives as evidence
  -- of who it was about.
  experience_id uuid NOT NULL REFERENCES experiences (id),
  operator_id   uuid NOT NULL REFERENCES operators (id),
  customer_id   uuid NOT NULL REFERENCES customers (id),

  rating integer NOT NULL,

  -- Four separate columns rather than one jsonb: a CHECK can hold the range,
  -- an index can serve a filter, and a typo in a key cannot silently create a
  -- fifth criterion nobody reads.
  rating_value_for_money integer,
  rating_guide           integer,
  rating_organisation    integer,
  rating_accuracy        integer,

  title text,
  body  text,

  status review_status NOT NULL DEFAULT 'PUBLISHED',

  -- Moderation. The reason is required by a CHECK whenever the status is
  -- REJECTED: refusing someone's account of their own day out is a real act,
  -- and one that cannot be explained later should not be taken.
  moderation_reason text,
  moderated_by      uuid,
  moderated_at      timestamptz,

  -- Right of reply (EF-252). One reply, from the operator, kept beside the
  -- review rather than in a thread: a conversation belongs in a dispute.
  operator_reply    text,
  operator_replied_at timestamptz,

  -- When the traveller wrote it, which is what the recency weighting reads.
  -- Distinct from created_at so a backfill cannot silently make old reviews
  -- look new and hand them full weight.
  submitted_at timestamptz NOT NULL DEFAULT now(),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT reviews_rating_range CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT reviews_detailed_range CHECK (
    (rating_value_for_money IS NULL OR rating_value_for_money BETWEEN 1 AND 5) AND
    (rating_guide           IS NULL OR rating_guide           BETWEEN 1 AND 5) AND
    (rating_organisation    IS NULL OR rating_organisation    BETWEEN 1 AND 5) AND
    (rating_accuracy        IS NULL OR rating_accuracy        BETWEEN 1 AND 5)
  ),
  -- A rejection with no reason is not reviewable afterwards, by a moderator's
  -- colleague or by a regulator.
  CONSTRAINT reviews_rejection_needs_reason CHECK (
    status <> 'REJECTED' OR (moderation_reason IS NOT NULL AND length(trim(moderation_reason)) > 0)
  ),
  CONSTRAINT reviews_reply_needs_date CHECK (
    (operator_reply IS NULL) = (operator_replied_at IS NULL)
  )
);

-- The catalogue's aggregate: published reviews for one experience, newest
-- first. Partial, because rejected and pending rows are never aggregated and
-- indexing them would only make the index larger.
CREATE INDEX reviews_experience_published_idx
  ON reviews (experience_id, submitted_at DESC)
  WHERE status = 'PUBLISHED';

CREATE INDEX reviews_operator_published_idx
  ON reviews (operator_id, submitted_at DESC)
  WHERE status = 'PUBLISHED';

-- The moderation queue.
CREATE INDEX reviews_pending_idx ON reviews (created_at) WHERE status = 'PENDING';

COMMENT ON COLUMN reviews.submitted_at IS
  'When the traveller wrote it. Drives the recency weighting; deliberately not '
  'created_at, so a backfill cannot hand old reviews full weight.';

-- -----------------------------------------------------------------------------
-- Photos
-- -----------------------------------------------------------------------------

CREATE TABLE review_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- No ON DELETE clause: a review is never deleted, so a cascade would only
  -- suggest a path that does not exist.
  review_id uuid NOT NULL REFERENCES reviews (id),
  file_url text NOT NULL,
  -- Same discipline as operator documents: the hash is what proves the file
  -- served is the file that was reviewed.
  file_hash_sha256 text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX review_photos_review_idx ON review_photos (review_id, sort_order);

-- -----------------------------------------------------------------------------
-- RG-251 — no review is deleted, ever
--
-- The application role loses DELETE outright. Moderation's strongest action is
-- REJECT, which hides a review and stops it counting while keeping the row, so
-- the decision stays answerable. A catalogue where operators can make
-- inconvenient reviews disappear is worth nothing to a traveller.
--
-- UPDATE is kept: moderation changes a status, and an operator has a right of
-- reply. Only removal is impossible.
-- -----------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON reviews TO aslivo_app;
GRANT SELECT, INSERT, UPDATE ON review_photos TO aslivo_app;
REVOKE DELETE ON reviews FROM aslivo_app;
REVOKE DELETE ON review_photos FROM aslivo_app;

CREATE OR REPLACE FUNCTION reject_review_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'Reviews are never deleted (RG-251). Reject it through moderation, with a reason.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION reject_review_deletion() IS
  'Defence in depth for RG-251. The REVOKE above is the primary control; this '
  'keeps the rule enforced if a future migration mistakenly re-grants DELETE.';

CREATE TRIGGER reviews_no_delete
  BEFORE DELETE ON reviews
  FOR EACH ROW EXECUTE FUNCTION reject_review_deletion();

-- Deleting a photo would empty a review of its evidence while leaving the text
-- standing, which is the same removal by another route.
CREATE TRIGGER review_photos_no_delete
  BEFORE DELETE ON review_photos
  FOR EACH ROW EXECUTE FUNCTION reject_review_deletion();

CREATE TRIGGER reviews_touch_updated_at
  BEFORE UPDATE ON reviews
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
