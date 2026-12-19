-- Exchanges and warranty claims inside Orders > Returns (owner approved the screens 17 Dec 2026).
-- return_request gains two kinds: "exchange" (another size or colour of the same product) and
-- "warranty" (an item that stopped working). An exchange holds the new item's stock on the request
-- itself (held_stock, held_until) until it is sent, declined or the days run out.
-- warranty_rule: a longer, shorter or no warranty for one brand or product.
-- brand_claim: the shop's own claim to the brand; staff only.
-- Additive: new nullable columns, two new tables, one wider check. Both features are off in every
-- store until staff turn them on, so an older build never meets the new kinds.
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "address_id" uuid;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "wanted_pickup" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "held_stock" jsonb;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "held_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "offer" jsonb;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "fee_paise" integer;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "fee_paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "serial_number" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "video_url" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "test_result" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "test_note" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "tested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "sent_back_courier" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "sent_back_waybill" text;--> statement-breakpoint
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "sent_back_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "return_request" ADD CONSTRAINT "return_request_address_id_address_id_fk" FOREIGN KEY ("address_id") REFERENCES "public"."address"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
ALTER TABLE "return_request" DROP CONSTRAINT IF EXISTS "return_request_kind_check";--> statement-breakpoint
ALTER TABLE "return_request" ADD CONSTRAINT "return_request_kind_check" CHECK ("kind" in ('return', 'rto', 'exchange', 'warranty'));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "return_request_exchange_order" ON "return_request" USING btree ("exchange_order_id") WHERE "exchange_order_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "return_request_held" ON "return_request" USING btree ("held_until") WHERE "held_stock" is not null;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "warranty_rule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"brand" text,
	"product_id" uuid,
	"length" integer,
	"unit" text,
	"ask_serial" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warranty_rule_target" CHECK (("kind" = 'brand' and "brand" is not null and "product_id" is null) or ("kind" = 'product' and "product_id" is not null and "brand" is null)),
	CONSTRAINT "warranty_rule_length" CHECK ("length" is null or "length" > 0)
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "warranty_rule" ADD CONSTRAINT "warranty_rule_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "warranty_rule" ADD CONSTRAINT "warranty_rule_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "warranty_rule_brand" ON "warranty_rule" USING btree ("store_id", lower("brand")) WHERE "kind" = 'brand';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "warranty_rule_product" ON "warranty_rule" USING btree ("store_id", "product_id") WHERE "kind" = 'product';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brand_claim" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"brand" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"asked_paise" integer NOT NULL,
	"claim_number" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"credit_paise" integer,
	"credit_method" text,
	"decline_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_claim_money" CHECK ("asked_paise" >= 0 and ("credit_paise" is null or "credit_paise" >= 0))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "brand_claim" ADD CONSTRAINT "brand_claim_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "brand_claim" ADD CONSTRAINT "brand_claim_return_request_id_return_request_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_request"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brand_claim_return" ON "brand_claim" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brand_claim_store_status" ON "brand_claim" USING btree ("store_id","status","sent_at");--> statement-breakpoint
-- The worker's sweep: which stores have an exchange whose held stock is due back on sale.
CREATE OR REPLACE FUNCTION stores_with_expired_exchange_holds()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT store_id FROM return_request WHERE held_stock IS NOT NULL AND held_until < now()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_expired_exchange_holds() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_expired_exchange_holds() TO app;--> statement-breakpoint
SELECT apply_store_rls();
