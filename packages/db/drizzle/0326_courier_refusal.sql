-- Booking screen: a courier service that gave no tracking number for a PIN code, marked "Failed
-- earlier today" for 24 hours (#2627). Additive only: one new table, so an older build runs
-- unchanged.
CREATE TABLE IF NOT EXISTS "courier_refusal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"provider_id" text NOT NULL,
	"service_id" text DEFAULT '' NOT NULL,
	"service_label" text DEFAULT '' NOT NULL,
	"pincode" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_refusal_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "courier_refusal_lookup" ON "courier_refusal" USING btree ("store_id","pincode","created_at");--> statement-breakpoint
SELECT apply_store_rls();
