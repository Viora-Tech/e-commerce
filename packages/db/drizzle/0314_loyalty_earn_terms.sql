-- Loyalty points: an order's points keep the earning rule (rate, shipping, GST, excluded tags) as
-- it was when the order earned them, so a later change to the rule never moves them.
-- Null on entries made before this: worked out from their saved points when first needed.
ALTER TABLE "loyalty_entry" ADD COLUMN IF NOT EXISTS "earn_terms" jsonb;
