-- Order page Conversion card (owner, 29 Nov 2026): the anonymous `wc_vid` visitor id on carts
-- and orders, so the order can count the visitor's sessions before it was placed ("3 sessions
-- over 15 days") and name the first one. Nullable columns and an index only: old orders keep
-- null and hide those rows, an older build ignores the columns, a same-day rollback is safe.
-- Both tables already carry store_id and their RLS policy.
ALTER TABLE "cart" ADD COLUMN IF NOT EXISTS "visitor_id" text;
--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN IF NOT EXISTS "visitor_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_session_store_visitor" ON "marketing_session" USING btree ("store_id","visitor_id","started_at");
