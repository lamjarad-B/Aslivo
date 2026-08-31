-- Privatisable experiences (EF-110).
--
-- A private booking is one party taking the whole departure: a family who want
-- the cookery class to themselves, a couple who do not want to share the
-- four-by-four. It is a real product with a real price, and it is the one an
-- operator can charge most for.
--
-- Two things it needs, and they are separate.
--
-- The **price** is a pricing rule, at a new audience. Audience was designed as
-- the extension point for exactly this — "le tarif résident devient des lignes,
-- pas du schéma" — and it means the resolution, the priority and the seasonal
-- windows all work unchanged, and the audience is already recorded on the
-- booking's frozen breakdown, so a private sale is legible for ever after.
--
-- The **capacity** is the whole slot. That is not a pricing matter and is not
-- expressed here: it is enforced where seats are, under the same lock every
-- other booking takes.
--
-- One consequence stated plainly, because it is the failure mode: PRIVATE must
-- never fall back to the standard rate the way RESIDENT_MA does. A fallback
-- would sell exclusivity over a twelve-seat minibus for the price of two seats.
-- The domain refuses instead, and this migration is why that refusal has
-- something to refuse against.

ALTER TYPE "public"."pricing_audience" ADD VALUE IF NOT EXISTS 'PRIVATE';

ALTER TABLE "experiences"
  ADD COLUMN "privatisable" boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN "experiences"."privatisable" IS
  'EF-110. The operator offers this departure privately. Independent of whether '
  'a PRIVATE pricing rule exists: both are required to sell one, and the flag '
  'is what an operator switches off for a season without deleting their price.';
