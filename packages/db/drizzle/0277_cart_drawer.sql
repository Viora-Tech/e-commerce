-- Cart drawer & upsells app (plan 29 Nov 2026): one row per cart drawer a store designs (the
-- editor's draft and the published copy), and which app owns a discount, so a reward tier's
-- automatic discount is changed only by the app that made it. Additive only: a new table and a
-- nullable column, so an older build keeps working during a rolling deploy or a rollback.
CREATE TABLE IF NOT EXISTS "cart_drawer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text DEFAULT 'Default cart' NOT NULL,
	"draft" jsonb NOT NULL,
	"live" jsonb,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cart_drawer" ADD CONSTRAINT "cart_drawer_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_drawer_store" ON "cart_drawer" USING btree ("store_id");
--> statement-breakpoint
ALTER TABLE "discount" ADD COLUMN IF NOT EXISTS "managed_by" text;
--> statement-breakpoint
-- The storefront caches the live drawer (it is drawn on every page); a publish clears it.
DROP TRIGGER IF EXISTS storefront_cache_notify ON "cart_drawer";
--> statement-breakpoint
CREATE TRIGGER storefront_cache_notify AFTER INSERT OR UPDATE OR DELETE ON "cart_drawer"
FOR EACH ROW EXECUTE FUNCTION storefront_cache_notify();
--> statement-breakpoint
SELECT apply_store_rls();
