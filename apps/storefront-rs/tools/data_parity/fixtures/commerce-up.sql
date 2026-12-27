-- Test rows for the storefront-rs page data parity check: carts Next re-prices (pre-order
-- campaigns, Quantity breaks gifts and add-ons, an A/B test), a signed-in shopper with orders and
-- addresses, and picked recommendations. Made-up people only (example.test, 555 numbers).
-- LOCAL DATABASE ONLY. Undo with commerce-down.sql. Every new id starts with 01a2f100-; three
-- existing products join campaigns (preorder_campaign_id, put back to null by the down script).
begin;
set local app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';
\set st '''01a291d0-7db4-7741-8351-91fff6736828'''

-- Pre-order campaigns: 15% off; paused; one market (the test India market, when it exists);
-- one warehouse.
insert into preorder_campaign (id, store_id, name, status, discount_type, discount_value, market_ids, location_ids) values
 ('01a2f100-0001-7000-8000-000000000001', :st, 'TEST 15% off', 'active', 'percentage', 15, '{}', '{}'),
 ('01a2f100-0001-7000-8000-000000000002', :st, 'TEST paused', 'paused', 'fixed', 50000, '{}', '{}'),
 ('01a2f100-0001-7000-8000-000000000003', :st, 'TEST one market', 'active', 'fixed', 100000, '{00000000-0000-4000-a000-000000000001}', '{}'),
 ('01a2f100-0001-7000-8000-000000000004', :st, 'TEST one warehouse', 'active', 'fixed', 100000, '{}', '{ae7abfbd-d154-4452-a9e2-223b67059660}');
update product set preorder_campaign_id = '01a2f100-0001-7000-8000-000000000001' where id = '01a291d0-7e3e-76f3-beda-c54ec1158624';
update product set preorder_campaign_id = '01a2f100-0001-7000-8000-000000000003' where id = '01a291d0-7faa-75cb-8cc6-422dae58dd8f';
update product set preorder_campaign_id = '01a2f100-0001-7000-8000-000000000004' where id = '01a291d0-7fcb-703d-b8d2-df8ff7a3dbd8';

-- Quantity breaks deals. D1: inosuke pad, tiers 2 and 3, a gift (claw pad: 1 at 2, 2 at 3) and
-- 20% off the nezuko pad from 2. D2: tanjiro pad, gift nico pad, zenitsu pad for Rs 999, with an
-- A/B test running (B: other tiers, gift kept, add-on off). D3: paused.
insert into discount (id, store_id, title, kind, method, value, type, applies_to, applies_to_ids, tiers, tier_count_mode, status, managed_by, combines_with) values
 ('01a2f100-0003-7000-8000-000000000001', :st, 'TEST deal 1', 'automatic', 'percent', 0, 'products', 'products', '["01a291d0-7f11-7742-a457-1def5ba24f81"]',
  '[{"quantity": 2, "method": "percent", "value": 1000}, {"quantity": 3, "method": "percent", "value": 1500}]', 'per_product', 'active', 'quantity-breaks', '{"order": true, "products": true, "shipping": true}'),
 ('01a2f100-0003-7000-8000-000000000002', :st, 'TEST deal 2', 'automatic', 'percent', 0, 'products', 'products', '["01a291d0-7f42-73d4-847f-69285a863cb1"]',
  '[{"quantity": 2, "method": "percent", "value": 1000}]', 'per_product', 'active', 'quantity-breaks', '{"order": true, "products": true, "shipping": true}'),
 ('01a2f100-0003-7000-8000-000000000003', :st, 'TEST deal 3', 'automatic', 'percent', 0, 'products', 'all', '[]',
  '[{"quantity": 1, "method": "percent", "value": 500}]', 'per_product', 'disabled', 'quantity-breaks', '{"order": true, "products": true, "shipping": true}');
