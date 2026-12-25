-- Year recap app: the customers a merchant chose to send their recap link to, one row per
-- customer, year and channel, sent in batches by the worker from `send_at`. Additive only: one
-- new table and one id lookup for the worker, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "year_recap_send" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"customer_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"to" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"send_at" timestamp with time zone NOT NULL,
	"message_id" uuid,
	"code" text,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "year_recap_send_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "year_recap_send_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade,
	CONSTRAINT "year_recap_send_status" CHECK ("status" in ('queued','sent','failed','skipped')),
	CONSTRAINT "year_recap_send_channel" CHECK ("channel" in ('email','whatsapp'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "year_recap_send_once" ON "year_recap_send" USING btree ("store_id","year","customer_id","channel");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "year_recap_send_due" ON "year_recap_send" USING btree ("store_id","status","send_at");--> statement-breakpoint
-- The worker's tick asks which stores have recap messages due; ids only, past RLS.
CREATE OR REPLACE FUNCTION stores_with_recap_sends() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT store_id FROM year_recap_send WHERE status = 'queued' AND send_at <= now();
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_recap_sends() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_recap_sends() TO app;
--> statement-breakpoint
SELECT apply_store_rls();
