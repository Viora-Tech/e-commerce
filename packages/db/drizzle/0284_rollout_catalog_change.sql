-- Rollouts: Catalogs as a change type, as Shopify's Add changes offers (1 Dec 2026). A catalog
-- change sets a catalog's status, price adjustment and "Include compare-at price" at the
-- rollout's start (an event puts them back at its end). The kind check gains 'catalog' and a
-- catalog is changed once per rollout. Additive: rows an older build wrote all still pass.
ALTER TABLE "rollout_change" DROP CONSTRAINT IF EXISTS "rollout_change_kind";
--> statement-breakpoint
ALTER TABLE "rollout_change" ADD CONSTRAINT "rollout_change_kind" CHECK ("kind" in ('theme', 'checkout_branding', 'discount', 'catalog'));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rollout_change_catalog_once" ON "rollout_change" USING btree ("rollout_id","target_id") WHERE "rollout_change"."kind" = 'catalog';
--> statement-breakpoint
SELECT apply_store_rls();
