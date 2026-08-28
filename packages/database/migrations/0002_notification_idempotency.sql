-- Notification idempotency.
--
-- A reminder job that retries — after a worker restart, a Redis reconnection,
-- or two workers racing on the same due window — must not message the customer
-- twice. Application-side "have I sent this already?" checks cannot provide
-- that: between the read and the write there is a window in which a second
-- worker reads the same answer.
--
-- The guarantee therefore lives in the database. Each notification carries a
-- key derived from what it is about (booking and reminder kind), and the unique
-- index makes a duplicate send an insert conflict rather than a second message.
-- The sender then does its work only if the insert actually claimed the row.

ALTER TABLE notifications ADD COLUMN dedupe_key text;

-- Partial, so ad-hoc notifications with no natural key (a back-office message
-- sent by hand) are still allowed and simply carry no key.
CREATE UNIQUE INDEX notifications_dedupe_key_unique
  ON notifications (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

COMMENT ON COLUMN notifications.dedupe_key IS
  'Stable key identifying what this notification is about, e.g. booking:<id>:J_MINUS_2. Unique when present: the database, not the worker, guarantees at-most-once delivery.';

-- Which booking a notification concerns.
--
-- Recipient alone is not enough to identify a reminder: the same customer may
-- hold several bookings, and a reminder for one must not suppress the other.
ALTER TABLE notifications
  ADD COLUMN booking_id uuid REFERENCES bookings (id);

CREATE INDEX notifications_booking_idx ON notifications (booking_id);

-- Delivery attempts.
--
-- Distinguishes "never tried" from "tried and failed repeatedly", which is what
-- separates a transient outage from a wrong address that will never work.
ALTER TABLE notifications ADD COLUMN attempts integer NOT NULL DEFAULT 0;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_attempts_non_negative CHECK (attempts >= 0);

-- Claim lease.
--
-- A unique key alone gives at-most-once only if a failed attempt is never
-- retried, which is not acceptable: a mail server that was briefly down would
-- silently cost the traveller their departure reminder. But simply allowing a
-- retry reopens the double-send window — two workers both see sent_at IS NULL
-- and both send.
--
-- So a claim is a lease. Taking it moves claimed_until into the future inside
-- the same statement that conflicts on the key, and the row lock that
-- ON CONFLICT DO UPDATE acquires serialises the two workers: the second
-- re-evaluates its condition against the updated row, sees a live lease, and
-- gets nothing back. The lease expires so a worker that dies mid-send does not
-- strand the notification forever.
ALTER TABLE notifications
  ADD COLUMN claimed_until timestamptz NOT NULL DEFAULT '-infinity';

COMMENT ON COLUMN notifications.claimed_until IS
  'Lease held by the worker currently attempting delivery. In the past means unclaimed. Prevents two workers sending the same notification while still allowing a retry after a crash.';

-- Finds notifications still owed to someone: unsent, unclaimed, not yet given up on.
CREATE INDEX notifications_retryable_idx
  ON notifications (claimed_until)
  WHERE sent_at IS NULL;

-- The application role writes notifications; it already holds the table-level
-- grants, and adding columns does not change them.
