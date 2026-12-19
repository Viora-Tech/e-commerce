-- A sale no longer empties the storefront's page cache (17 Dec 2026). Triggers only: no table,
-- column or row changes.
-- A stock write used to send the same `<store id>` as a price edit, so each sale made the next view
-- of every page a full render. It now sends `<store id>:stock`, and the storefront may show the
-- copy from before the sale for at most 30 s while it draws the new one.
-- Code from before this migration ignores `:stock` and would miss the change, and the storefront
-- and the worker deploy separately. So the trigger looks at who is listening: while a process of the
-- old code listens (session name 'storefront-cache'), or none of the new code does
-- ('storefront-cache-v2', STOREFRONT_LISTENER_NAME in src/storefront-cache.ts), it sends the plain
-- id as before. Any deploy order and any rollback is safe.
CREATE OR REPLACE FUNCTION storefront_cache_stock_payload(sid uuid) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE
  understood boolean;
BEGIN
  SELECT bool_or(a.application_name = 'storefront-cache-v2')
    AND NOT bool_or(a.application_name = 'storefront-cache')
  INTO understood
  FROM pg_stat_get_activity(NULL) a
  WHERE a.datid = (SELECT d.oid FROM pg_database d WHERE d.datname = current_database())
    AND a.application_name IN ('storefront-cache', 'storefront-cache-v2');
  RETURN sid::text || CASE WHEN understood THEN ':stock' ELSE '' END;
EXCEPTION WHEN insufficient_privilege THEN
  -- A server that hides its sessions: the plain id. An order never fails over a cache message.
  RETURN sid::text;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION storefront_cache_notify_stock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  sid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    sid := OLD.store_id;
  ELSE
    sid := NEW.store_id;
  END IF;
  PERFORM pg_notify('storefront_cache', storefront_cache_stock_payload(sid));
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS storefront_cache_notify ON "inventory_level";--> statement-breakpoint
CREATE TRIGGER storefront_cache_notify AFTER INSERT OR UPDATE OR DELETE ON "inventory_level"
FOR EACH ROW EXECUTE FUNCTION storefront_cache_notify_stock();--> statement-breakpoint
-- An order that uses a discount counts the use on the discount's row, in the same transaction as
-- the stock. That count shows on no page until it reaches (or leaves) the usage limit, when the
-- discount stops (or starts) applying: only then does it still drop the pages at once.
CREATE OR REPLACE FUNCTION storefront_cache_notify_discount() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM pg_notify('storefront_cache', OLD.store_id::text);
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE'
    AND NEW.used_count IS DISTINCT FROM OLD.used_count
    AND COALESCE(NEW.used_count >= NEW.usage_limit, false)
      = COALESCE(OLD.used_count >= OLD.usage_limit, false)
    AND (to_jsonb(NEW) - '{used_count,updated_at}'::text[])
      = (to_jsonb(OLD) - '{used_count,updated_at}'::text[]) THEN
    PERFORM pg_notify('storefront_cache', storefront_cache_stock_payload(NEW.store_id));
    RETURN NULL;
  END IF;
  PERFORM pg_notify('storefront_cache', NEW.store_id::text);
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS storefront_cache_notify ON "discount";--> statement-breakpoint
CREATE TRIGGER storefront_cache_notify AFTER INSERT OR UPDATE OR DELETE ON "discount"
FOR EACH ROW EXECUTE FUNCTION storefront_cache_notify_discount();
