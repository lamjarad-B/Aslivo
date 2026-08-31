-- Deterministic seasonal pricing (EF-109).
--
-- The schema has said since Phase 2 that overlapping seasonal rules must be
-- "impossible rather than merely discouraged", and the exclusion constraint it
-- promised was never written. Without it, two rules covering the same date for
-- the same audience at the same priority make the resolved price depend on the
-- planner's choice of row order — which is to say, on nothing anybody decided.
-- The failure is silent, and it is a wrong price charged.
--
-- What is forbidden is exactly the ambiguous case: same experience, same
-- audience, same priority, overlapping validity. Two rules at *different*
-- priorities are allowed to overlap, because that is how a high-season rate is
-- laid over a base rate — the resolution is stated, not guessed.
--
-- NULL validity means "always", so it is normalised to an infinite bound here.
-- Treating a NULL as "no opinion" would let an unbounded base rule sit
-- underneath a second unbounded base rule, which is the very collision this
-- exists to stop.

-- Fail early and legibly rather than at the ALTER. A constraint violation on
-- twelve thousand rows reports one pair; this reports every pair, which is what
-- somebody actually has to go and fix.
DO $$
DECLARE
  conflicts int;
BEGIN
  SELECT count(*) INTO conflicts
  FROM pricing_rules a
  JOIN pricing_rules b
    ON b.id > a.id
   AND b.experience_id = a.experience_id
   AND b.audience = a.audience
   AND b.priority = a.priority
   AND daterange(coalesce(a.valid_from, '-infinity'), coalesce(a.valid_to, 'infinity'), '[]')
       && daterange(coalesce(b.valid_from, '-infinity'), coalesce(b.valid_to, 'infinity'), '[]');

  IF conflicts > 0 THEN
    RAISE EXCEPTION
      'Cannot enforce deterministic pricing: % overlapping rule pair(s) share an experience, audience and priority. Raise the priority of the more specific rule, or narrow its validity, before migrating.',
      conflicts;
  END IF;
END
$$;

-- btree_gist is what lets equality columns sit in the same EXCLUDE as a range;
-- enabled by an earlier migration, asserted here so this one reads on its own.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "pricing_rules"
  ADD CONSTRAINT "pricing_rules_no_ambiguous_overlap"
  EXCLUDE USING gist (
    "experience_id" WITH =,
    "audience" WITH =,
    "priority" WITH =,
    daterange(coalesce("valid_from", '-infinity'), coalesce("valid_to", 'infinity'), '[]') WITH &&
  );

COMMENT ON CONSTRAINT "pricing_rules_no_ambiguous_overlap" ON "pricing_rules" IS
  'EF-109. Two rules may overlap in time only at different priorities, where '
  'resolution is stated. At the same priority the resolved price would depend '
  'on row order, and the wrong price would be charged with nothing in any log.';
