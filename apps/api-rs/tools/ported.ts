/** What api-rs has ported, for the map: tables, side effects and the last parity result. */
const P = (tables: string, effects: string, parity: string) => ({ tables, effects, parity })
const R = 'read only'

export const PORTED: Record<string, { tables: string; effects: string; parity: string }> = {
  'orders.stats': P('order', R, '1/1 + phone app'),
  'orders.tabCounts': P('order', R, '1/1'),
  'orders.tiles': P('order', R, '1/1 + 4 roles'),
  'orders.toShipCount': P('order', R, '1/1'),
  'orders.couriers': P('shipment', R, '1/1'),
  'orders.facets': P('order, shipment, collection', R, '1/1'),
  'orders.linePeek': P('order_line, variant, media, product_media', R, '2/2 (TS wrote an activity row: #1908)'),
  'orders.list': P(
    'order, customer, order_line, shipment, shipment_shared_order, fulfillment_order, address, variant, media, product_media, return_request, collection_product',
    R,
    '33 filter sets + phone app + 4 roles + 3 no-session',
  ),
  'orders.ids': P('order, customer (+ filter tables)', R, '33 filter sets'),
  'products.stats': P('product, variant, inventory_level, store', R, '1/1 + 4 roles'),
  'products.list': P(
    'product, variant, variant_component, inventory_level, product_media, media, collection_product, store',
    R,
    '22 filter sets + 4 roles + 3 no-session',
  ),
  'inventory.locations': P(
    'location (ensure_default_location() may add the default one, as in TS)',
    R,
    '1/1 + 4 roles + 3 no-session',
  ),
  'customers.stats': P('customer, order, payment, refund', R, '1/1 + 4 roles'),
  'customers.tags': P('customer', R, '1/1 + 4 roles'),
  'orders.addNote': P(
    'order (r), order_note (w), store_activity (w)',
    'note row; activity row in a savepoint',
    'output, note row and activity row equal (+ unknown order)',
  ),
  'orders.setTags': P(
    'order (w), store_activity (w)',
    'order.tags; activity row in a savepoint; approval tick → fallback',
    'output, order row and activity row equal',
  ),
}
