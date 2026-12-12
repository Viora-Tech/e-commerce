-- "Customer emails stopped" watch (12 Dec 2026): the worker's hourly check visits only stores
-- with at least `min_orders` real orders placed since `since` (no drafts, test orders or
-- imports), then works per store under RLS. Ids only. No table change.
CREATE OR REPLACE FUNCTION stores_with_recent_orders(since timestamptz, min_orders integer)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT store_id FROM "order"
  WHERE placed_at >= since
    AND status <> 'draft'
    AND is_test = false
    AND imported_from IS NULL
  GROUP BY store_id
  HAVING count(*) >= min_orders;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_recent_orders(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_recent_orders(timestamptz, integer) TO app;--> statement-breakpoint
SELECT apply_store_rls();
