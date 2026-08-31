-- Permanent redirects for renamed experiences (RG-141).
--
-- "Un changement de titre ne modifie jamais le slug sans redirection
-- permanente." A slug is derived from a title, and titles get edited — a typo,
-- a rebrand, a city spelled the other way. Every edit that reaches the slug
-- breaks every link into that page at once: the ones a search engine has
-- indexed, the ones an operator printed on a flyer, the ones a hotel put in a
-- welcome book. A 404 loses the visit and, over a few weeks, the ranking that
-- took months to earn.
--
-- So the old slug is kept and answers with a 301. Recorded by a trigger rather
-- than by the service that renames: the slug can be changed from the operator
-- space and from the back office, and a rule enforced in one code path is a
-- rule that holds until somebody adds a second.

CREATE TABLE "experience_slug_history" (
  -- The retired slug is the key. Only one experience can answer for a given
  -- URL, and the newest claim is the right one — an old redirect that survived
  -- a slug being taken over would send readers to the wrong listing.
  "slug" text PRIMARY KEY NOT NULL,
  "experience_id" uuid NOT NULL REFERENCES "experiences"("id") ON DELETE CASCADE,
  "replaced_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX "experience_slug_history_experience_idx"
  ON "experience_slug_history" ("experience_id");

CREATE OR REPLACE FUNCTION "record_experience_slug_change"() RETURNS trigger AS $$
BEGIN
  -- A live slug can never also be a redirect. If this experience is taking a
  -- slug some other listing used to hold, that redirect stops here: sending a
  -- reader away from a page that exists is worse than the 404 it replaced.
  DELETE FROM "experience_slug_history" WHERE "slug" = NEW."slug";

  IF TG_OP = 'UPDATE' AND NEW."slug" IS DISTINCT FROM OLD."slug" THEN
    INSERT INTO "experience_slug_history" ("slug", "experience_id")
    VALUES (OLD."slug", NEW."id")
    -- The same slug can be retired twice — renamed away, taken back, renamed
    -- away again — and the redirect follows the most recent owner.
    ON CONFLICT ("slug") DO UPDATE
      SET "experience_id" = EXCLUDED."experience_id", "replaced_at" = now();
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "experiences_slug_history"
  AFTER INSERT OR UPDATE OF "slug" ON "experiences"
  FOR EACH ROW EXECUTE FUNCTION "record_experience_slug_change"();
