-- Which booking conditions a traveller accepted, and when.
--
-- The funnel took money without the traveller ever being shown the terms of
-- the sale: the "Conditions générales" link in the footer pointed at the home
-- page. Accepting them is now a required step of every web order, and the
-- order records the version accepted — the text will change, and a dispute
-- about a booking made in March is decided on the conditions of March.
--
-- Nullable: desk and back-office orders are taken by a person on the guest's
-- behalf, and orders placed before this migration accepted nothing.

ALTER TABLE "orders"
  ADD COLUMN "terms_accepted_at" timestamptz,
  ADD COLUMN "terms_version" text;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_terms_are_complete"
  CHECK (("terms_accepted_at" IS NULL) = ("terms_version" IS NULL));
