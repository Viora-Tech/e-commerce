-- "Make numbers and print stickers" (docs/design/serial-numbers.md, approved by the owner 20 Dec 2026).
-- serial_batch: one press of the button; serial_number: each number it made, kept for good, so the
-- unique index makes sure a number is never given out twice in a shop, whatever happens to the unit.
-- Additive: two new tables, so an older build runs unchanged. A deleted variant or purchase order
-- line only clears the link: its numbers stay used.
CREATE TABLE IF NOT EXISTS "serial_batch" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"variant_id" uuid,
	"purchase_order_line_id" uuid,
	"prefix" text NOT NULL,
	"last_number" integer NOT NULL,
	"sticker_size" text NOT NULL,
	"paper" text NOT NULL,
	"author" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"printed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "serial_number" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"serial" text NOT NULL,
	"serial_key" text NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_batch" ADD CONSTRAINT "serial_batch_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_batch" ADD CONSTRAINT "serial_batch_variant_id_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variant"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_batch" ADD CONSTRAINT "serial_batch_purchase_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_number" ADD CONSTRAINT "serial_number_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "serial_number" ADD CONSTRAINT "serial_number_batch_id_serial_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."serial_batch"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serial_batch_request" ON "serial_batch" USING btree ("store_id","request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_batch_prefix" ON "serial_batch" USING btree ("store_id","prefix","last_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_batch_variant" ON "serial_batch" USING btree ("variant_id") WHERE "variant_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_batch_line" ON "serial_batch" USING btree ("purchase_order_line_id") WHERE "purchase_order_line_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serial_number_key" ON "serial_number" USING btree ("store_id","serial_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_number_batch" ON "serial_number" USING btree ("batch_id","position");--> statement-breakpoint
SELECT apply_store_rls();
