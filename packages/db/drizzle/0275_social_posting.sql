-- Social posting app (plan 29 Nov 2026): connected Instagram / Facebook accounts, posts, one
-- target per account, and auto-post automations. New tables, a wider platform_account check and
-- one SECURITY DEFINER function, so an older build keeps working during a rolling deploy.
ALTER TABLE "platform_account" DROP CONSTRAINT IF EXISTS "platform_account_platform_check";
--> statement-breakpoint
ALTER TABLE "platform_account" ADD CONSTRAINT "platform_account_platform_check" CHECK ("platform_account"."platform" in ('meta','whatsapp','shopify','meta_social'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"network" text NOT NULL,
	"login" text DEFAULT 'facebook_business' NOT NULL,
	"external_id" text NOT NULL,
	"page_id" text,
	"name" text DEFAULT '' NOT NULL,
	"username" text,
	"avatar_url" text,
	"token_enc" text NOT NULL,
	"token_expires_at" timestamp with time zone,
	"status" text DEFAULT 'connected' NOT NULL,
	"status_message" text,
	"meta_user_id" text,
	"connected_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_account_network_check" CHECK ("social_account"."network" in ('instagram', 'facebook')),
	CONSTRAINT "social_account_login_check" CHECK ("social_account"."login" in ('facebook_business', 'instagram_login')),
	CONSTRAINT "social_account_status_check" CHECK ("social_account"."status" in ('connected', 'needs_reconnect', 'error'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_automation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"account_ids" uuid[] DEFAULT '{}' NOT NULL,
	"approve_first" boolean DEFAULT false NOT NULL,
	"delay_minutes" integer DEFAULT 30 NOT NULL,
	"days" smallint[] DEFAULT '{}' NOT NULL,
	"window_from" text DEFAULT '11:00' NOT NULL,
	"window_to" text DEFAULT '21:00' NOT NULL,
	"product_source" text DEFAULT 'newest' NOT NULL,
	"collection_id" uuid,
	"skip_sold_out" boolean DEFAULT true NOT NULL,
	"no_repeat_days" integer DEFAULT 30 NOT NULL,
	"posts_per_day" integer DEFAULT 1 NOT NULL,
	"caption_style" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"next_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_automation_kind_check" CHECK ("social_automation"."kind" in ('new_product', 'routine')),
	CONSTRAINT "social_automation_source_check" CHECK ("social_automation"."product_source" in ('newest', 'collection', 'random'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_post" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid,
	"source" text DEFAULT 'manual' NOT NULL,
	"automation_id" uuid,
	"caption" text DEFAULT '' NOT NULL,
	"hashtags" text[] DEFAULT '{}' NOT NULL,
	"media" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"link_url" text,
	"scheduled_at" timestamp with time zone,
	"status" text DEFAULT 'draft' NOT NULL,
	"ai_written" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_post_source_check" CHECK ("social_post"."source" in ('manual', 'new_product', 'routine')),
	CONSTRAINT "social_post_status_check" CHECK ("social_post"."status" in ('draft', 'needs_approval', 'scheduled', 'publishing', 'published', 'partly_failed', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_post_target" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"post_id" uuid NOT NULL,
	"account_id" uuid,
	"caption_override" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"due_at" timestamp with time zone,
	"container_id" text,
	"remote_id" text,
	"permalink" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"error_message" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_post_target_status_check" CHECK ("social_post_target"."status" in ('scheduled', 'publishing', 'published', 'failed', 'skipped', 'cancelled'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_account" ADD CONSTRAINT "social_account_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_automation" ADD CONSTRAINT "social_automation_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_post" ADD CONSTRAINT "social_post_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_post" ADD CONSTRAINT "social_post_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_post" ADD CONSTRAINT "social_post_automation_id_social_automation_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."social_automation"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_post_target" ADD CONSTRAINT "social_post_target_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_post_target" ADD CONSTRAINT "social_post_target_post_id_social_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."social_post"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "social_post_target" ADD CONSTRAINT "social_post_target_account_id_social_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."social_account"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_account_store_network_external" ON "social_account" USING btree ("store_id","network","external_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_account_meta_user" ON "social_account" USING btree ("meta_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_automation_store_kind" ON "social_automation" USING btree ("store_id","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_post_store_status" ON "social_post" USING btree ("store_id","status","scheduled_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_post_store_product" ON "social_post" USING btree ("store_id","product_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_post_auto_once" ON "social_post" USING btree ("store_id","automation_id","product_id") WHERE source = 'new_product';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_post_target_post_account" ON "social_post_target" USING btree ("post_id","account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_post_target_due" ON "social_post_target" USING btree ("store_id","status","due_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_post_target_account_published" ON "social_post_target" USING btree ("account_id","published_at");--> statement-breakpoint
-- Store ids with Social posting targets due to go out, for the worker's minute sweep (which then
-- claims them per store under RLS). Ids only, same pattern as stores_with_due_affiliate_commissions (0158).
CREATE OR REPLACE FUNCTION stores_with_due_social_posts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT store_id FROM social_post_target
  WHERE status = 'scheduled' AND due_at IS NOT NULL AND due_at <= now();
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_due_social_posts() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_due_social_posts() TO app;
--> statement-breakpoint
SELECT apply_store_rls();
