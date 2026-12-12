-- Checkout drop-off on the Abandoned checkouts page (12 Dec 2026): when a cart's checkout page
-- first opened, and when it first got shipping choices for an address. Set once by the
-- storefront, never touching updated_at. Additive only.
ALTER TABLE "cart" ADD COLUMN "checkout_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cart" ADD COLUMN "shipping_quoted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_store_checkout_opened" ON "cart" USING btree ("store_id","checkout_opened_at") WHERE "cart"."checkout_opened_at" is not null;--> statement-breakpoint
SELECT apply_store_rls();
