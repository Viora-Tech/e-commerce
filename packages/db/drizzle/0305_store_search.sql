-- Store search for Ask AI and Inbox AI (18 Dec 2026). Word search only (Postgres full text),
-- no new columns, no new tables, no row changes: four helper functions and GIN expression
-- indexes on the tables the search reads. Code from before this migration never calls the
-- functions, so any deploy order and a rollback are safe (drop the indexes and functions to undo).
--
-- The search code calls the very same expressions (packages/core/src/store-search/sql.ts),
-- so the planner can use these indexes. Change one, change both.

-- The words of a rich text body: a Lexical document (every "text" value) or a legacy string
-- (a Shopify import keeps HTML; the text search parser skips its tags).
CREATE OR REPLACE FUNCTION search_rich_text(body jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN body IS NULL THEN ''
    WHEN jsonb_typeof(body) = 'string' THEN body #>> '{}'
    ELSE coalesce(
      (SELECT string_agg(t #>> '{}', ' ') FROM jsonb_path_query(body, 'strict $.**.text') AS t),
      ''
    )
  END
$$;--> statement-breakpoint

-- A searchable document: title words weigh more (A) than body words (B).
CREATE OR REPLACE FUNCTION search_doc(title text, body text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT setweight(to_tsvector('english'::regconfig, coalesce(title, '')), 'A')
      || setweight(to_tsvector('english'::regconfig, coalesce(body, '')), 'B')
$$;--> statement-breakpoint

-- A product: title, brand, type and tags as the title part; the description as the body.
-- (array_to_string is only STABLE, so the tags join lives inside this IMMUTABLE wrapper.)
CREATE OR REPLACE FUNCTION product_search_doc(
  title text, vendor text, product_type text, tags text[], description jsonb
) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT public.search_doc(
    concat_ws(' ', title, vendor, product_type, array_to_string(tags, ' ')),
    public.search_rich_text(description)
  )
$$;--> statement-breakpoint

-- A blog post: title and tags as the title part; excerpt and body as the body.
CREATE OR REPLACE FUNCTION article_search_doc(
  title text, tags text[], excerpt text, body jsonb
) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT public.search_doc(
    concat_ws(' ', title, array_to_string(tags, ' ')),
    concat_ws(' ', excerpt, public.search_rich_text(body))
  )
$$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS product_search ON product
  USING gin (product_search_doc(title, vendor, product_type, tags, description));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS page_search ON page
  USING gin (search_doc(title, search_rich_text(body)));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS article_search ON article
  USING gin (article_search_doc(title, tags, excerpt, body));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS inbox_knowledge_search ON inbox_knowledge
  USING gin (search_doc(title, answer));--> statement-breakpoint
-- Shopper questions only: a hit is paired with the team's next reply in the same chat.
CREATE INDEX IF NOT EXISTS inbox_message_search ON inbox_message
  USING gin (to_tsvector('english'::regconfig, body))
  WHERE sender = 'shopper' AND kind = 'text';
