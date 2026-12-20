-- READ ONLY. Products whose count was probably lowered by hand for pre-orders after a delivery.
--
-- Until 20 Dec 2026 the product page showed the on-hand count under the word "Available", so after
-- receiving 10 units with 5 pre-orders waiting it read 10 and the owner took 5 off by hand. The
-- stock engine had already kept those 5 back, so such a product is now too low by that amount.
--
-- For each purchase order receipt: the units orders were waiting for at that moment, and the manual
-- decreases in the 14 days after it (up to the variant's next receipt). A row is a LIKELY case, not
-- a proven one: check it with the owner before adding anything back. Packing an order is logged
-- as `sold`, so a decrease the owner saved as "Sold offline" is not looked at here.
--
-- Run with the store's slug, in a read-only transaction:
--   BEGIN READ ONLY; \set slug waimers  \i scripts/queries/stock-lowered-after-receiving.sql  ROLLBACK;
WITH shop AS (
  SELECT id FROM store WHERE slug = :'slug'
),
receipt AS (
  SELECT a.variant_id, a.location_id, a.delta AS received, a.note, a.created_at,
         least(
           lead(a.created_at) OVER (PARTITION BY a.variant_id ORDER BY a.created_at),
           a.created_at + interval '14 days'
         ) AS until
  FROM inventory_adjustment a
  WHERE a.store_id = (SELECT id FROM shop)
    AND a.reason = 'received'
    AND a.note LIKE 'Purchase order #%'
),
waiting AS (
  SELECT r.*,
         (SELECT coalesce(sum(ol.quantity), 0)::int
          FROM order_line ol
          JOIN "order" o ON o.id = ol.order_id
          WHERE ol.variant_id = r.variant_id
            AND o.placed_at < r.created_at
            AND o.status NOT IN ('draft', 'cancelled')
            AND (o.fulfilled_at IS NULL OR o.fulfilled_at > r.created_at)) AS held
  FROM receipt r
),
lowered AS (
  SELECT w.*, d.taken, d.first_at, d.who
  FROM waiting w
  CROSS JOIN LATERAL (
    SELECT coalesce(-sum(a.delta), 0)::int AS taken,
           min(a.created_at) AS first_at,
           string_agg(DISTINCT a.actor_name, ', ') AS who
    FROM inventory_adjustment a
    WHERE a.variant_id = w.variant_id
      AND a.created_at > w.created_at
      AND a.created_at <= w.until
      AND a.delta < 0
      AND a.actor_name IS NOT NULL
      AND a.reason IN ('correction', 'damaged', 'other')
      AND (a.note IS NULL OR a.note = 'Bulk edit')
  ) d
)
SELECT p.title AS product, v.title AS variant, v.sku,
       l.note AS receipt, l.created_at::date AS received_on, l.received,
       l.held AS orders_waiting, l.taken AS taken_off_by_hand, l.first_at::date AS taken_on, l.who,
       lv.on_hand, lv.reserved, lv.on_hand - lv.reserved AS available_now,
       least(l.taken, l.held) AS probably_too_low_by
FROM lowered l
JOIN variant v ON v.id = l.variant_id
JOIN product p ON p.id = v.product_id
LEFT JOIN inventory_level lv ON lv.variant_id = l.variant_id AND lv.location_id = l.location_id
WHERE l.held > 0
  AND l.taken BETWEEN greatest(1, ceil(l.held * 0.7)) AND ceil(l.held * 1.3)
ORDER BY l.created_at DESC, p.title, v.title;
