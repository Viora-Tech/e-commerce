-- Mark as replacement (15 Dec 2026): an order that replaces an earlier one (faulty item, different
-- item or store credit spent on a new order) is linked to it, so the two read as one sale.
-- Real case: #1559 was faulty, the customer spent the credit on #2601, and #2601 counted as a new
-- sale. order_replacement holds the link, the company's (supplier's) credit, the reason and
-- whether the faulty item came back. order.carried_over_paise is how much of the replacement's
-- total is the old order's money, so every report can leave it out: null on an ordinary order.
-- Additive: one nullable column and one new table; an older build ignores both.
ALTER TABLE "order" ADD COLUMN IF NOT EXISTS "carried_over_paise" integer;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "order_replacement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"replaces_order_id" uuid NOT NULL,
	"reason" text,
	"supplier_credit_paise" integer,
	"item_state" text DEFAULT 'waiting' NOT NULL,
	"item_received_on" date,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_replacement_not_self" CHECK ("order_id" <> "replaces_order_id"),
	CONSTRAINT "order_replacement_credit" CHECK ("supplier_credit_paise" IS NULL OR "supplier_credit_paise" >= 0),
	CONSTRAINT "order_replacement_item_state" CHECK ("item_state" in ('waiting', 'received', 'not_returning'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "order_replacement" ADD CONSTRAINT "order_replacement_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
-- Either order deleted: the link goes with it.
DO $$ BEGIN
  ALTER TABLE "order_replacement" ADD CONSTRAINT "order_replacement_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "order_replacement" ADD CONSTRAINT "order_replacement_replaces_order_id_order_id_fk" FOREIGN KEY ("replaces_order_id") REFERENCES "public"."order"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
-- An order replaces at most one order, and is replaced at most once.
CREATE UNIQUE INDEX IF NOT EXISTS "order_replacement_order" ON "order_replacement" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_replacement_replaces" ON "order_replacement" USING btree ("replaces_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_replacement_store" ON "order_replacement" USING btree ("store_id");--> statement-breakpoint
SELECT apply_store_rls();
