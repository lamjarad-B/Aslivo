-- A guarantee behind a large cash booking (RG-163).
--
-- "Paiement sur place > 1 500 MAD : empreinte de carte ou caution." A booking
-- paid at the meeting point holds a seat on a vehicle against a promise, and
-- above a certain amount a promise from somebody nobody has charged is not
-- enough: a no-show costs the operator the seat, the fuel and the guide's
-- morning, and there is nothing to charge afterwards.
--
-- Recorded, not taken. Open question B2 records that no card-imprint provider
-- is contracted, and a column pretending otherwise would be a fiction. What is
-- real is the establishment — a concierge desk has seen the guest, holds a
-- folio, and can take an imprint on the hotel's own terminal. This is where
-- they say which of those they did, and it is why cash on site is offered at a
-- desk and refused on the open web.

CREATE TYPE "public"."guarantee_kind" AS ENUM('CARD_IMPRINT', 'ROOM_FOLIO', 'DEPOSIT');

ALTER TABLE "bookings"
  ADD COLUMN "guarantee_kind" "guarantee_kind",
  -- The desk's own reference: a folio number, a terminal slip, a receipt. Free
  -- text because every property numbers these differently, and a format this
  -- platform invented would be one nobody could look up on their own system.
  ADD COLUMN "guarantee_reference" text;

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_guarantee_is_complete"
  CHECK (
    ("guarantee_kind" IS NULL) = ("guarantee_reference" IS NULL)
  );

COMMENT ON COLUMN "bookings"."guarantee_kind" IS
  'RG-163. What the desk took behind a cash booking over 1 500 MAD. Null when '
  'none was needed — the threshold lives in the domain, not here, because it '
  'is a commercial figure that will move and a CHECK would freeze every '
  'historical row to whatever it is today.';
