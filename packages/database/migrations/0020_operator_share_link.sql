-- The operator's own share link (EF-206, RG-203).
--
-- "Lien de réservation partageable à commission nulle." An operator who brings
-- their own customer pays no commission on that booking — the platform's side
-- of the bargain for the operator putting Aslivo in their own bio, their own
-- flyer, their own WhatsApp broadcast. `computeCommission` has enforced the
-- rate since the pricing work; what did not exist was the link itself.
--
-- A random token, not the operator's id. Three consequences, all deliberate:
--
--   * The link exposes no internal identifier, so it cannot be used to probe
--     for other operators by editing it.
--   * It can be rotated. A link that reached somewhere it should not have —
--     a coupon aggregator, a competitor's page — is replaced without touching
--     anything else about the operator.
--   * It is unguessable, so nobody arrives at zero commission by accident.
--
-- What it is *not* is a secret. The whole point is that an operator publishes
-- it, and anybody who books through it pays that operator's zero rate. That is
-- the offer, not a leak. The boundary that matters is elsewhere and already
-- enforced: the zero rate applies to that operator's own experiences only, and
-- a concierge booking stays a concierge booking whatever link was used —
-- otherwise handing the link to a receptionist would rebuild the informal cash
-- arrangement the platform exists to replace, and strip the establishment of
-- its rebate on the way.

ALTER TABLE "operators"
  ADD COLUMN "share_token" text;

-- Backfilled for every operator that already exists, so the feature is
-- available the moment it ships rather than after somebody visits a page.
--
-- 24 bytes of `gen_random_bytes` in base64url: 192 bits, url-safe, and short
-- enough to read over the telephone if it ever has to be.
UPDATE "operators"
SET "share_token" = translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');

ALTER TABLE "operators"
  ALTER COLUMN "share_token" SET NOT NULL;

-- And a default, so every future operator has one the moment they register.
-- Generating it in the application instead would mean one code path that must
-- remember to, and a NOT NULL column that fails the day somebody adds a second
-- way to create an operator.
ALTER TABLE "operators"
  ALTER COLUMN "share_token"
  SET DEFAULT translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');

CREATE UNIQUE INDEX "operators_share_token_idx" ON "operators" ("share_token");
