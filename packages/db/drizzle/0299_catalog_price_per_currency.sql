-- Markets › Catalogs: a variant may have one fixed price in each market currency (15 Dec 2026),
-- where it could have one in all. Only the unique key widens, from (catalog, variant) to
-- (catalog, variant, currency): every stored row already satisfies it, and no row is changed.
-- An older build keeps reading and writing during a rollback.
CREATE UNIQUE INDEX IF NOT EXISTS "catalog_price_unique_currency" ON "catalog_price" USING btree ("catalog_id","variant_id","currency");
--> statement-breakpoint
DROP INDEX IF EXISTS "catalog_price_unique";
