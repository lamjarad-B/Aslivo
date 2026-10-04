-- Refunds become a queue, and an order remembers which payment bought it.
--
-- Until now a refund was asked of the provider *before* anything was written,
-- and only on the one path that cancelled a line. Three other paths decided
-- that money was owed back and then moved nothing:
--
--   * a line whose seat was gone by the time the payment landed — the amount
--     was computed, logged, and left with the platform;
--   * a capture arriving on an order already closed (abandoned, reaped) or
--     already paid by another attempt — the traveller charged for nothing;
--   * a dispute resolved with a refund — written to the ledger, never paid.
--
-- A `refunds` row is now written in the same transaction as the decision, with
-- `executed_at` null, and executed afterwards against the provider that took
-- the money. A provider outage leaves the row pending and retried rather than
-- the decision lost; the idempotency key, unique since Phase 2, is what makes
-- the decision impossible to take twice.

ALTER TABLE "refunds"
  ADD COLUMN "attempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN "last_error" text,
  -- When the next try is due. Backed off after each refusal, so a provider
  -- that is down is not asked again every minute for a day.
  ADD COLUMN "next_attempt_at" timestamptz NOT NULL DEFAULT now();

ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_attempts_non_negative" CHECK ("attempts" >= 0);

CREATE INDEX "refunds_pending_idx" ON "refunds" ("next_attempt_at")
  WHERE "executed_at" IS NULL;

COMMENT ON COLUMN "refunds"."executed_at" IS
  'Null while the refund is owed but not yet accepted by the provider. The row '
  'is the decision; this column is the money actually moving.';

-- The payment whose capture confirmed the order.
--
-- Without it a second capture on the same order is indistinguishable from a
-- redelivery of the first: both find the order already confirmed. One is a
-- duplicate to ignore, the other a second charge to refund.
ALTER TABLE "orders"
  ADD COLUMN "settled_by_payment_id" uuid REFERENCES "payments" ("id");
