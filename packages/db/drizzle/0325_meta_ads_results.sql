-- Sales channels › Facebook › Ads results: the store's Meta ad account (read with ads_read only)
-- and a daily copy of its numbers. Additive only: three new tables and one sweep function, so an
-- older build runs unchanged.
CREATE TABLE IF NOT EXISTS "meta_ads_account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"access_token" text NOT NULL,
	"expires_at" timestamp with time zone,
	"ad_account_id" text,
	"ad_account_name" text,
	"currency" text,
	"timezone" text,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pick_account' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_ads_account_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "meta_ads_account_status_check" CHECK ("status" in ('pick_account','connected','error','expired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ads_account_store" ON "meta_ads_account" USING btree ("store_id");--> statement-breakpoint
-- One ad's numbers for one day (the ad account's time zone); campaigns and ad sets are sums.
CREATE TABLE IF NOT EXISTS "meta_ads_insight" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"day" date NOT NULL,
	"campaign_id" text NOT NULL,
	"campaign_name" text DEFAULT '' NOT NULL,
	"adset_id" text NOT NULL,
	"adset_name" text DEFAULT '' NOT NULL,
	"ad_id" text NOT NULL,
	"ad_name" text DEFAULT '' NOT NULL,
	"spend_minor" bigint DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"link_clicks" integer DEFAULT 0 NOT NULL,
	"meta_purchases" integer DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_ads_insight_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ads_insight_ad_day" ON "meta_ads_insight" USING btree ("store_id","ad_id","day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ads_insight_store_day" ON "meta_ads_insight" USING btree ("store_id","day");--> statement-breakpoint
-- A campaign's status, daily budget and goal as Meta last reported them.
CREATE TABLE IF NOT EXISTS "meta_ads_campaign" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"campaign_id" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"daily_budget_minor" bigint,
	"objective" text,
	"started_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_ads_campaign_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ads_campaign_store_campaign" ON "meta_ads_campaign" USING btree ("store_id","campaign_id");--> statement-breakpoint
-- Stores with a Meta ad account, for the daily insights sweep (it runs without a store).
CREATE OR REPLACE FUNCTION stores_with_meta_ads() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT store_id FROM meta_ads_account WHERE status IN ('connected', 'error');
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_meta_ads() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_meta_ads() TO app;--> statement-breakpoint
SELECT apply_store_rls();
