-- =============================================================================
-- Phase 18 — extended hotel network
--
-- The white-label widget (EF-239), the establishment dashboard (EF-237), the
-- house selection (EF-238) and the pre-arrival message (EF-240).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Widget (EF-239)
--
-- The widget runs on a domain the platform does not control, calling an API
-- that creates bookings. The only thing separating a legitimate embed from
-- anyone else's page is the origin the browser reports — and the browser is the
-- one party in the exchange that cannot lie about it. So the allow list is per
-- establishment, explicit, and has no wildcard: an establishment that cannot
-- name its own domains has not decided where its widget runs.
-- -----------------------------------------------------------------------------

ALTER TABLE hotels
  ADD COLUMN widget_enabled boolean NOT NULL DEFAULT false,
  /** Exact origins, scheme included. No wildcards, ever. */
  ADD COLUMN widget_origins text[] NOT NULL DEFAULT '{}',
  /** Theming, so the embed looks like the establishment's own page. */
  ADD COLUMN widget_theme jsonb NOT NULL DEFAULT '{}';

-- A widget that is enabled with nowhere to run is a configuration nobody
-- finished, and it would answer every origin with a refusal that looks like a
-- platform fault rather than a missing setting.
ALTER TABLE hotels
  ADD CONSTRAINT hotels_widget_needs_origins
  CHECK (NOT widget_enabled OR cardinality(widget_origins) > 0);

COMMENT ON COLUMN hotels.widget_origins IS
  'Exact browser origins permitted to embed this widget. Compared as parsed '
  'origins, never as strings: https://x.ma and https://x.ma:443 are the same, '
  'and https://x.ma.evil.test merely starts with an allowed value.';

-- -----------------------------------------------------------------------------
-- House selection (EF-238)
--
-- An establishment curates what its desk and its widget offer. Without this the
-- widget shows the whole catalogue for the city, which is not what a riad wants
-- on its own booking page.
-- -----------------------------------------------------------------------------

CREATE TABLE hotel_selections (
  hotel_id      uuid NOT NULL REFERENCES hotels (id) ON DELETE CASCADE,
  experience_id uuid NOT NULL REFERENCES experiences (id) ON DELETE CASCADE,

  /** Lower sorts first. Ties fall back to distance, as the desk search does. */
  sort_order integer NOT NULL DEFAULT 0,
  /** Shown to the guest as the establishment's own words, if set. */
  note text,

  created_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (hotel_id, experience_id)
);

CREATE INDEX hotel_selections_hotel_idx ON hotel_selections (hotel_id, sort_order);

-- -----------------------------------------------------------------------------
-- Pre-arrival message (EF-240)
--
-- **This table holds personal data about people who are not platform
-- customers.** An establishment uploads its arrival list; those guests have no
-- relationship with the platform and have not been asked anything. The
-- structure below is what makes the processing defensible, and none of it is
-- optional:
--
--   * `consent_basis` records why this person may be contacted at all, per
--     upload, rather than being assumed;
--   * `purge_after` is set on every row and enforced by a job — an arrival list
--     kept after the stay is a list nobody has a reason to hold;
--   * `opted_out_at` is honoured for ever, so a guest who refuses once is not
--     re-imported next month by the same hotel.
--
-- The legal groundwork — the processing agreement with each establishment and
-- the documented basis — is open question B9 and is **not** settled by this
-- schema. What the schema does is make it impossible to run the feature without
-- recording the answer.
-- -----------------------------------------------------------------------------

CREATE TYPE prearrival_consent_basis AS ENUM (
  /** The establishment states the guest agreed to partner offers at booking. */
  'HOTEL_BOOKING_CONSENT',
  /** A legitimate-interest assessment exists and is referenced in the upload. */
  'LEGITIMATE_INTEREST',
  /** The guest asked the establishment directly. */
  'GUEST_REQUEST'
);

CREATE TABLE prearrival_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id uuid NOT NULL REFERENCES hotels (id),

  uploaded_by uuid,
  consent_basis prearrival_consent_basis NOT NULL,
  /** Free text pointing at the agreement or assessment relied on. */
  consent_reference text NOT NULL,

  row_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT prearrival_batches_reference_present CHECK (length(trim(consent_reference)) > 0)
);

CREATE INDEX prearrival_batches_hotel_idx ON prearrival_batches (hotel_id, created_at DESC);

CREATE TABLE prearrival_guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES prearrival_batches (id),
  hotel_id uuid NOT NULL REFERENCES hotels (id),

  full_name text NOT NULL,
  /** E.164. One of the two contact columns must be present. */
  phone text,
  email text,
  language language NOT NULL DEFAULT 'fr',

  arrival_date date NOT NULL,
  departure_date date,

  /** Set when the J-5 message actually went out. */
  contacted_at timestamptz,
  /** Honoured for ever, across batches and across hotels. */
  opted_out_at timestamptz,

  /**
   * When this row must be gone.
   *
   * Required, and enforced by a job rather than left to a retention policy
   * document. A list kept past the stay is a list nobody has a reason to hold,
   * and "we meant to delete it" is not an answer to a regulator.
   */
  purge_after date NOT NULL,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT prearrival_guests_has_contact CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT prearrival_guests_stay_ordered CHECK (
    departure_date IS NULL OR departure_date >= arrival_date
  ),
  -- Long enough to send at J-5 and to answer a question after the stay, short
  -- enough that the platform is not quietly accumulating a guest list.
  CONSTRAINT prearrival_guests_purge_bounded CHECK (
    purge_after > arrival_date AND purge_after <= arrival_date + 90
  )
);

-- The J-5 sweep: who has not been contacted and has not refused.
CREATE INDEX prearrival_guests_due_idx
  ON prearrival_guests (arrival_date)
  WHERE contacted_at IS NULL AND opted_out_at IS NULL;

CREATE INDEX prearrival_guests_purge_idx ON prearrival_guests (purge_after);
CREATE INDEX prearrival_guests_hotel_idx ON prearrival_guests (hotel_id, arrival_date);

/**
 * A refusal that outlives the row it came from.
 *
 * `prearrival_guests` is purged, so an opt-out recorded only there disappears
 * with the stay and the same guest is contacted again after their next booking.
 * The contact is hashed: the platform needs to recognise a refusal, not to keep
 * a list of people who refused.
 */
CREATE TABLE prearrival_optouts (
  contact_hash text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE prearrival_optouts IS
  'Hashed contacts that must never be messaged again. Survives the purge of the '
  'guest rows, because a refusal that expires with the stay is not a refusal.';

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON hotel_selections     TO aslivo_app;
GRANT SELECT, INSERT, UPDATE          ON prearrival_batches  TO aslivo_app;
-- DELETE is granted here on purpose: the purge job is the point.
GRANT SELECT, INSERT, UPDATE, DELETE  ON prearrival_guests   TO aslivo_app;
-- An opt-out is never withdrawn on the platform's initiative.
GRANT SELECT, INSERT                  ON prearrival_optouts  TO aslivo_app;
REVOKE UPDATE, DELETE ON prearrival_optouts FROM aslivo_app;
