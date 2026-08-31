-- Displayed currencies (EF-165, RG-164).
--
-- "Prix affiché dans la devise de l'utilisateur, encaissement en dirhams, taux
-- et marge affichés." Two of those three already held: everything is priced,
-- charged and settled in dirhams. What was missing was the display, and the
-- rate it would be computed from.
--
-- Rates are entered in the back office, by a person, and not fetched from a
-- feed. Three reasons, in order of weight:
--
--   1. A displayed price is a commercial commitment. If a feed moves 4 % on a
--      Tuesday afternoon, a rate nobody chose changes what every visitor is
--      quoted, and the first anyone hears of it is a complaint.
--   2. The margin over the reference rate is a pricing decision, and RG-164
--      requires it to be shown. A margin that follows an automatic rate is a
--      fee whose size nobody in the company can state.
--   3. A feed is an integration with an availability that this does not need.
--      Rates for a handful of currencies move slowly enough that a weekly entry
--      is honest, and a stale one is refused rather than guessed.
--
-- Which is why `updated_at` matters more than it looks: a rate past its
-- freshness window stops being offered at all. A converted price computed from
-- a rate from six weeks ago is worse than no converted price, because it looks
-- exactly as authoritative as a good one.

CREATE TABLE "fx_rates" (
  -- ISO 4217, and the key: one live rate per currency, replaced in place. The
  -- history of what was displayed is not kept here — what a customer was
  -- charged is in dirhams on their booking, which is the number that matters
  -- afterwards.
  "currency" char(3) PRIMARY KEY NOT NULL,

  /*
   * Units of the target currency for one dirham, before margin.
   *
   * numeric, not double precision. A binary float cannot represent 0.093
   * exactly, and a rate is multiplied by every price on every page.
   */
  "reference_rate" numeric(12, 6) NOT NULL,

  -- The margin over that rate, in basis points, shown to the customer beside
  -- the converted price. Never hidden — that is the whole of RG-164.
  "margin_bps" integer NOT NULL DEFAULT 0,

  -- Whether it is offered at all. A currency is disabled rather than deleted,
  -- so turning one off for a week does not lose the rate somebody researched.
  "enabled" boolean NOT NULL DEFAULT true,

  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "admin_users"("id"),

  CONSTRAINT "fx_rates_currency_iso" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "fx_rates_rate_positive" CHECK ("reference_rate" > 0),
  -- A margin is a margin, not a second price. Ten per cent is already a lot to
  -- have to display; the ceiling is there so a typo cannot quietly triple a
  -- quoted price, and the floor because a negative one would be a subsidy
  -- nobody authorised.
  CONSTRAINT "fx_rates_margin_range" CHECK ("margin_bps" BETWEEN 0 AND 1000),
  -- Dirhams are what is charged. Offering MAD as a "display currency" would
  -- put a margin on the settlement currency itself.
  CONSTRAINT "fx_rates_not_settlement" CHECK ("currency" <> 'MAD')
);
