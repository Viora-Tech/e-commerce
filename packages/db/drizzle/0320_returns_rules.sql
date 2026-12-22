-- "What customers can ask for" (Settings → Returns): the warranty rules also say whether a refund
-- and an exchange are allowed, and a rule can name a collection as well as a product or a brand.
-- A length of 0 means "no warranty" (null still means the same).
-- Additive: new columns with defaults, a wider kind check and a wider length check, one index.
-- An older build reads the rows unchanged and never writes kind 'collection'.
ALTER TABLE "warranty_rule" ADD COLUMN IF NOT EXISTS "collection_id" uuid;--> statement-breakpoint
ALTER TABLE "warranty_rule" ADD COLUMN IF NOT EXISTS "refund_allowed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "warranty_rule" ADD COLUMN IF NOT EXISTS "exchange_allowed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "warranty_rule" ADD CONSTRAINT "warranty_rule_collection_id_collection_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collection"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
ALTER TABLE "warranty_rule" DROP CONSTRAINT IF EXISTS "warranty_rule_target";--> statement-breakpoint
ALTER TABLE "warranty_rule" ADD CONSTRAINT "warranty_rule_target" CHECK (("kind" = 'brand' and "brand" is not null and "product_id" is null and "collection_id" is null) or ("kind" = 'product' and "product_id" is not null and "brand" is null and "collection_id" is null) or ("kind" = 'collection' and "collection_id" is not null and "brand" is null and "product_id" is null));--> statement-breakpoint
ALTER TABLE "warranty_rule" DROP CONSTRAINT IF EXISTS "warranty_rule_length";--> statement-breakpoint
ALTER TABLE "warranty_rule" ADD CONSTRAINT "warranty_rule_length" CHECK ("length" is null or "length" >= 0);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "warranty_rule_collection" ON "warranty_rule" USING btree ("collection_id") WHERE "kind" = 'collection';
