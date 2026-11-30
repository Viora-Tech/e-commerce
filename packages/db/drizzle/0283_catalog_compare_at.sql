-- Markets › Catalogs, Shopify's compare-at prices (1 Dec 2026): "Include compare-at price" on a
-- catalog's price adjustment (on: compare-at prices move with the adjustment, as before; off:
-- the catalog's markets show no compare-at price), and a fixed compare-at price beside a
-- variant's fixed price. Additive: a defaulted column and a nullable one, so an older build
-- keeps working during a rollback.
ALTER TABLE "catalog" ADD COLUMN IF NOT EXISTS "include_compare_at" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "catalog_price" ADD COLUMN IF NOT EXISTS "compare_at_minor" bigint;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "catalog_price" ADD CONSTRAINT "catalog_price_compare_at_positive" CHECK ("compare_at_minor" is null or "compare_at_minor" > 0);
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
SELECT apply_store_rls();
