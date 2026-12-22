-- Warranty claims: staff can stop one customer from opening claims online ("Block from claims",
-- Customers and the claim page). Who did it and when is kept; unblocking clears both.
-- Additive: two nullable columns on an RLS table that already has its policy. An older build
-- never reads them, so nobody is blocked until this build runs.
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "claims_blocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "claims_blocked_by" text;
