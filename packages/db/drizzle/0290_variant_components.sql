-- Made from other items (9 Dec 2026): a variant may be made from one or more component variants
-- of any product in the store, each with a whole-number quantity (bundles and kits: HMLAB combo
-- "Hub + Short + Long" = Hub x1 + Short cable x1 + Long cable x1; skates Speed / 40 = Speed / 20 x2).
-- Generalises 0289's single "takes stock from" link. A bundle's `inventory_level` rows stay a
-- read-only mirror, now min over its components of floor(component available / quantity) per
-- location, so every stock reader keeps working unchanged. Writes are routed to the components in
-- app code (`inventory/shared-stock.ts`).
-- Additive: a new table, existing 0289 links copied into it with the same numbers, and the 0289
-- trigger functions replaced to read the new table. variant.stock_source_variant_id and
-- stock_multiplier stay in place (no longer read) so a same-day rollback keeps its data.
CREATE TABLE IF NOT EXISTS "variant_component" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"component_variant_id" uuid,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variant_component_quantity_check" CHECK ("quantity" >= 1 AND "quantity" <= 10000),
	CONSTRAINT "variant_component_not_self" CHECK ("component_variant_id" IS NULL OR "component_variant_id" <> "variant_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "variant_component" ADD CONSTRAINT "variant_component_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
-- The bundle goes, its recipe goes with it.
DO $$ BEGIN
  ALTER TABLE "variant_component" ADD CONSTRAINT "variant_component_variant_id_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variant"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
-- A deleted component leaves a hole (null), so the bundle reads 0 instead of selling short.
DO $$ BEGIN
  ALTER TABLE "variant_component" ADD CONSTRAINT "variant_component_component_variant_id_variant_id_fk" FOREIGN KEY ("component_variant_id") REFERENCES "public"."variant"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "variant_component_unique" ON "variant_component" USING btree ("variant_id","component_variant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "variant_component_component" ON "variant_component" USING btree ("component_variant_id");--> statement-breakpoint
SELECT apply_store_rls();--> statement-breakpoint

-- Existing 0289 links become one-component recipes with the same numbers.
INSERT INTO "variant_component" ("id", "store_id", "variant_id", "component_variant_id", "quantity")
SELECT gen_random_uuid(), v."store_id", v."id", v."stock_source_variant_id", v."stock_multiplier"
FROM "variant" v
WHERE v."stock_source_variant_id" IS NOT NULL AND v."stock_multiplier" IS NOT NULL
ON CONFLICT ("variant_id", "component_variant_id") DO NOTHING;--> statement-breakpoint

-- Rewrite one bundle's mirror rows (at one location, or every location a component has a row
-- at when null): min over components of floor(free / quantity); a component with no row there,
-- or a deleted one, counts as 0. Sets `koomerce.stock_link_sync` so the guard lets it through.
CREATE OR REPLACE FUNCTION stock_bundle_mirror(p_bundle uuid, p_location uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  prev text := coalesce(current_setting('koomerce.stock_link_sync', true), '');
BEGIN
  PERFORM set_config('koomerce.stock_link_sync', 'on', true);
  INSERT INTO "inventory_level" ("id", "store_id", "variant_id", "location_id", "on_hand", "reserved", "incoming", "fulfils_online")
  SELECT gen_random_uuid(), b."store_id", b."id", m."location_id", m."on_hand", 0, m."incoming", m."fulfils_online"
  FROM "variant" b
  JOIN (
    SELECT l."location_id",
           min(coalesce(greatest(0, s."on_hand" - s."reserved"), 0) / vc."quantity") AS "on_hand",
           min(coalesce(greatest(0, s."incoming"), 0) / vc."quantity") AS "incoming",
           coalesce(bool_or(s."fulfils_online"), false) AS "fulfils_online"
    FROM (
      SELECT DISTINCT c."location_id"
      FROM "variant_component" x
      JOIN "inventory_level" c ON c."variant_id" = x."component_variant_id"
      WHERE x."variant_id" = p_bundle
        AND c."location_id" IS NOT NULL
        AND (p_location IS NULL OR c."location_id" = p_location)
    ) l
    CROSS JOIN "variant_component" vc
    LEFT JOIN "inventory_level" s
      ON s."variant_id" = vc."component_variant_id" AND s."location_id" = l."location_id"
    WHERE vc."variant_id" = p_bundle
    GROUP BY l."location_id"
  ) m ON true
  WHERE b."id" = p_bundle
  ON CONFLICT ("variant_id", "location_id") DO UPDATE
    SET "on_hand" = EXCLUDED."on_hand",
        "reserved" = 0,
        "incoming" = EXCLUDED."incoming",
        "fulfils_online" = EXCLUDED."fulfils_online"
    WHERE ("inventory_level"."on_hand", "inventory_level"."reserved", "inventory_level"."incoming", "inventory_level"."fulfils_online")
      IS DISTINCT FROM (EXCLUDED."on_hand", 0, EXCLUDED."incoming", EXCLUDED."fulfils_online");
  PERFORM set_config('koomerce.stock_link_sync', prev, true);
END $$;--> statement-breakpoint

-- A component's stock changed: re-mirror every bundle made from it (one location, or all).
-- Same name as 0289 (it took the source then too), so nothing calling it breaks.
CREATE OR REPLACE FUNCTION stock_link_mirror(p_source uuid, p_location uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  b uuid;
BEGIN
  FOR b IN
    SELECT DISTINCT "variant_id" FROM "variant_component"
    WHERE "component_variant_id" = p_source
    ORDER BY "variant_id"
  LOOP
    PERFORM stock_bundle_mirror(b, p_location);
  END LOOP;
END $$;--> statement-breakpoint

-- Re-mirror one variant after its recipe changed: its rows are zeroed, then a bundle copies its
-- components (rows at places no component has a row read zero); a variant with its own stock
-- again is left at zero until counted.
CREATE OR REPLACE FUNCTION stock_link_resync(p_variant uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  prev text := coalesce(current_setting('koomerce.stock_link_sync', true), '');
BEGIN
  PERFORM set_config('koomerce.stock_link_sync', 'on', true);
  UPDATE "inventory_level" SET "on_hand" = 0, "reserved" = 0, "incoming" = 0
  WHERE "variant_id" = p_variant AND ("on_hand", "reserved", "incoming") IS DISTINCT FROM (0, 0, 0);
  PERFORM set_config('koomerce.stock_link_sync', prev, true);
  IF EXISTS (SELECT 1 FROM "variant_component" WHERE "variant_id" = p_variant) THEN
    PERFORM stock_bundle_mirror(p_variant, NULL);
  END IF;
END $$;--> statement-breakpoint

-- BEFORE: a bundle's row only ever holds the mirror. Outside a sync, stock columns are put back
-- to what its components say (the write is ignored, never applied twice).
CREATE OR REPLACE FUNCTION inventory_level_stock_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  oh integer;
  inc integer;
BEGIN
  IF current_setting('koomerce.stock_link_sync', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "variant_component" WHERE "variant_id" = NEW."variant_id") THEN
    RETURN NEW;
  END IF;
  SELECT min(coalesce(greatest(0, s."on_hand" - s."reserved"), 0) / vc."quantity"),
         min(coalesce(greatest(0, s."incoming"), 0) / vc."quantity")
  INTO oh, inc
  FROM "variant_component" vc
  LEFT JOIN "inventory_level" s
    ON s."variant_id" = vc."component_variant_id" AND s."location_id" = NEW."location_id"
  WHERE vc."variant_id" = NEW."variant_id";
  NEW."on_hand" := coalesce(oh, 0);
  NEW."incoming" := coalesce(inc, 0);
  NEW."reserved" := 0;
  RETURN NEW;
END $$;--> statement-breakpoint

-- AFTER: a component's row changed, so every bundle made from it follows.
CREATE OR REPLACE FUNCTION inventory_level_stock_link_follow() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('koomerce.stock_link_sync', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF NEW."location_id" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "variant_component" WHERE "component_variant_id" = NEW."variant_id") THEN
    PERFORM stock_link_mirror(NEW."variant_id", NEW."location_id");
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint

-- A recipe row added, changed or removed (a deleted component sets it null): the bundle follows.
CREATE OR REPLACE FUNCTION variant_component_resync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM stock_link_resync(OLD."variant_id");
  ELSE
    PERFORM stock_link_resync(NEW."variant_id");
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS variant_component_resync ON "variant_component";--> statement-breakpoint
CREATE TRIGGER variant_component_resync AFTER INSERT OR UPDATE OR DELETE ON "variant_component"
FOR EACH ROW EXECUTE FUNCTION variant_component_resync();
