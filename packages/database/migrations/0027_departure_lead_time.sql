-- The booking lead time follows the departure, and departures leave on time.
--
-- `availability_rules.cutoff_minutes` was collected from every operator and
-- read by nothing: a departure stayed bookable until the minute it left. The
-- rule a departure came from is not recorded on it — and a single departure has
-- no rule at all — so the value is carried by the departure itself, where the
-- one query that sells it can see it.
--
-- Zero by default: a departure nobody gave a lead time to keeps selling exactly
-- as it did.
ALTER TABLE "availability_slots"
  ADD COLUMN "cutoff_minutes" integer NOT NULL DEFAULT 0;

ALTER TABLE "availability_slots"
  ADD CONSTRAINT "availability_slots_cutoff_non_negative" CHECK ("cutoff_minutes" >= 0);

COMMENT ON COLUMN "availability_slots"."cutoff_minutes" IS
  'Minutes before departure at which booking closes. Copied from the pattern '
  'the departure was generated from, so changing the pattern later never moves '
  'the terms of a departure already on sale.';

-- Repair the departures the weekly generator stored at the wrong hour.
--
-- `generate_series` over two dates yields a `timestamptz`, so the local-time
-- conversion ran the wrong way round and a nine o'clock departure was stored as
-- eleven. The generator inserted its rows right after its rule, which is how
-- they are told apart from departures typed one by one.
--
-- Only a departure nobody has booked is moved. One with a traveller on it was
-- sold at the hour the voucher shows, and changing that silently is worse than
-- the error; those are counted below for somebody to settle with the operator.
CREATE TEMP TABLE misplaced_departures ON COMMIT DROP AS
SELECT DISTINCT ON (s.id)
       s.id,
       -- The hour the operator typed, as a wall clock.
       ((s.starts_at AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Casablanca')
         AT TIME ZONE 'UTC' AS intended_local,
       (s.capacity_booked > 0 OR s.capacity_held > 0 OR s.capacity_external > 0
        OR EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.id)) AS committed
FROM availability_slots s
JOIN availability_rules r
  ON r.experience_id = s.experience_id
 AND s.created_at BETWEEN r.created_at AND r.created_at + interval '1 minute'
 AND s.capacity_total = r.capacity
 AND ((((s.starts_at AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Casablanca') AT TIME ZONE 'UTC')::date BETWEEN r.valid_from AND r.valid_to
 OR (s.starts_at AT TIME ZONE 'Africa/Casablanca')::date BETWEEN r.valid_from AND r.valid_to)
WHERE s.starts_at > now()
  -- Undoing the double conversion lands exactly on the hour the operator typed…
  AND (((s.starts_at AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Casablanca')
        AT TIME ZONE 'UTC')::time = r.start_time
  -- …and the stored hour is not already that one.
  AND (s.starts_at AT TIME ZONE 'Africa/Casablanca')::time <> r.start_time
ORDER BY s.id, r.created_at DESC;

DO $$
DECLARE
  sold int;
BEGIN
  SELECT count(*) INTO sold FROM misplaced_departures WHERE committed;
  IF sold > 0 THEN
    RAISE WARNING '% generated departure(s) stored at the wrong hour already have bookings and were left as they are. Check the hour with the operator.', sold;
  END IF;
END
$$;

UPDATE availability_slots s
SET starts_at = m.intended_local AT TIME ZONE 'Africa/Casablanca'
FROM misplaced_departures m
WHERE m.id = s.id AND NOT m.committed
  AND NOT EXISTS (
    SELECT 1 FROM availability_slots other
    WHERE other.experience_id = s.experience_id AND other.id <> s.id
      AND other.starts_at = m.intended_local AT TIME ZONE 'Africa/Casablanca'
  );

WITH matches AS (
SELECT DISTINCT ON (s.id) s.id, r.cutoff_minutes
FROM availability_slots s JOIN availability_rules r
 ON r.experience_id = s.experience_id AND s.capacity_total = r.capacity
 AND s.created_at BETWEEN r.created_at AND r.created_at + interval '1 minute'
LEFT JOIN misplaced_departures m ON m.id=s.id
WHERE s.starts_at>now() AND coalesce(m.intended_local,s.starts_at AT TIME ZONE 'Africa/Casablanca')::time = r.start_time
AND coalesce(m.intended_local,s.starts_at AT TIME ZONE 'Africa/Casablanca')::date BETWEEN r.valid_from AND r.valid_to
AND extract(isodow FROM coalesce(m.intended_local,s.starts_at AT TIME ZONE 'Africa/Casablanca'))::int = ANY(r.days_of_week)
ORDER BY s.id, r.created_at DESC
)
UPDATE availability_slots s SET cutoff_minutes = m.cutoff_minutes FROM matches m WHERE m.id=s.id;

-- Why a listing came back.
--
-- A refusal has always required a reason, and the reason went to the audit log,
-- where the one person who needed it cannot read. It is kept on the listing
-- until the next submission.
ALTER TABLE "experiences" ADD COLUMN "review_note" text;

COMMENT ON COLUMN "experiences"."review_note" IS
  'Shown to the operator: why the listing was returned or withdrawn. Cleared '
  'when it is submitted again.';
