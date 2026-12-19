-- Checkout: a code sent to the shopper's mobile fills in the address of their last order
-- (Settings > Checkout, off by default).
-- A purpose of its own, so this code can never sign anyone in and a sign-in code can never
-- show an address. The check only gets wider: an older build keeps running.
ALTER TABLE "customer_otp" DROP CONSTRAINT IF EXISTS "customer_otp_purpose_check";
--> statement-breakpoint
ALTER TABLE "customer_otp" ADD CONSTRAINT "customer_otp_purpose_check" CHECK ("customer_otp"."purpose" in ('login', 'delete_account', 'checkout_address'));
--> statement-breakpoint
-- What a page reload remembers, on the cart and never in the browser: which number gave the
-- right code (a keyed hash, not the number) and when. It only counts while the cart still has
-- that number, and for an hour.
ALTER TABLE "cart" ADD COLUMN IF NOT EXISTS "phone_verified_index" text;
--> statement-breakpoint
ALTER TABLE "cart" ADD COLUMN IF NOT EXISTS "phone_verified_at" timestamp with time zone;