insert into quantity_break_deal (id, store_id, discount_id, name, default_quantity, gift, addon, ab_test) values
 ('01a2f100-0004-7000-8000-000000000001', :st, '01a2f100-0003-7000-8000-000000000001', 'TEST deal 1', 2,
  '{"enabled": true, "tiers": [{"quantity": 2, "productId": "01a291d0-7eb2-761c-957c-60ff92ff5aef", "count": 1}, {"quantity": 3, "productId": "01a291d0-7eb2-761c-957c-60ff92ff5aef", "count": 2}], "showLocked": true, "line": "", "tag": ""}',
  '{"enabled": true, "items": [{"productId": "01a291d0-7f29-749c-9de8-3a23ee947e2a", "method": "percent", "value": 2000}], "fromQuantity": 2, "title": "", "line": "", "tag": ""}', null),
 ('01a2f100-0004-7000-8000-000000000002', :st, '01a2f100-0003-7000-8000-000000000002', 'TEST deal 2', 2,
  '{"enabled": true, "tiers": [{"quantity": 2, "productId": "01a291d0-7fe3-771c-8761-d76833baf9da", "count": 1}], "showLocked": true, "line": "", "tag": ""}',
  '{"enabled": true, "items": [{"productId": "01a291d0-7f59-7253-b951-96853e3a97e1", "method": "price", "value": 99900}], "fromQuantity": null, "title": "", "line": "", "tag": ""}',
  '{"id": "01a2f100-00ab-7000-8000-000000000001", "status": "running", "startedAt": "2026-12-01T00:00:00.000Z", "endedAt": null, "metric": "revenue",
    "b": {"kind": "deal", "tiers": [{"quantity": 2, "method": "percent", "value": 500}, {"quantity": 1, "method": "percent", "value": 100}], "gift": true, "addon": false}, "kept": null}'),
 ('01a2f100-0004-7000-8000-000000000003', :st, '01a2f100-0003-7000-8000-000000000003', 'TEST deal 3', 1,
  '{"enabled": true, "tiers": [{"quantity": 1, "productId": "01a291d0-7eb2-761c-957c-60ff92ff5aef", "count": 1}], "showLocked": true, "line": "", "tag": ""}', null, null);

-- Carts (open, no market, no code). Every cart whose deals should re-price has a gift pick.
insert into cart (id, store_id, status, visitor_id, deal_gifts) values
 ('01a2f100-0002-7000-8000-000000000001', :st, 'open', null, null),
 ('01a2f100-0002-7000-8000-000000000002', :st, 'open', null, null),
 ('01a2f100-0002-7000-8000-000000000003', :st, 'open', null, '[{"dealId": "01a2f100-0004-7000-8000-000000000001", "variantId": "01a291d0-7ecc-746e-8a45-433e018150aa", "removed": false}]'),
 ('01a2f100-0002-7000-8000-000000000008', :st, 'open', null, null),
 ('01a2f100-0002-7000-8000-000000000004', :st, 'open', null, '[{"dealId": "01a2f100-0004-7000-8000-000000000001", "variantId": "01a291d0-7ecc-746e-8a45-433e018150aa", "removed": false}]'),
 ('01a2f100-0002-7000-8000-000000000005', :st, 'open', null, '[{"dealId": "01a2f100-0004-7000-8000-000000000001", "variantId": "01a291d0-7ed9-7001-a017-3ad2da6d1992", "removed": false}, {"dealId": "01a2f100-0004-7000-8000-000000000002", "variantId": null, "removed": true}]'),
 ('01a2f100-0002-7000-8000-000000000006', :st, 'open', 'parity-visitor-1', '[{"dealId": "01a2f100-0004-7000-8000-000000000002", "variantId": "01a291d0-7fed-729e-a7d3-d6d2cb83e4d4", "removed": false}]'),
 ('01a2f100-0002-7000-8000-000000000007', :st, 'open', 'parity-visitor-3', '[{"dealId": "01a2f100-0004-7000-8000-000000000002", "variantId": "01a291d0-7fed-729e-a7d3-d6d2cb83e4d4", "removed": false}]');
