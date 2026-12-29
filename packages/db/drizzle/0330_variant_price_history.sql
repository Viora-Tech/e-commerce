-- "Lowest price in the last 30 days" (EU Omnibus style), off by default per store
-- (Preferences > Sale prices, `pricing.lowestPrice30Days`). Additive only: a new table, a trigger
-- and a function, so an older build runs unchanged.
--
-- variant_price_history: one row each time a variant's price changes (and when a variant is
-- made with a price). Written by a trigger on "variant", so every write path (admin, CSV import,
-- bulk edit, API, the Rust API) records it without code of its own.
CREATE TABLE IF NOT EXISTS "variant_price_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"price_paise" integer NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variant_price_history_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "variant_price_history_variant_id_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variant"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "variant_price_history_variant_changed" ON "variant_price_history" USING btree ("variant_id","changed_at");--> statement-breakpoint

-- The price each variant has today, so the first change after this release has a known price
-- before it. Its time is this migration's: nothing older is known.
INSERT INTO "variant_price_history" ("id", "store_id", "variant_id", "price_paise", "changed_at")
SELECT gen_random_uuid(), v."store_id", v."id", v."price_paise", now()
FROM "variant" v
WHERE v."price_paise" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "variant_price_history" h WHERE h."variant_id" = v."id");--> statement-breakpoint

-- AFTER insert or a price change: note the new price (a cleared price is not a price).
CREATE OR REPLACE FUNCTION variant_price_history_note() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."price_paise" IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."price_paise" IS NOT DISTINCT FROM OLD."price_paise" THEN
    RETURN NULL;
  END IF;
  INSERT INTO "variant_price_history" ("id", "store_id", "variant_id", "price_paise", "changed_at")
  VALUES (gen_random_uuid(), NEW."store_id", NEW."id", NEW."price_paise", now());
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS variant_price_history_note ON "variant";--> statement-breakpoint
CREATE TRIGGER variant_price_history_note AFTER INSERT OR UPDATE OF "price_paise" ON "variant"
  FOR EACH ROW EXECUTE FUNCTION variant_price_history_note();--> statement-breakpoint

-- The lowest price a variant had in the 30 days before its current price began (the Omnibus
-- "prior price"): every price in effect at some moment of that window, the one in effect when it
-- opened included. Null when nothing before the current price is known.
CREATE OR REPLACE FUNCTION variant_lowest_prior_price(p_variant uuid) RETURNS integer
LANGUAGE sql STABLE AS $$
  WITH cur AS (
    SELECT "changed_at" AS since
    FROM "variant_price_history"
    WHERE "variant_id" = p_variant
    ORDER BY "changed_at" DESC, "id" DESC
    LIMIT 1
  ),
  opened AS (
    SELECT coalesce(max(h."changed_at"), '-infinity'::timestamptz) AS at
    FROM "variant_price_history" h, cur
    WHERE h."variant_id" = p_variant AND h."changed_at" <= cur.since - interval '30 days'
  )
  SELECT min(h."price_paise")
  FROM "variant_price_history" h, cur, opened
  WHERE h."variant_id" = p_variant
    AND h."changed_at" < cur.since
    AND h."changed_at" >= opened.at
$$;--> statement-breakpoint
SELECT apply_store_rls();
