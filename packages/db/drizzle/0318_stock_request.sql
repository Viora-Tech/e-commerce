-- "Scan a new code" in the phone app: every save that went through, with the answer it got, so the
-- same request sent again (lost answer, double tap) never adds stock or serial numbers twice.
-- Additive: one new table, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "stock_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"input_hash" text NOT NULL,
	"answer" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_request_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stock_request_request" ON "stock_request" USING btree ("store_id","request_id");--> statement-breakpoint
SELECT apply_store_rls();
