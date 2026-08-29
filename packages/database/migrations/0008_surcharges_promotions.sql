-- =============================================================================
-- Phase 17 — date surcharges and promotional codes
--
-- Both move what a traveller pays. Neither may move what the operator is paid,
-- unless the operator chose the campaign: an operator who discovers a marketing
-- decision reduced their payout stops trusting the platform, and operator trust
-- is the asset the model rests on.
-- =============================================================================

CREATE TYPE promotion_funding AS ENUM ('PLATFORM', 'OPERATOR', 'SHARED');

-- -----------------------------------------------------------------------------
-- Date surcharges (EF-110)
--
-- Distinct from a seasonal pricing rule. A season is a period with its own
-- price list; a surcharge is "this weekend costs fifteen percent more" without
-- restating every fare. Expressing New Year's Eve as a full pricing rule would
-- mean duplicating the adult, child, infant and group prices to change one
-- number, and keeping the copies in step for ever.
-- -----------------------------------------------------------------------------

CREATE TABLE date_surcharges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  experience_id uuid NOT NULL REFERENCES experiences (id) ON DELETE CASCADE,

  label text NOT NULL,

  -- Inclusive on both ends. A premium that silently skips its own first day is
  -- one nobody can reason about.
  valid_from date NOT NULL,
  valid_to   date NOT NULL,

  rate_bps      integer,
  amount_cents  integer,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT date_surcharges_window_ordered CHECK (valid_from <= valid_to),
  -- Exactly one of the two. A surcharge that is both a rate and an amount has
  -- no defined value, and one that is neither is a row that does nothing.
  CONSTRAINT date_surcharges_one_measure CHECK (
    (rate_bps IS NULL) <> (amount_cents IS NULL)
  ),
  CONSTRAINT date_surcharges_rate_range CHECK (
    rate_bps IS NULL OR (rate_bps > 0 AND rate_bps <= 10000)
  ),
  CONSTRAINT date_surcharges_amount_positive CHECK (
    amount_cents IS NULL OR amount_cents > 0
  )
);

-- The same guarantee pricing rules have, for the same reason: two applicable
-- premiums on one date make the price ambiguous, and an ambiguous price means
-- the customer is charged the wrong amount. Made unstorable rather than merely
-- discouraged.
ALTER TABLE date_surcharges
  ADD CONSTRAINT date_surcharges_no_overlap
  EXCLUDE USING gist (
    experience_id WITH =,
    daterange(valid_from, valid_to, '[]') WITH &&
  );

CREATE INDEX date_surcharges_experience_idx ON date_surcharges (experience_id, valid_from);

-- -----------------------------------------------------------------------------
-- Promotions (EF-168, EF-303)
-- -----------------------------------------------------------------------------

CREATE TABLE promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  /**
   * Stored upper-cased and compared that way.
   *
   * A traveller typing their code in lower case is not making a mistake, and
   * refusing them is a support ticket for nothing.
   */
  code text NOT NULL UNIQUE,
  label text NOT NULL,

  rate_bps     integer,
  amount_cents integer,

  valid_from timestamptz,
  valid_to   timestamptz,

  /** Null means unlimited. */
  max_redemptions integer,
  redemptions     integer NOT NULL DEFAULT 0,

  min_order_cents integer,

  /** Restricted to one experience, or platform-wide when null. */
  experience_id uuid REFERENCES experiences (id),

  funding promotion_funding NOT NULL DEFAULT 'PLATFORM',
  /** Under SHARED, the operator's share in basis points of the discount. */
  operator_funded_bps integer NOT NULL DEFAULT 0,

  active boolean NOT NULL DEFAULT true,

  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT promotions_code_upper CHECK (code = upper(code)),
  CONSTRAINT promotions_one_measure CHECK ((rate_bps IS NULL) <> (amount_cents IS NULL)),
  CONSTRAINT promotions_rate_range CHECK (
    rate_bps IS NULL OR (rate_bps > 0 AND rate_bps <= 10000)
  ),
  CONSTRAINT promotions_amount_positive CHECK (amount_cents IS NULL OR amount_cents > 0),
  CONSTRAINT promotions_redemptions_non_negative CHECK (redemptions >= 0),
  CONSTRAINT promotions_window_ordered CHECK (
    valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to
  ),
  CONSTRAINT promotions_operator_share_range CHECK (
    operator_funded_bps >= 0 AND operator_funded_bps <= 10000
  ),
  -- An operator share on a platform-funded campaign is a contradiction that
  -- would otherwise sit in the table waiting to be read by whichever query
  -- happens to trust it.
  CONSTRAINT promotions_share_matches_funding CHECK (
    (funding = 'SHARED' AND operator_funded_bps > 0)
    OR (funding <> 'SHARED' AND operator_funded_bps = 0)
  )
);

CREATE INDEX promotions_active_idx ON promotions (code) WHERE active;

-- -----------------------------------------------------------------------------
-- Redemptions
--
-- One row per use, so `redemptions` can be checked against reality rather than
-- trusted. A counter that drifts silently lets a capped campaign run past its
-- budget, and the budget is the whole point of capping it.
-- -----------------------------------------------------------------------------

CREATE TABLE promotion_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id uuid NOT NULL REFERENCES promotions (id),
  order_id uuid NOT NULL REFERENCES orders (id),

  discount_cents integer NOT NULL,
  platform_cents integer NOT NULL,
  operator_cents integer NOT NULL,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT promotion_redemptions_amounts_positive CHECK (
    discount_cents > 0 AND platform_cents >= 0 AND operator_cents >= 0
  ),
  -- The split has to add up. A discount whose parts do not sum to the whole is
  -- money unaccounted for on one side or the other.
  CONSTRAINT promotion_redemptions_split_balances CHECK (
    platform_cents + operator_cents = discount_cents
  )
);

-- One code per order. Stacking codes is a decision nobody has taken, and
-- allowing it by omission is how a campaign budget disappears in a weekend.
CREATE UNIQUE INDEX promotion_redemptions_one_per_order ON promotion_redemptions (order_id);

CREATE INDEX promotion_redemptions_promotion_idx
  ON promotion_redemptions (promotion_id, created_at);

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON date_surcharges TO aslivo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON promotions      TO aslivo_app;
-- A redemption is the record of a discount that was granted: it is not undone,
-- it is refunded.
GRANT SELECT, INSERT ON promotion_redemptions TO aslivo_app;
REVOKE UPDATE, DELETE ON promotion_redemptions FROM aslivo_app;

CREATE TRIGGER date_surcharges_touch_updated_at
  BEFORE UPDATE ON date_surcharges
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TRIGGER promotions_touch_updated_at
  BEFORE UPDATE ON promotions
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
