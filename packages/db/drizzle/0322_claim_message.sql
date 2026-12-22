-- Warranty claims: a back-and-forth thread between the shop and the customer on each claim. Status
-- changes are read from the claim's own step times, not copied here.
-- Additive: one new table, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "claim_message" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"author" text NOT NULL,
	"staff_user_id" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_by_customer_at" timestamp with time zone,
	"read_by_shop_at" timestamp with time zone,
	CONSTRAINT "claim_message_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "claim_message_claim_id_return_request_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."return_request"("id") ON DELETE cascade,
	CONSTRAINT "claim_message_author_check" CHECK ("author" in ('shop', 'customer')),
	CONSTRAINT "claim_message_body_check" CHECK (char_length("body") between 1 and 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "claim_message_claim" ON "claim_message" USING btree ("claim_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "claim_message_shop_unread" ON "claim_message" USING btree ("store_id","claim_id") WHERE "author" = 'customer' and "read_by_shop_at" is null;--> statement-breakpoint
SELECT apply_store_rls();
