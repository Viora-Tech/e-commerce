-- Analytics targets (1 Dec 2026): Shopify's "Create target" on the Analytics dashboard. A goal for
-- one metric over a period, with an "Add to dashboard" switch. Additive only: a new table, so an
-- older build keeps working during a rollback.
CREATE TABLE IF NOT EXISTS "analytics_target" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"metric" text NOT NULL,
	"target_value" numeric(18, 2) NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"on_dashboard" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "analytics_target" ADD CONSTRAINT "analytics_target_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analytics_target_store_period" ON "analytics_target" USING btree ("store_id","period_start");
--> statement-breakpoint
SELECT apply_store_rls();
