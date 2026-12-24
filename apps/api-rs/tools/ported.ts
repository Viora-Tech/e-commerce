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
  'customers.list': P(
    'customer, order, payment, refund',
    `${R}; phones decrypted (AES-256-GCM v1/v2, SETTINGS_SECRET + previous), phone search by blind index`,
    '29 filter sets + decryption check (v2, previous key, v1, wrong key, plain) + 4 roles',
  ),
  'customers.get': P(
    'customer, order, notification, customer_note, order_note, return_request, refund, company, customer_address, address, payment',
    `${R}; phone decrypted; contact phone suggestion via blind index`,
    'every customer of the store + fixtures, unknown id, suggestion takenBy',
  ),
  'products.facets': P('product, product_option, product_option_value, collection, store', `${R}; ICU localeCompare`, '1/1 with facet fixtures + 4 roles'),
  'products.get': P(
    'product, variant, inventory_level, product_option, product_option_value, variant_option_value, product_media, media, variant_media, variant_component',
    R,
    'every product of the store + bundle/pre-order fixtures, unknown id',
  ),
  'dashboard.tiles': P('store_member', R, '1/1 + 4 roles'),
  'dashboard.todos': P('store', R, '1/1 + 4 roles (TS wrote an activity row: #1909)'),
  'dashboard.summaryExtras': P('order, payment, inventory_level, variant, product', R, '1/1'),
  'customers.update': P(
    'customer (w), outbox_event (w), store_activity (w)',
    'customer row; customer.tags_changed + customer.updated events; activity row. Consent, a new phone, a GSTIN to check, a taken email → fallback',
    '4 cases x (output, row, outbox, activity) + 5 fallbacks writing nothing + role refusal',
  ),
  'products.update': P(
    'product (w), collection (r), outbox_event (w), store_activity (w)',
    'product row; catalog.products_changed, product.updated, product.published events; activity row. Handle change, or title/vendor/type with automatic collections → fallback',
    '5 cases x (output, row, outbox, activity) + 3 fallbacks writing nothing',
  ),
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
