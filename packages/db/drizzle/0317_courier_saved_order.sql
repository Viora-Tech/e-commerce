-- Orders a courier saved while booking but was not paid for (ShipGlobal with an empty wallet), so
-- Create shipment continues the same order instead of adding a second one.
-- No foreign keys to "order" or "fulfillment_order" on purpose: the row is written from its own
-- transaction while the booking still holds the order's row lock, and a foreign key would wait
-- for that lock.
CREATE TABLE IF NOT EXISTS "courier_saved_order" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"fulfillment_order_id" uuid,
	"provider" text NOT NULL,
	"number" text NOT NULL,
	"details" text NOT NULL,
	"payment" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_saved_order_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "courier_saved_order_number" ON "courier_saved_order" USING btree ("order_id","provider","number");--> statement-breakpoint
-- The worker takes back saved orders of cancelled orders; it only learns which stores to visit.
CREATE OR REPLACE FUNCTION stores_with_saved_orders_to_cancel() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT s.store_id FROM courier_saved_order s
  JOIN "order" o ON o.id = s.order_id
  WHERE o.status = 'cancelled' AND s.payment <> 'left';
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_saved_orders_to_cancel() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_saved_orders_to_cancel() TO app;--> statement-breakpoint
SELECT apply_store_rls();
