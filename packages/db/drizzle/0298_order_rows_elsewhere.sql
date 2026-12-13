-- Claw Gears #2573 (13 Dec 2026): the 10 Dec webhook bug wrote rows of a Claw order (its payment,
-- parcel, outbox events, GST queue draft, note, notification) under Waimers' store_id. Under RLS
-- the Claw admin cannot see them: Cancel tried to write a second parcel and hit
-- fulfillment_order_position (a 500), and Delete would hit the order's foreign keys.
--
-- Three narrow SECURITY DEFINER helpers. Each acts only on rows that reference ONE order, only
-- when that order belongs to p_store_id, and only when p_store_id is the transaction's own store
-- (app.store_id, set by withStore). Nothing else in another store is read or changed.

-- Which kinds of this order's rows sit in another store (names only, never the rows).
-- 'invoice_numbered' is a numbered GST document, kept for GST returns.
CREATE OR REPLACE FUNCTION order_rows_elsewhere(p_store_id uuid, p_order_id uuid)
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  kinds text[] := '{}';
BEGIN
  IF p_store_id IS DISTINCT FROM nullif(current_setting('app.store_id', true), '')::uuid
     OR NOT EXISTS (SELECT 1 FROM "order" WHERE id = p_order_id AND store_id = p_store_id) THEN
    RETURN kinds;
  END IF;
  IF EXISTS (SELECT 1 FROM order_line WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'order_line'::text); END IF;
  IF EXISTS (SELECT 1 FROM payment WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'payment'::text); END IF;
  IF EXISTS (SELECT 1 FROM refund WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'refund'::text); END IF;
  IF EXISTS (SELECT 1 FROM fulfillment_order WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'fulfillment_order'::text); END IF;
  IF EXISTS (SELECT 1 FROM shipment WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'shipment'::text); END IF;
  IF EXISTS (SELECT 1 FROM return_request WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'return_request'::text); END IF;
  IF EXISTS (SELECT 1 FROM invoice WHERE order_id = p_order_id AND store_id <> p_store_id AND number IS NOT NULL) THEN
    kinds := array_append(kinds, 'invoice_numbered'::text); END IF;
  IF EXISTS (SELECT 1 FROM invoice WHERE order_id = p_order_id AND store_id <> p_store_id AND number IS NULL) THEN
    kinds := array_append(kinds, 'invoice_draft'::text); END IF;
  IF EXISTS (SELECT 1 FROM order_note WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'order_note'::text); END IF;
  IF EXISTS (SELECT 1 FROM notification WHERE order_id = p_order_id AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'notification'::text); END IF;
  IF EXISTS (SELECT 1 FROM outbox_event WHERE payload->>'orderId' = p_order_id::text AND store_id <> p_store_id) THEN
    kinds := array_append(kinds, 'outbox_event'::text); END IF;
  RETURN kinds;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION order_rows_elsewhere(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION order_rows_elsewhere(uuid, uuid) TO app;--> statement-breakpoint

-- The order's parcels written under another store come home when they ship from one of the
-- order's own store's locations (routing picked the order's own stock), so Cancel releases their
-- stock and packing works as for any order. Returns how many of its parcels are still elsewhere
-- (a location of another store: left alone; the caller must not write a second set).
CREATE OR REPLACE FUNCTION adopt_order_parcels(p_store_id uuid, p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  left_elsewhere integer;
BEGIN
  IF p_store_id IS DISTINCT FROM nullif(current_setting('app.store_id', true), '')::uuid
     OR NOT EXISTS (SELECT 1 FROM "order" WHERE id = p_order_id AND store_id = p_store_id) THEN
    RETURN 0;
  END IF;
  WITH moved AS (
    UPDATE fulfillment_order fo SET store_id = p_store_id, updated_at = now()
    WHERE fo.order_id = p_order_id
      AND fo.store_id <> p_store_id
      AND EXISTS (SELECT 1 FROM location l WHERE l.id = fo.location_id AND l.store_id = p_store_id)
    RETURNING fo.id
  )
  UPDATE fulfillment_order_line fol SET store_id = p_store_id
  FROM moved
  WHERE fol.fulfillment_order_id = moved.id
    AND EXISTS (
      SELECT 1 FROM order_line ol WHERE ol.id = fol.order_line_id AND ol.order_id = p_order_id
    );
  SELECT count(*) INTO left_elsewhere FROM fulfillment_order
  WHERE order_id = p_order_id AND store_id <> p_store_id;
  RETURN left_elsewhere;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION adopt_order_parcels(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION adopt_order_parcels(uuid, uuid) TO app;--> statement-breakpoint

-- Delete order: removes this order's rows that sit in another store, so the order row can go.
-- Only for an order Delete order accepts (cancelled, archived or test). Refuses (raises) when a
-- row it must not remove is there: an order line, a return, or a numbered GST document.
CREATE OR REPLACE FUNCTION purge_order_rows_elsewhere(p_store_id uuid, p_order_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  kinds text[];
BEGIN
  IF p_store_id IS DISTINCT FROM nullif(current_setting('app.store_id', true), '')::uuid THEN
    RAISE EXCEPTION 'purge_order_rows_elsewhere: not this transaction''s store';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "order" WHERE id = p_order_id AND store_id = p_store_id
      AND (status = 'cancelled' OR archived_at IS NOT NULL OR is_test)
  ) THEN
    RAISE EXCEPTION 'purge_order_rows_elsewhere: order not deletable in this store';
  END IF;
  kinds := order_rows_elsewhere(p_store_id, p_order_id);
  IF kinds && ARRAY['order_line', 'return_request', 'invoice_numbered'] THEN
    RAISE EXCEPTION 'purge_order_rows_elsewhere: % kept', kinds;
  END IF;
  -- Links into the rows going away are cleared first (any store, this order's rows only).
  UPDATE invoice SET fulfillment_order_id = NULL
  WHERE order_id = p_order_id AND fulfillment_order_id IN (
    SELECT id FROM fulfillment_order WHERE order_id = p_order_id AND store_id <> p_store_id);
  UPDATE shipment SET fulfillment_order_id = NULL
  WHERE order_id = p_order_id AND fulfillment_order_id IN (
    SELECT id FROM fulfillment_order WHERE order_id = p_order_id AND store_id <> p_store_id);
  UPDATE gift_card_transaction SET order_id = NULL, payment_id = NULL
  WHERE order_id = p_order_id AND store_id <> p_store_id;
  UPDATE gift_card_transaction SET payment_id = NULL
  WHERE payment_id IN (SELECT id FROM payment WHERE order_id = p_order_id AND store_id <> p_store_id);
  DELETE FROM invoice WHERE order_id = p_order_id AND store_id <> p_store_id AND number IS NULL;
  UPDATE invoice SET refund_id = NULL
  WHERE order_id = p_order_id AND refund_id IN (
    SELECT id FROM refund WHERE order_id = p_order_id AND (
      store_id <> p_store_id
      OR payment_id IN (SELECT id FROM payment WHERE order_id = p_order_id AND store_id <> p_store_id)));
  -- The order's refunds in another store, and any of its refunds against a payment there.
  DELETE FROM refund WHERE order_id = p_order_id AND (
    store_id <> p_store_id
    OR payment_id IN (SELECT id FROM payment WHERE order_id = p_order_id AND store_id <> p_store_id));
  DELETE FROM shipment WHERE order_id = p_order_id AND store_id <> p_store_id;
  DELETE FROM fulfillment_order WHERE order_id = p_order_id AND store_id <> p_store_id;
  DELETE FROM payment WHERE order_id = p_order_id AND store_id <> p_store_id;
  DELETE FROM discount_usage WHERE order_id = p_order_id AND store_id <> p_store_id;
  DELETE FROM notification WHERE order_id = p_order_id AND store_id <> p_store_id;
  DELETE FROM order_note WHERE order_id = p_order_id AND store_id <> p_store_id;
  DELETE FROM outbox_event WHERE payload->>'orderId' = p_order_id::text AND store_id <> p_store_id;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_order_rows_elsewhere(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_order_rows_elsewhere(uuid, uuid) TO app;--> statement-breakpoint
SELECT apply_store_rls();
