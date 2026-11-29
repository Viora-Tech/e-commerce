-- Customers > Companies (30 Nov 2026): a business that buys from the store, with its GSTIN, a
-- billing and a shipping address and a note; customers link to one as its contacts. Additive
-- only: a new table and a nullable column, so an older build keeps working during a rollback.
CREATE TABLE IF NOT EXISTS "company" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"gstin" text,
	"note" text,
	"billing_address" jsonb,
	"shipping_address" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "company" ADD CONSTRAINT "company_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_store_name" ON "company" USING btree ("store_id","name");
--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "company_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "customer" ADD CONSTRAINT "customer_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_company" ON "customer" USING btree ("company_id");
--> statement-breakpoint
SELECT apply_store_rls();
