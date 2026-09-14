-- The operator signs in with an email address, not a phone number.
--
-- The one-time code used to go to the operator's phone, through a WhatsApp
-- sender that never existed: the Business account needs a verified business
-- and approved templates, on their own timeline, and until then the "sender"
-- wrote the code to the log. Email goes over real SMTP today — Mailpit locally,
-- a provider in production — so a code sent by email is a code an operator can
-- actually receive. See ADR-0007.
--
-- That makes the email the identity, and an identity has two properties the
-- column did not have: it is always there, and it belongs to one account.

-- Whatever was stored is brought to the shape the contracts now enforce, so an
-- operator who registered as `Contact@…` is found when they type `contact@…`.
UPDATE "operators"
SET "email" = lower(btrim("email"))
WHERE "email" IS NOT NULL;

-- Refuse, rather than invent. An operator with no email cannot sign in once
-- this is applied, and no migration can guess what address they read. The
-- message names the rows so somebody can ask them.
DO $$
DECLARE
  missing text;
  duplicated text;
BEGIN
  SELECT string_agg("legal_name", ', ') INTO missing
  FROM "operators"
  WHERE "email" IS NULL;

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION
      'Operators without an email cannot sign in once email is the identity. Set one first for: %',
      missing;
  END IF;

  SELECT string_agg("email", ', ') INTO duplicated
  FROM (
    SELECT "email"
    FROM "operators"
    GROUP BY "email"
    HAVING count(*) > 1
  ) AS twice;

  IF duplicated IS NOT NULL THEN
    RAISE EXCEPTION
      'One email, one operator account. These are shared and must be separated first: %',
      duplicated;
  END IF;
END $$;

ALTER TABLE "operators"
  ALTER COLUMN "email" SET NOT NULL;

-- On lower(email), not on email: the contracts lower-case on the way in, but a
-- row written by any other path — a script, a future import — must not be able
-- to create a second account that differs only in case.
CREATE UNIQUE INDEX "operators_email_idx" ON "operators" (lower("email"));
