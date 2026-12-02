-- Courier re-charges (2 Dec 2026): what the courier really billed for a parcel, read back from
-- its API (Shiprocket) or the merchant's wallet export (Delhivery), so a re-weigh shows on the
-- order and in Weight disputes, and profit uses the billed amount. Additive only: nullable
-- columns on `shipment` (RLS already on) and one partial index.
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "booked_charge_paise" integer;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "booked_insurance_paise" integer;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "billed_charge_paise" integer;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "billed_insurance_paise" integer;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "charged_weight_grams" integer;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "billed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "billed_zone" text;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "billed_mode" text;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "billed_source" text;--> statement-breakpoint
ALTER TABLE "shipment" ADD COLUMN IF NOT EXISTS "charge_history" jsonb;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shipment_store_billed" ON "shipment" USING btree ("store_id","billed_at") WHERE "shipment"."billed_charge_paise" is not null;
