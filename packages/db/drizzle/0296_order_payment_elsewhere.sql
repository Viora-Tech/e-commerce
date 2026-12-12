-- Cancel and refund guard (12 Dec 2026, Claw #2573): true when the order belongs to p_store_id
-- and one of its payment rows was written under another store. Under RLS the store cannot see
-- that payment, so only this function can tell; it returns one boolean, never the row.
CREATE OR REPLACE FUNCTION order_payment_elsewhere(p_store_id uuid, p_order_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM payment p
    JOIN "order" o ON o.id = p.order_id
    WHERE p.order_id = p_order_id
      AND o.store_id = p_store_id
      AND p.store_id <> p_store_id
  );
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION order_payment_elsewhere(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION order_payment_elsewhere(uuid, uuid) TO app;--> statement-breakpoint
SELECT apply_store_rls();
