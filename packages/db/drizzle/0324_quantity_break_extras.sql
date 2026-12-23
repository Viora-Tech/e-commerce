-- Quantity breaks phase 2: a free gift per tier, up to 3 paid add-ons and an A/B test per deal.
-- Additive only: nullable jsonb columns and one new table, so an older build runs unchanged and
-- every phase 1 deal (all new columns null) behaves exactly as before.
ALTER TABLE "quantity_break_deal" ADD COLUMN IF NOT EXISTS "gift" jsonb;--> statement-breakpoint
ALTER TABLE "quantity_break_deal" ADD COLUMN IF NOT EXISTS "addon" jsonb;--> statement-breakpoint
ALTER TABLE "quantity_break_deal" ADD COLUMN IF NOT EXISTS "ab_test" jsonb;--> statement-breakpoint
-- A deal's gift or add-on line in a cart: priced by the server (`quantity-breaks/extras-cart.ts`).
ALTER TABLE "cart_line" ADD COLUMN IF NOT EXISTS "deal_extra" jsonb;--> statement-breakpoint
-- The shopper's gift picks per deal (colour, or removed), so a gift that left comes back as picked.
ALTER TABLE "cart" ADD COLUMN IF NOT EXISTS "deal_gifts" jsonb;--> statement-breakpoint
-- The same mark on the order line: "Free gift" or "Add-on" on the order and invoice.
ALTER TABLE "order_line" ADD COLUMN IF NOT EXISTS "deal_extra" jsonb;--> statement-breakpoint
-- One row per visitor and A/B test: the version they saw, for revenue per visitor.
CREATE TABLE IF NOT EXISTS "quantity_break_ab_visit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"test_id" uuid NOT NULL,
	"visitor_id" text NOT NULL,
	"arm" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quantity_break_ab_visit_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "quantity_break_ab_visit_deal_id_quantity_break_deal_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."quantity_break_deal"("id") ON DELETE cascade,
	CONSTRAINT "quantity_break_ab_visit_arm_check" CHECK ("arm" in ('a', 'b'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quantity_break_ab_visit_visitor" ON "quantity_break_ab_visit" USING btree ("store_id","test_id","visitor_id");--> statement-breakpoint
SELECT apply_store_rls();
