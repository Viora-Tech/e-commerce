-- Quantity breaks app (17 Dec 2026). Additive.
-- discount.tiers: quantity tiers ("2 items 10% off each"); null (every other discount) prices as
-- before. tier_count_mode: count each product on its own, or all the deal's products together.
-- discount_usage.tiers: what each tier group bought and saved on that order, for the app's numbers.
-- quantity_break_deal: one row per deal, the words on its cards; its money is the discount's.
ALTER TABLE "discount" ADD COLUMN IF NOT EXISTS "tiers" jsonb;--> statement-breakpoint
ALTER TABLE "discount" ADD COLUMN IF NOT EXISTS "tier_count_mode" text DEFAULT 'per_product' NOT NULL;--> statement-breakpoint
ALTER TABLE "discount_usage" ADD COLUMN IF NOT EXISTS "tiers" jsonb;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quantity_break_deal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"discount_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tier_texts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_quantity" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quantity_break_deal" ADD CONSTRAINT "quantity_break_deal_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id");
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quantity_break_deal" ADD CONSTRAINT "quantity_break_deal_discount_id_discount_id_fk" FOREIGN KEY ("discount_id") REFERENCES "public"."discount"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quantity_break_deal_store_discount" ON "quantity_break_deal" USING btree ("store_id","discount_id");--> statement-breakpoint
DROP TRIGGER IF EXISTS storefront_cache_notify ON "quantity_break_deal";--> statement-breakpoint
CREATE TRIGGER storefront_cache_notify AFTER INSERT OR UPDATE OR DELETE ON "quantity_break_deal"
FOR EACH ROW EXECUTE FUNCTION storefront_cache_notify();--> statement-breakpoint
SELECT apply_store_rls();
