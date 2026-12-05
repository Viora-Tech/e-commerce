-- "Also update the cost on orders already sold" (5 Dec 2026): which purchase order gave a sold
-- order line its cost, so the opt-in refill only moves lines that purchase order (or its
-- inbound shipment group) costed and never overwrites another purchase order's cost or a cost
-- fixed by hand. Additive only: one nullable column on `order_line` (RLS already on); no
-- foreign key, so deleting a purchase order never touches orders.
ALTER TABLE "order_line" ADD COLUMN IF NOT EXISTS "cost_purchase_order_id" uuid;
