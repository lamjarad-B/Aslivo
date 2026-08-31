-- Editorial landing pages (EF-143, EF-298).
--
-- The marketing plan publishes SEO pages in month 4 for a commercial opening
-- in month 6: "a page put online in month 4 starts generating traffic in month
-- 7". Those pages are destinations and themes, and until now the traveller site
-- had neither the routes nor anywhere to store their copy — the catalogue's
-- own city filter was standing in for a destination page, which ranks for
-- nothing.
--
-- Deliberately not a generic CMS. Two kinds of page, both of which resolve to a
-- filtered catalogue query, because an editorial page whose list of experiences
-- is hand-curated goes stale the day an operator pauses a listing.

CREATE TYPE "public"."editorial_page_kind" AS ENUM('DESTINATION', 'THEME');

CREATE TABLE "editorial_pages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" "editorial_page_kind" NOT NULL,

  -- The URL segment: /fr/destinations/<slug>/ or /fr/themes/<slug>/.
  "slug" text NOT NULL,

  -- What the page filters the catalogue by. A city name for a DESTINATION, a
  -- category slug for a THEME. Kept as text rather than a foreign key: a
  -- destination page for a city with no live listings yet is exactly the page
  -- the marketing calendar wants published two months early.
  "filter_value" text NOT NULL,

  -- Ordering on the index pages. Lower first.
  "sort_order" integer DEFAULT 100 NOT NULL,

  "published" boolean DEFAULT false NOT NULL,

  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,

  CONSTRAINT "editorial_pages_kind_slug_unique" UNIQUE ("kind", "slug")
);

-- Copy, per language. Same shape as experience_i18n: a page with no French
-- translation is a page that cannot be published, and the API resolves the
-- reader's language with the same fallback the catalogue uses.
CREATE TABLE "editorial_page_i18n" (
  "page_id" uuid NOT NULL REFERENCES "editorial_pages"("id") ON DELETE CASCADE,
  "lang" "language" NOT NULL,

  "title" text NOT NULL,
  -- The <meta name="description">, and the sentence under the H1.
  "summary" text NOT NULL,
  -- The editorial body, which is what actually ranks. Plain text with blank
  -- lines between paragraphs; no markup, because markup written by whoever has
  -- the back-office open is markup rendered on a public page.
  "body" text NOT NULL,

  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,

  PRIMARY KEY ("page_id", "lang")
);

-- Partial: the traveller site only ever reads published pages, and indexing
-- drafts would make that read slower to serve rows it always discards.
CREATE INDEX "editorial_pages_published_idx"
  ON "editorial_pages" ("kind", "sort_order")
  WHERE "published";