insert into cart_line (id, store_id, cart_id, variant_id, quantity, unit_price_paise, preorder, preorder_campaign_id, sale_ended_from_paise, deal_extra) values
 -- K1: a campaign pre-order, a stale plain price, a line whose campaign was paused (back to the higher of list and added price).
 ('01a2f100-0006-7000-8000-000000000101', :st, '01a2f100-0002-7000-8000-000000000001', '01a291d0-7e65-7437-86a4-350a8087fb92', 1, 1349900, true, '01a2f100-0001-7000-8000-000000000001', null, null),
 ('01a2f100-0006-7000-8000-000000000102', :st, '01a2f100-0002-7000-8000-000000000001', '01a291d0-7e85-725a-aa9d-9a33e10576b8', 2, 100, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000103', :st, '01a2f100-0002-7000-8000-000000000001', '01a291d0-8067-77e3-bdcf-13b362d82a87', 1, 900000, true, '01a2f100-0001-7000-8000-000000000002', 1200000, null),
 -- K2: sold out in the cart turns pre-order; a campaign for another market; a warehouse campaign short of stock.
 ('01a2f100-0006-7000-8000-000000000201', :st, '01a2f100-0002-7000-8000-000000000002', '01a291d0-7e65-7437-86a4-350a8087fb92', 50, 1349900, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000202', :st, '01a2f100-0002-7000-8000-000000000002', '01a291d0-7fc5-755d-8263-d191da3b362c', 1, 5, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000203', :st, '01a2f100-0002-7000-8000-000000000002', '01a291d0-7fdd-73b7-a3db-af2e9a3235ef', 12, 1, false, null, null, null),
 -- K3: deal 1 at tier 2: gift to Rs 0 x1, add-on at 20% off x1, an add-on the deal does not offer (out).
 ('01a2f100-0006-7000-8000-000000000301', :st, '01a2f100-0002-7000-8000-000000000003', '01a291d0-7f23-71dc-942c-2f84f71254f5', 2, 299900, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000302', :st, '01a2f100-0002-7000-8000-000000000003', '01a291d0-7ecc-746e-8a45-433e018150aa', 3, 269900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000001", "kind": "gift"}'),
 ('01a2f100-0006-7000-8000-000000000303', :st, '01a2f100-0002-7000-8000-000000000003', '01a291d0-7f3d-73ba-b3de-f60fc00be2b0', 2, 299900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000001", "kind": "addon"}'),
 ('01a2f100-0006-7000-8000-000000000304', :st, '01a2f100-0002-7000-8000-000000000003', '01a291d0-7fa4-766d-b452-3d33d15ae2df', 1, 1099900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000001", "kind": "addon"}'),
 -- K4: tier 3 met, gift picked and not in the cart: it comes back x2 at Rs 0.
 ('01a2f100-0006-7000-8000-000000000401', :st, '01a2f100-0002-7000-8000-000000000004', '01a291d0-7f23-71dc-942c-2f84f71254f5', 3, 299900, false, null, null, null),
 -- K5: picked gift colour sold out (stays away); a paused deal's gift (out); an add-on below its tier (out).
 ('01a2f100-0006-7000-8000-000000000501', :st, '01a2f100-0002-7000-8000-000000000005', '01a291d0-7f23-71dc-942c-2f84f71254f5', 2, 299900, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000502', :st, '01a2f100-0002-7000-8000-000000000005', '01a291d0-7ecc-746e-8a45-433e018150aa', 1, 0, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000003", "kind": "gift"}'),
 -- K8: no gift picked: Next skips the deal re-price (see cart.rs), so the add-on keeps its price.
 ('01a2f100-0006-7000-8000-000000000801', :st, '01a2f100-0002-7000-8000-000000000008', '01a291d0-7f23-71dc-942c-2f84f71254f5', 2, 299900, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000802', :st, '01a2f100-0002-7000-8000-000000000008', '01a291d0-7f3d-73ba-b3de-f60fc00be2b0', 1, 299900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000001", "kind": "addon"}'),
 -- K6 (visitor in B) and K7 (visitor in A): deal 2 with its gift and add-on.
 ('01a2f100-0006-7000-8000-000000000601', :st, '01a2f100-0002-7000-8000-000000000006', '01a291d0-7f53-7509-9358-ab09bea4b8e9', 2, 299900, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000602', :st, '01a2f100-0002-7000-8000-000000000006', '01a291d0-7fed-729e-a7d3-d6d2cb83e4d4', 1, 699900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000002", "kind": "gift"}'),
 ('01a2f100-0006-7000-8000-000000000603', :st, '01a2f100-0002-7000-8000-000000000006', '01a291d0-7f6a-74d9-8a76-81a06f35ca86', 1, 299900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000002", "kind": "addon"}'),
 ('01a2f100-0006-7000-8000-000000000701', :st, '01a2f100-0002-7000-8000-000000000007', '01a291d0-7f53-7509-9358-ab09bea4b8e9', 2, 299900, false, null, null, null),
 ('01a2f100-0006-7000-8000-000000000702', :st, '01a2f100-0002-7000-8000-000000000007', '01a291d0-7fed-729e-a7d3-d6d2cb83e4d4', 1, 699900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000002", "kind": "gift"}'),
 ('01a2f100-0006-7000-8000-000000000703', :st, '01a2f100-0002-7000-8000-000000000007', '01a291d0-7f6a-74d9-8a76-81a06f35ca86', 1, 299900, false, null, null, '{"dealId": "01a2f100-0004-7000-8000-000000000002", "kind": "addon"}');

-- A made-up signed-in shopper: two addresses, a delivered paid order, a cancelled one, a test one.
insert into customer (id, store_id, email, name, phone, tags, accepts_marketing, default_address) values
 ('01a2f100-0005-7000-8000-000000000001', :st, 'parity.shopper@example.test', 'Test Parity Shopper', '+1 555 0100', '{vip,parity}', true,
  '{"name": "Test Parity Shopper", "line1": "12 Test Lane", "line2": "Unit 5", "city": "Testville", "stateCode": "MH", "pincode": "400001", "country": "IN"}');
insert into customer_address (id, store_id, customer_id, name, line1, line2, city, state_code, pincode, phone, is_default) values
 ('01a2f100-0007-7000-8000-000000000001', :st, '01a2f100-0005-7000-8000-000000000001', 'Test Parity Shopper', '12 Test Lane', 'Unit 5', 'Testville', 'MH', '400001', '+1 555 0100', true),
 ('01a2f100-0007-7000-8000-000000000002', :st, '01a2f100-0005-7000-8000-000000000001', 'Test Office', '9 Sample Road', null, 'Exampleton', 'KA', '560001', '+1 555 0101', false);
insert into customer_session (id, store_id, customer_id, token_hash, expires_at) values
 ('01a2f100-0008-7000-8000-000000000001', :st, '01a2f100-0005-7000-8000-000000000001',
  encode(sha256(convert_to('parityShopperToken0000000000000001', 'UTF8')), 'hex'), '2036-01-01T00:00:00Z');
insert into "order" (id, store_id, number, customer_id, status, payment_status, fulfillment_status, subtotal_paise, shipping_paise, total_paise, placed_at, import_meta, is_test) values
 ('01a2f100-0009-7000-8000-000000000001', :st, 990001, '01a2f100-0005-7000-8000-000000000001', 'open', 'paid', 'delivered', 599800, 59900, 659700, '2026-11-01T10:00:00Z', null, false),
 ('01a2f100-0009-7000-8000-000000000002', :st, 990002, '01a2f100-0005-7000-8000-000000000001', 'cancelled', 'unpaid', 'unfulfilled', 599800, 0, 599800, '2026-11-04T10:00:00Z',
  '{"name": "#W990002", "cancelledAt": "2026-11-05T10:00:00.000Z"}', false),
 ('01a2f100-0009-7000-8000-000000000003', :st, 990003, '01a2f100-0005-7000-8000-000000000001', 'open', 'paid', 'unfulfilled', 100, 0, 100, '2026-11-06T10:00:00Z', null, true);
insert into order_line (id, store_id, order_id, variant_id, quantity, unit_price_paise, title, variant_title) values
 ('01a2f100-000a-7000-8000-000000000001', :st, '01a2f100-0009-7000-8000-000000000001', '01a291d0-7f23-71dc-942c-2f84f71254f5', 1, 299900, null, null),
 ('01a2f100-000a-7000-8000-000000000002', :st, '01a2f100-0009-7000-8000-000000000001', '01a291d0-7f3d-73ba-b3de-f60fc00be2b0', 1, 299900, 'Nezuko pad (old name)', 'Default'),
 ('01a2f100-000a-7000-8000-000000000003', :st, '01a2f100-0009-7000-8000-000000000002', '01a291d0-7e85-725a-aa9d-9a33e10576b8', 2, 299900, 'Bruce Lee pad', null),
 ('01a2f100-000a-7000-8000-000000000004', :st, '01a2f100-0009-7000-8000-000000000003', '01a291d0-7e85-725a-aa9d-9a33e10576b8', 1, 100, 'Test only', null);
insert into shipment (id, store_id, order_id, provider, carrier, waybill, status, tracking_url, tracking, created_at) values
 ('01a2f100-000b-7000-8000-000000000001', :st, '01a2f100-0009-7000-8000-000000000001', 'delhivery', null, 'TEST555001', 'delivered', null,
  '{"trackingUrl": "https://track.example.test/TEST555001"}', '2026-11-02T10:00:00Z'),
 ('01a2f100-000b-7000-8000-000000000002', :st, '01a2f100-0009-7000-8000-000000000001', 'delhivery', 'Test Courier', 'TEST555000', 'cancelled', 'https://track.example.test/TEST555000', null, '2026-11-01T12:00:00Z');

-- Picked recommendations: inosuke pad (related and complementary), aeperion (a sold-out pick).
insert into product_recommendation (id, store_id, product_id, recommended_id, intent, position) values
 ('01a2f100-000c-7000-8000-000000000001', :st, '01a291d0-7f11-7742-a457-1def5ba24f81', '01a291d0-7f89-7699-ac69-3f31c6d5bab1', 'related', 0),
 ('01a2f100-000c-7000-8000-000000000002', :st, '01a291d0-7f11-7742-a457-1def5ba24f81', '01a291d0-7f29-749c-9de8-3a23ee947e2a', 'related', 1),
 ('01a2f100-000c-7000-8000-000000000003', :st, '01a291d0-7f11-7742-a457-1def5ba24f81', '01a291d0-7eb2-761c-957c-60ff92ff5aef', 'complementary', 0),
 ('01a2f100-000c-7000-8000-000000000004', :st, '01a291d0-7e3e-76f3-beda-c54ec1158624', '01a291d0-7dd7-77dc-8323-589d63997117', 'complementary', 0);
commit;
