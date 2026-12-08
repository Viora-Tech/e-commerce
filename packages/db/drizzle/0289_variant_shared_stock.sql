-- Shared stock (9 Dec 2026): a variant may take its stock from another variant of the same
-- product, N pieces per sale (Waimers skates: Speed / 40 uses 2 of Speed / 20). The source holds
-- the real count; the linked variant's inventory rows become a read-only mirror, kept by the
-- triggers below, so every reader of `inventory_level` (storefront, cart, admin lists, low stock)
-- sees floor(source available / multiplier) per location without knowing about links.
-- Writes for a linked variant are routed to its source in app code (`inventory/shared-stock.ts`);
-- a write that reaches a linked row anyway is ignored (the row is put back to the mirror).
-- Additive only: two nullable columns, one index, two triggers. RLS already on both tables.
ALTER TABLE "variant" ADD COLUMN IF NOT EXISTS "stock_source_variant_id" uuid REFERENCES "variant"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "variant" ADD COLUMN IF NOT EXISTS "stock_multiplier" integer;--> statement-breakpoint
ALTER TABLE "variant" DROP CONSTRAINT IF EXISTS "variant_stock_link_check";--> statement-breakpoint
ALTER TABLE "variant" ADD CONSTRAINT "variant_stock_link_check" CHECK (
  "stock_source_variant_id" IS NULL
  OR ("stock_source_variant_id" <> "id" AND "stock_multiplier" IS NOT NULL AND "stock_multiplier" >= 1)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "variant_stock_source" ON "variant" USING btree ("stock_source_variant_id") WHERE "stock_source_variant_id" IS NOT NULL;--> statement-breakpoint

-- Rewrite the mirror rows of every variant linked to `p_source` (at one location, or all when
-- null). Sets `koomerce.stock_link_sync` so the guard trigger lets these writes through.
CREATE OR REPLACE FUNCTION stock_link_mirror(p_source uuid, p_location uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  prev text := coalesce(current_setting('koomerce.stock_link_sync', true), '');
BEGIN
  PERFORM set_config('koomerce.stock_link_sync', 'on', true);
  INSERT INTO "inventory_level" ("id", "store_id", "variant_id", "location_id", "on_hand", "reserved", "incoming", "fulfils_online")
  SELECT gen_random_uuid(), s."store_id", v."id", s."location_id",
         greatest(0, s."on_hand" - s."reserved") / v."stock_multiplier",
         0,
         greatest(0, s."incoming") / v."stock_multiplier",
         s."fulfils_online"
  FROM "inventory_level" s
  JOIN "variant" v ON v."stock_source_variant_id" = s."variant_id"
  WHERE s."variant_id" = p_source
    AND s."location_id" IS NOT NULL
    AND (p_location IS NULL OR s."location_id" = p_location)
  ON CONFLICT ("variant_id", "location_id") DO UPDATE
    SET "on_hand" = EXCLUDED."on_hand",
        "reserved" = 0,
        "incoming" = EXCLUDED."incoming",
        "fulfils_online" = EXCLUDED."fulfils_online"
    WHERE ("inventory_level"."on_hand", "inventory_level"."reserved", "inventory_level"."incoming", "inventory_level"."fulfils_online")
      IS DISTINCT FROM (EXCLUDED."on_hand", 0, EXCLUDED."incoming", EXCLUDED."fulfils_online");
  PERFORM set_config('koomerce.stock_link_sync', prev, true);
END $$;--> statement-breakpoint

-- Re-mirror one variant after its link changed: linked, its rows copy the source (rows at places
-- the source has no row read zero); unlinked, the mirror values are cleared to zero.
CREATE OR REPLACE FUNCTION stock_link_resync(p_variant uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  prev text := coalesce(current_setting('koomerce.stock_link_sync', true), '');
  src uuid;
BEGIN
  SELECT "stock_source_variant_id" INTO src FROM "variant" WHERE "id" = p_variant;
  PERFORM set_config('koomerce.stock_link_sync', 'on', true);
  UPDATE "inventory_level" SET "on_hand" = 0, "reserved" = 0, "incoming" = 0
  WHERE "variant_id" = p_variant AND ("on_hand", "reserved", "incoming") IS DISTINCT FROM (0, 0, 0);
  PERFORM set_config('koomerce.stock_link_sync', prev, true);
  IF src IS NOT NULL THEN
    PERFORM stock_link_mirror(src, NULL);
  END IF;
END $$;--> statement-breakpoint

-- BEFORE: a linked variant's row only ever holds the mirror. Outside a sync, stock columns are
-- put back to what the source says (the write is ignored, never applied twice).
CREATE OR REPLACE FUNCTION inventory_level_stock_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  src uuid;
  mult integer;
  s record;
BEGIN
  IF current_setting('koomerce.stock_link_sync', true) = 'on' THEN
    RETURN NEW;
  END IF;
  SELECT "stock_source_variant_id", "stock_multiplier" INTO src, mult FROM "variant" WHERE "id" = NEW."variant_id";
  IF src IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "on_hand", "reserved", "incoming" INTO s FROM "inventory_level"
  WHERE "variant_id" = src AND "location_id" = NEW."location_id";
  IF FOUND THEN
    NEW."on_hand" := greatest(0, s."on_hand" - s."reserved") / mult;
    NEW."incoming" := greatest(0, s."incoming") / mult;
  ELSE
    NEW."on_hand" := 0;
    NEW."incoming" := 0;
  END IF;
  NEW."reserved" := 0;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS inventory_level_stock_link_guard ON "inventory_level";--> statement-breakpoint
CREATE TRIGGER inventory_level_stock_link_guard BEFORE INSERT OR UPDATE ON "inventory_level"
FOR EACH ROW EXECUTE FUNCTION inventory_level_stock_link_guard();--> statement-breakpoint

-- AFTER: a source's row changed, so the variants that take stock from it follow.
CREATE OR REPLACE FUNCTION inventory_level_stock_link_follow() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('koomerce.stock_link_sync', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF NEW."location_id" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "variant" WHERE "stock_source_variant_id" = NEW."variant_id") THEN
    PERFORM stock_link_mirror(NEW."variant_id", NEW."location_id");
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS inventory_level_stock_link_follow ON "inventory_level";--> statement-breakpoint
CREATE TRIGGER inventory_level_stock_link_follow AFTER INSERT OR UPDATE ON "inventory_level"
FOR EACH ROW EXECUTE FUNCTION inventory_level_stock_link_follow();
