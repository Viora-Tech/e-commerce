-- Affiliates: a cash on delivery order earns at delivery, but for the affiliate and at the rates of
-- the day it was placed. One row per COD order, written when it is placed and read only when its
-- commission is worked out; no "affiliate_id" means nobody had referred it that day. Orders placed
-- before this have no row and keep using the rules of the delivery day.
-- Additive: one new table, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "affiliate_order_terms" (
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"affiliate_id" uuid,
	"program_id" uuid,
	"source" text,
	"terms" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "affiliate_order_terms_store_id_order_id_pk" PRIMARY KEY("store_id","order_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "affiliate_order_terms" ADD CONSTRAINT "affiliate_order_terms_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "affiliate_order_terms" ADD CONSTRAINT "affiliate_order_terms_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "affiliate_order_terms" ADD CONSTRAINT "affiliate_order_terms_affiliate_id_affiliate_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliate"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "affiliate_order_terms_order" ON "affiliate_order_terms" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "affiliate_order_terms_affiliate" ON "affiliate_order_terms" USING btree ("affiliate_id");--> statement-breakpoint
SELECT apply_store_rls();
