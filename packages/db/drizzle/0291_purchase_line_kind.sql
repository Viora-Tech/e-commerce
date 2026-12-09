-- Free samples and replacements on purchase orders (9 Dec 2026): each purchase order line gets a
-- kind. 'sample' lines are priced 0 and left out of every charge split, so they land at 0;
-- 'replacement' lines are costed normally when they carry a price, and like a sample at price 0.
-- Additive: a new column with a default, so existing lines stay 'normal' and a rollback keeps
-- working (older code never reads it).
ALTER TABLE "purchase_order_line" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_kind_check" CHECK ("purchase_order_line"."kind" in ('normal', 'sample', 'replacement'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
