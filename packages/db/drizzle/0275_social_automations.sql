-- Social posting, step 5 (29 Nov 2026): automations keep the networks the merchant chose, the
-- network and login checks know X and YouTube (connectors stubbed until they are built), and one
-- SECURITY DEFINER function lists stores with a weekly routine due. Additive only, so an older
-- build keeps working during a rolling deploy.
ALTER TABLE "social_automation" ADD COLUMN IF NOT EXISTS "networks" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE "social_account" DROP CONSTRAINT IF EXISTS "social_account_network_check";
--> statement-breakpoint
ALTER TABLE "social_account" ADD CONSTRAINT "social_account_network_check" CHECK ("social_account"."network" in ('instagram', 'facebook', 'x', 'youtube'));
--> statement-breakpoint
ALTER TABLE "social_account" DROP CONSTRAINT IF EXISTS "social_account_login_check";
--> statement-breakpoint
ALTER TABLE "social_account" ADD CONSTRAINT "social_account_login_check" CHECK ("social_account"."login" in ('facebook_business', 'instagram_login', 'x_oauth', 'google_oauth'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_automation_due" ON "social_automation" USING btree ("kind","enabled","next_run_at");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION stores_with_due_social_routines() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT store_id FROM social_automation
  WHERE kind = 'routine' AND enabled AND (next_run_at IS NULL OR next_run_at <= now());
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_due_social_routines() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_due_social_routines() TO app;
--> statement-breakpoint
SELECT apply_store_rls();
