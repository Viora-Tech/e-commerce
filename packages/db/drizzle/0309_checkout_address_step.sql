-- Checkout drop-off, address step: the last address field the shopper left (a field name such
-- as "pincode" or "line1", never what was typed) and whether the PIN code lookup filled the city
-- and state. Written when a field is left; shown on Analytics > Checkout drop-off.
ALTER TABLE "cart" ADD COLUMN IF NOT EXISTS "checkout_address_field" text;
--> statement-breakpoint
ALTER TABLE "cart" ADD COLUMN IF NOT EXISTS "checkout_pin_filled" boolean;
