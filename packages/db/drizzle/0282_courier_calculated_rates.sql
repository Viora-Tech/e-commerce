-- "Calculated by courier" shipping rates (1 Dec 2026): a rate priced live at checkout by a
-- connected courier app (ShipGlobal for addresses abroad) from the cart's weight and the
-- address, plus an optional handling fee. Both nullable: a null courier_app_id is the fixed
-- price every rate had before, so an older build keeps working during a rollback.
ALTER TABLE "shipping_rate" ADD COLUMN IF NOT EXISTS "courier_app_id" text;
ALTER TABLE "shipping_rate" ADD COLUMN IF NOT EXISTS "handling_fee_paise" integer;
