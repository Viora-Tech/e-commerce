-- Cart drawer & upsells app, many carts (29 Nov 2026): a store keeps several cart drawers (live
-- and draft, Upcart's carts list). `role` says which one shoppers get: 'a' is the store's main
-- cart (shown when live), 'b' is the A/B test's other cart, null is a draft on the shelf. At most
-- one of each per store. Additive: a nullable column, a backfill and a partial unique index.
ALTER TABLE "cart_drawer" ADD COLUMN IF NOT EXISTS "role" text;
--> statement-breakpoint
-- Before this, the oldest row was Version A and the next one (with a traffic share) Version B.
UPDATE "cart_drawer" d SET "role" = CASE WHEN r.rn = 1 THEN 'a' ELSE 'b' END
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "store_id" ORDER BY "created_at") AS rn
  FROM "cart_drawer"
) r
WHERE d."id" = r."id" AND d."role" IS NULL
  AND (r.rn = 1 OR (r.rn = 2 AND d."traffic_percent" IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cart_drawer_store_role" ON "cart_drawer" USING btree ("store_id","role") WHERE "cart_drawer"."role" IS NOT NULL;
