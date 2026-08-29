-- Marketing spend: attribution, and no overlapping periods.
--
-- The table already exists. What it lacks is the constraint that makes the
-- figures usable: nothing stops two rows describing overlapping periods for the
-- same channel. Any query summing spend to compute cost per booking would count
-- the overlap twice, making the channel look up to twice as expensive as it is
-- — and the marketing plan's rule (stop a channel above 34 MAD per booking)
-- would then stop a channel that was working.
--
-- The failure is silent: both rows look correct on their own, and the total is
-- wrong only when read together. So it is made unstorable rather than checked.

-- Who entered the figure.
--
-- These are numbers a person reads off four advertising dashboards once a week.
-- They get questioned, and a figure with no attribution cannot be checked
-- against anything.
ALTER TABLE marketing_spend
  ADD COLUMN recorded_by uuid REFERENCES admin_users (id);

COMMENT ON COLUMN marketing_spend.recorded_by IS
  'Which member of staff entered this figure. Hand-entered estimates get questioned; attribution is what answers.';

-- btree_gist is what lets a plain equality column sit in the same EXCLUDE
-- constraint as a range. Already installed for pricing_rules_no_overlap.
ALTER TABLE marketing_spend
  ADD CONSTRAINT marketing_spend_no_overlap
  EXCLUDE USING gist (
    channel WITH =,
    -- Inclusive on both ends: a period is entered as the dates it covers, so a
    -- week ending Sunday and the next starting Monday must not be read as
    -- touching.
    daterange(period_start, period_end, '[]') WITH &&
  );

COMMENT ON CONSTRAINT marketing_spend_no_overlap ON marketing_spend IS
  'Makes overlapping spend periods for one channel unstorable. Overlapping rows would be summed, doubling the spend and inverting the cost-per-booking decision.';

-- Reading spend for a period is the common query, and it filters on the range.
CREATE INDEX marketing_spend_period_idx
  ON marketing_spend (period_start DESC, period_end DESC);

-- Deliberately NOT append-only.
--
-- Unlike the ledger, this is an estimate that gets corrected. Freezing it would
-- leave a typo beside its correction with nothing saying which to trust.
