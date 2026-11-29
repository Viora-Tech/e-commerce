-- Cart drawer & upsells app, phases 2 and 3 (29 Nov 2026): an upper bound on a discount's goal
-- (the "highest tier only" rewards), Version B of an A/B split on a cart drawer, and the app's
-- funnel events. Additive only: a new table and nullable columns, so an older build keeps working
-- during a rolling deploy or a rollback.
ALTER TABLE "discount" ADD COLUMN IF NOT EXISTS "goal_below" integer;
--> statement-breakpoint
ALTER TABLE "cart_drawer" ADD COLUMN IF NOT EXISTS "traffic_percent" integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cart_upsell_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"drawer_id" uuid,
	"arm" text DEFAULT 'a' NOT NULL,
	"kind" text NOT NULL,
	"source" text,
	"cart_id" uuid,
	"order_id" uuid,
	"product_id" uuid,
	"variant_id" uuid,
	"quantity" integer DEFAULT 0 NOT NULL,
	"amount_paise" integer DEFAULT 0 NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cart_upsell_event" ADD CONSTRAINT "cart_upsell_event_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_upsell_event_store_time" ON "cart_upsell_event" USING btree ("store_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_upsell_event_cart" ON "cart_upsell_event" USING btree ("cart_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cart_upsell_event_post_purchase" ON "cart_upsell_event" USING btree ("order_id","variant_id") WHERE "cart_upsell_event"."kind" = 'post_purchase_add';
--> statement-breakpoint
SELECT apply_store_rls();
