-- Serial numbers (docs/design/serial-numbers.md, approved by the owner 19 Dec 2026).
-- product.track_serials: the per-product switch, off everywhere until staff turn it on.
-- serial_unit: one physical unit with its own serial; serial_event: what happened to it.
-- They record stock changes and never make one: inventory_level stays the only count.
-- Additive: one new column with a default and two new tables, so an older build runs unchanged.
-- Deleting an order, parcel, return, purchase order or location only clears the link; a deleted
-- variant takes its units with it.
ALTER TABLE "product" ADD COLUMN IF NOT EXISTS "track_serials" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "serial_unit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"serial" text NOT NULL,
	"serial_key" text NOT NULL,
	"status" text DEFAULT 'in_stock' NOT NULL,
	"location_id" uuid,
	"purchase_order_line_id" uuid,
	"purchase_order_receipt_id" uuid,
	"order_id" uuid,
	"order_line_id" uuid,
	"fulfillment_order_id" uuid,
	"return_request_id" uuid,
	"sold_at" timestamp with time zone,
	"replaced_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "serial_unit_status_check" CHECK ("status" in ('in_stock', 'sold', 'returned', 'replaced', 'written_off'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "serial_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"serial_unit_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"order_id" uuid,
	"purchase_order_id" uuid,
	"return_request_id" uuid,
	"note" text,
	"author" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "serial_event_kind_check" CHECK ("kind" in ('added', 'received', 'packed', 'unpacked', 'returned', 'restocked', 'replaced', 'replacement_undone', 'corrected', 'written_off'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_variant_id_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variant"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_purchase_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_purchase_order_receipt_id_purchase_order_receipt_id_fk" FOREIGN KEY ("purchase_order_receipt_id") REFERENCES "public"."purchase_order_receipt"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_order_line_id_order_line_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."order_line"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_fulfillment_order_id_fulfillment_order_id_fk" FOREIGN KEY ("fulfillment_order_id") REFERENCES "public"."fulfillment_order"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_return_request_id_return_request_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_request"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_unit" ADD CONSTRAINT "serial_unit_replaced_by_id_serial_unit_id_fk" FOREIGN KEY ("replaced_by_id") REFERENCES "public"."serial_unit"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_event" ADD CONSTRAINT "serial_event_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_event" ADD CONSTRAINT "serial_event_serial_unit_id_serial_unit_id_fk" FOREIGN KEY ("serial_unit_id") REFERENCES "public"."serial_unit"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_event" ADD CONSTRAINT "serial_event_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_event" ADD CONSTRAINT "serial_event_purchase_order_id_purchase_order_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_event" ADD CONSTRAINT "serial_event_return_request_id_return_request_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_request"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serial_unit_variant_key" ON "serial_unit" USING btree ("store_id","variant_id","serial_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_unit_key" ON "serial_unit" USING btree ("store_id","serial_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_unit_status" ON "serial_unit" USING btree ("store_id","status","variant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_unit_order" ON "serial_unit" USING btree ("order_id") WHERE "order_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_unit_order_line" ON "serial_unit" USING btree ("order_line_id") WHERE "order_line_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_unit_return" ON "serial_unit" USING btree ("return_request_id") WHERE "return_request_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_unit_replaced_by" ON "serial_unit" USING btree ("replaced_by_id") WHERE "replaced_by_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_event_unit" ON "serial_event" USING btree ("serial_unit_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_event_store" ON "serial_event" USING btree ("store_id");--> statement-breakpoint
SELECT apply_store_rls();
