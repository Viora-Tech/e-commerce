-- The free X account (#1966): its login `x_assisted` and its "tap Post on X" target status
-- `ready_manual` were added in code (plugin-social schema.ts) without widening the checks, so
-- adding the account and reaching the Post on X step failed on insert. Only widens two checks.
ALTER TABLE "social_account" DROP CONSTRAINT IF EXISTS "social_account_login_check";--> statement-breakpoint
ALTER TABLE "social_account" ADD CONSTRAINT "social_account_login_check" CHECK ("social_account"."login" in ('facebook_business', 'instagram_login', 'x_oauth', 'google_oauth', 'x_assisted'));--> statement-breakpoint
ALTER TABLE "social_post_target" DROP CONSTRAINT IF EXISTS "social_post_target_status_check";--> statement-breakpoint
ALTER TABLE "social_post_target" ADD CONSTRAINT "social_post_target_status_check" CHECK ("social_post_target"."status" in ('scheduled', 'publishing', 'ready_manual', 'published', 'failed', 'skipped', 'cancelled'));
