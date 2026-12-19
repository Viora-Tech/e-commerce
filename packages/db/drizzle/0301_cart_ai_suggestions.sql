-- Cart drawer & upsells: "Suggestions picked by AI" (17 Dec 2026). Additive.
-- cart_suggestion: one row per product. "picks" is the AI's latest proposal (admin only), "live"
-- what the merchant approved and the only part the live cart reads. cart_suggestion_never: the
-- products the cart never suggests. ai_job gains the kind 'cartSuggestions', one live run a store.
-- stores_with_cart_suggestions(): the stores the worker's "pick for new products too" sweep visits.
CREATE TABLE IF NOT EXISTS "cart_suggestion" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"status" text DEFAULT 'to_check' NOT NULL,
	"picks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"left_out" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"check_note" text,
	"live" jsonb,
	"edited" boolean DEFAULT false NOT NULL,
	"picked_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_suggestion_status_check" CHECK ("status" in ('to_check', 'needs_look', 'nothing_fits', 'live'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cart_suggestion_never" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cart_suggestion" ADD CONSTRAINT "cart_suggestion_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id");
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cart_suggestion" ADD CONSTRAINT "cart_suggestion_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cart_suggestion_never" ADD CONSTRAINT "cart_suggestion_never_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id");
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cart_suggestion_never" ADD CONSTRAINT "cart_suggestion_never_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cart_suggestion_store_product" ON "cart_suggestion" USING btree ("store_id","product_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_suggestion_store_status" ON "cart_suggestion" USING btree ("store_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cart_suggestion_never_store_product" ON "cart_suggestion_never" USING btree ("store_id","product_id");--> statement-breakpoint
ALTER TABLE "ai_job" DROP CONSTRAINT IF EXISTS "ai_job_kind_check";--> statement-breakpoint
ALTER TABLE "ai_job" ADD CONSTRAINT "ai_job_kind_check" CHECK ("kind" in ('productCopy', 'cartSuggestions'));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_job_cart_suggestions_live" ON "ai_job" USING btree ("store_id") WHERE "kind" = 'cartSuggestions' and "status" in ('queued', 'running');--> statement-breakpoint
-- The live cart reads "live" only, so a run writing proposals for every product empties no cache.
DROP TRIGGER IF EXISTS storefront_cache_notify ON "cart_suggestion";--> statement-breakpoint
CREATE TRIGGER storefront_cache_notify AFTER UPDATE OF "live" OR DELETE ON "cart_suggestion"
FOR EACH ROW EXECUTE FUNCTION storefront_cache_notify();--> statement-breakpoint
DROP TRIGGER IF EXISTS storefront_cache_notify ON "cart_suggestion_never";--> statement-breakpoint
CREATE TRIGGER storefront_cache_notify AFTER INSERT OR UPDATE OR DELETE ON "cart_suggestion_never"
FOR EACH ROW EXECUTE FUNCTION storefront_cache_notify();--> statement-breakpoint
CREATE OR REPLACE FUNCTION stores_with_cart_suggestions() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT store_id FROM ai_job
  WHERE kind = 'cartSuggestions' AND options->>'scope' = 'all' AND done > 0;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_cart_suggestions() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_cart_suggestions() TO app;--> statement-breakpoint
SELECT apply_store_rls();
