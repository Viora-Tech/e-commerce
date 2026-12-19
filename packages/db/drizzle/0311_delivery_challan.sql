-- Delivery challans (CGST Rule 55): the paper that travels with goods sent without a GST invoice,
-- mainly a free warranty replacement. Made by the GST invoices app.
-- A table of its own, not a kind of "invoice": a challan is no invoice, so the invoice lists, the
-- invoice numbering and GSTR-1 / GSTR-3B never read it. Its running number is its own row in
-- "invoice_sequence" (kind and series "delivery_challan"), so invoice series are untouched.
-- A cancelled challan keeps its number for good. One live challan per order: asking again returns
-- it instead of taking a second number.
-- Additive: one new table, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "delivery_challan" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"gst_registration_id" uuid,
	"number" text NOT NULL,
	"fy_start_year" integer NOT NULL,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'issued' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"value_paise" integer NOT NULL,
	"created_by" text,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "delivery_challan_status_check" CHECK ("status" in ('issued', 'cancelled')),
	CONSTRAINT "delivery_challan_number_check" CHECK (char_length("number") between 1 and 16),
	CONSTRAINT "delivery_challan_value_check" CHECK ("value_paise" > 0)
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_challan" ADD CONSTRAINT "delivery_challan_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_challan" ADD CONSTRAINT "delivery_challan_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_challan" ADD CONSTRAINT "delivery_challan_gst_registration_id_gst_registration_id_fk" FOREIGN KEY ("gst_registration_id") REFERENCES "public"."gst_registration"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_challan_number_unique" ON "delivery_challan" USING btree ("store_id",coalesce("gst_registration_id", '00000000-0000-0000-0000-000000000000'::uuid),"fy_start_year","number");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_challan_order_live" ON "delivery_challan" USING btree ("store_id","order_id") WHERE "status" = 'issued';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "delivery_challan_order" ON "delivery_challan" USING btree ("order_id");--> statement-breakpoint
SELECT apply_store_rls();
