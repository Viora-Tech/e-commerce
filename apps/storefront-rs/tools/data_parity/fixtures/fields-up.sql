-- Test rows for the storefront-rs page data parity check (extra fields, content entries, Reviews).
-- LOCAL DATABASE ONLY. Undo with fields-down.sql. Every id starts with 01a2f000-.
begin;
set local app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';

-- Files: a PDF (not an image), an image with sized copies (review photo), a PNG without a type.
insert into media (id, store_id, url, alt, width, height, content_type, status, variants, created_at) values
 ('01a2f000-0001-7000-8000-000000000001', '01a291d0-7db4-7741-8351-91fff6736828', 'https://cdn.example.test/manual.pdf', 'Manual', null, null, 'application/pdf', 'ready', null, '2026-01-01T00:00:00Z'),
 ('01a2f000-0001-7000-8000-000000000002', '01a291d0-7db4-7741-8351-91fff6736828', 'https://cdn.example.test/review-photo.jpg', 'Photo', 2000, 1500, 'image/jpeg', 'ready',
  '{"320": {"webp": "https://cdn.example.test/review-photo-320.webp", "avif": "x"}, "640": {"webp": "https://cdn.example.test/review-photo-640.webp", "avif": "x"}, "1280": {"webp": "https://cdn.example.test/review-photo-1280.webp", "avif": "x"}}', '2026-01-01T00:00:01Z'),
 ('01a2f000-0001-7000-8000-000000000003', '01a291d0-7db4-7741-8351-91fff6736828', 'https://cdn.example.test/icon.png?v=2', null, 64, null, null, 'ready', null, '2026-01-01T00:00:02Z');

-- Content types and entries.
insert into metaobject_definition (id, store_id, type, name, fields, storefront_access) values
 ('01a2f000-0004-7000-8000-000000000001', '01a291d0-7db4-7741-8351-91fff6736828', 'spec_sheet', 'Spec sheet',
  '[{"key":"title","type":"single_line_text","list":false},{"key":"dpi","type":"number_integer","list":false},{"key":"image","type":"file","list":false},{"key":"related","type":"metaobject_reference","list":false},{"key":"product","type":"product_reference","list":false},{"key":"price","type":"money","list":false},{"key":"empty","type":"single_line_text","list":false}]', true),
 ('01a2f000-0004-7000-8000-000000000002', '01a291d0-7db4-7741-8351-91fff6736828', 'faq', 'FAQ',
  '[{"key":"question","type":"single_line_text","list":false},{"key":"answer","type":"rich_text","list":false}]', true),
 ('01a2f000-0004-7000-8000-000000000003', '01a291d0-7db4-7741-8351-91fff6736828', 'secret', 'Secret',
  '[{"key":"code","type":"single_line_text","list":false}]', false);

insert into metaobject (id, store_id, definition_id, handle, fields, status, created_at) values
 ('01a2f000-0005-7000-8000-000000000001', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0004-7000-8000-000000000001', 'shion-spec',
  '{"title":"Shion spec","dpi":26000,"image":"01a291d0-7de5-75d0-a5a2-3f760a8f6abe","related":"01a2f000-0005-7000-8000-000000000002","product":"01a291d0-7e0d-751c-a28b-3f18aa35a5ae","price":{"amount":129900,"currency":"USD"},"empty":""}', 'active', '2026-01-02T00:00:00Z'),
 ('01a2f000-0005-7000-8000-000000000002', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0004-7000-8000-000000000002', 'shipping-time',
  '{"question":"How fast is shipping?","answer":{"root":{"type":"root","children":[{"type":"paragraph","children":[{"type":"text","text":"Two to ","format":0},{"type":"text","text":"four","format":1},{"type":"text","text":" days & <free>.","format":0}]}]}}}', 'active', '2026-01-02T00:00:01Z'),
 ('01a2f000-0005-7000-8000-000000000003', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0004-7000-8000-000000000002', 'returns',
  '{"question":"Can I return it?","answer":"Yes, within 7 days."}', 'active', '2026-01-02T00:00:02Z'),
 ('01a2f000-0005-7000-8000-000000000004', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0004-7000-8000-000000000002', 'draft-faq',
  '{"question":"Draft?"}', 'draft', '2026-01-02T00:00:03Z'),
 ('01a2f000-0005-7000-8000-000000000005', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0004-7000-8000-000000000003', 'hidden',
  '{"code":"x"}', 'active', '2026-01-02T00:00:04Z');

-- Product extra fields: every type.
insert into metafield_definition (id, store_id, owner_type, namespace, key, name, type, list, validations, storefront_access, position) values
 ('01a2f000-0002-7000-8000-000000000001', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'subtitle', 'Subtitle', 'single_line_text', false, '{}', true, 1),
 ('01a2f000-0002-7000-8000-000000000002', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'notes', 'Notes', 'multi_line_text', false, '{}', true, 2),
 ('01a2f000-0002-7000-8000-000000000003', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'details', 'Details', 'rich_text', false, '{}', true, 3),
 ('01a2f000-0002-7000-8000-000000000004', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'warranty_months', 'Warranty', 'number_integer', false, '{}', true, 4),
 ('01a2f000-0002-7000-8000-000000000005', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'ratio', 'Ratio', 'number_decimal', false, '{}', true, 5),
 ('01a2f000-0002-7000-8000-000000000006', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'in_box', 'In box', 'boolean', false, '{}', true, 6),
 ('01a2f000-0002-7000-8000-000000000007', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'launch_date', 'Launch', 'date', false, '{}', true, 7),
 ('01a2f000-0002-7000-8000-000000000008', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'restock_at', 'Restock', 'date_time', false, '{}', true, 8),
 ('01a2f000-0002-7000-8000-000000000009', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'manual_url', 'Manual URL', 'url', false, '{}', true, 9),
 ('01a2f000-0002-7000-8000-000000000010', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'accent', 'Accent', 'color', false, '{}', true, 10),
 ('01a2f000-0002-7000-8000-000000000011', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'msrp', 'MSRP', 'money', false, '{}', true, 11),
 ('01a2f000-0002-7000-8000-000000000012', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'finish', 'Finish', 'choice', false, '{"choices":["Matte","Gloss"]}', true, 12),
 ('01a2f000-0002-7000-8000-000000000013', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'features', 'Features', 'choice', true, '{"choices":["Fast","Quiet"]}', true, 13),
 ('01a2f000-0002-7000-8000-000000000014', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'size_chart', 'Size chart', 'link', false, '{}', true, 14),
 ('01a2f000-0002-7000-8000-000000000015', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'score', 'Score', 'rating', false, '{"ratingMax":10}', true, 15),
 ('01a2f000-0002-7000-8000-000000000016', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'heft', 'Heft', 'measurement', false, '{"measure":"weight"}', true, 16),
 ('01a2f000-0002-7000-8000-000000000017', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'size', 'Size', 'measurement', false, '{"measure":"length"}', true, 17),
 ('01a2f000-0002-7000-8000-000000000018', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'capacities', 'Capacities', 'measurement', true, '{"measure":"volume"}', true, 18),
 ('01a2f000-0002-7000-8000-000000000019', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'spec_sheet', 'Spec PDF', 'file', false, '{}', true, 19),
 ('01a2f000-0002-7000-8000-000000000020', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'gallery', 'Gallery', 'file', true, '{}', true, 20),
 ('01a2f000-0002-7000-8000-000000000021', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'pair_with', 'Pair with', 'product_reference', false, '{}', true, 21),
 ('01a2f000-0002-7000-8000-000000000022', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'bundle', 'Bundle', 'product_reference', true, '{}', true, 22),
 ('01a2f000-0002-7000-8000-000000000023', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'series', 'Series', 'collection_reference', false, '{}', true, 23),
 ('01a2f000-0002-7000-8000-000000000024', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'guide', 'Guide', 'page_reference', false, '{}', true, 24),
 ('01a2f000-0002-7000-8000-000000000025', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'default_variant', 'Default variant', 'variant_reference', false, '{}', true, 25),
 ('01a2f000-0002-7000-8000-000000000026', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'review_post', 'Review post', 'article_reference', false, '{}', true, 26),
 ('01a2f000-0002-7000-8000-000000000027', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'spec', 'Spec', 'metaobject_reference', false, '{}', true, 27),
 ('01a2f000-0002-7000-8000-000000000028', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'faqs', 'FAQs', 'metaobject_reference', true, '{}', true, 28),
 ('01a2f000-0002-7000-8000-000000000029', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'specs_table', 'Specs table', 'group', false,
  '{"subfields":[{"key":"label","name":"Label","type":"single_line_text"},{"key":"icon","name":"Icon","type":"file"},{"key":"price","name":"Price","type":"money"}]}', true, 29),
 ('01a2f000-0002-7000-8000-000000000030', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'sizes', 'Sizes', 'number_integer', true, '{}', true, 30),
 ('01a2f000-0002-7000-8000-000000000031', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'ratios', 'Ratios', 'number_decimal', true, '{}', true, 31),
 ('01a2f000-0002-7000-8000-000000000032', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'prices', 'Prices', 'money', true, '{}', true, 32),
 ('01a2f000-0002-7000-8000-000000000033', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'swatches', 'Swatches', 'color', true, '{}', true, 33),
 ('01a2f000-0002-7000-8000-000000000034', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'links', 'Links', 'link', true, '{}', true, 34),
 ('01a2f000-0002-7000-8000-000000000035', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'custom', 'internal', 'Internal', 'single_line_text', false, '{}', false, 35),
 ('01a2f000-0002-7000-8000-000000000036', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'reviews', 'rating', 'Copied rating', 'rating', false, '{}', true, 36),
 ('01a2f000-0002-7000-8000-000000000037', '01a291d0-7db4-7741-8351-91fff6736828', 'product', 'specs', 'dpi', 'DPI', 'number_integer', false, '{}', true, 37),
 -- Collection extra fields.
 ('01a2f000-0002-7000-8000-000000000041', '01a291d0-7db4-7741-8351-91fff6736828', 'collection', 'custom', 'banner_text', 'Banner', 'single_line_text', false, '{}', true, 1),
 ('01a2f000-0002-7000-8000-000000000042', '01a291d0-7db4-7741-8351-91fff6736828', 'collection', 'custom', 'hero', 'Hero', 'file', false, '{}', true, 2),
 ('01a2f000-0002-7000-8000-000000000043', '01a291d0-7db4-7741-8351-91fff6736828', 'collection', 'custom', 'featured', 'Featured', 'product_reference', false, '{}', true, 3),
 ('01a2f000-0002-7000-8000-000000000044', '01a291d0-7db4-7741-8351-91fff6736828', 'collection', 'custom', 'faq', 'FAQ', 'metaobject_reference', false, '{}', true, 4);

-- Values: 1337gear-shion-glasspad (P1) has every field; abyss (P2) a few; aeperion (P3) only the copied rating.
insert into metafield (id, store_id, definition_id, owner_type, owner_id, value)
select ('01a2f000-0003-7000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, '01a291d0-7db4-7741-8351-91fff6736828',
       ('01a2f000-0002-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'product', '01a291d0-7dd7-77dc-8323-589d63997117', v::jsonb
from (values
 (1, '"Glass, but smooth"'),
 (2, '"Line one\nLine two"'),
 (3, '{"root":{"type":"root","children":[{"type":"heading","tag":"h3","children":[{"type":"text","text":"Why glass"}]},{"type":"list","listType":"bullet","children":[{"type":"listitem","children":[{"type":"text","text":"Fast"}]},{"type":"listitem","children":[{"type":"link","url":"https://example.test/a?b=1&c=2","children":[{"type":"text","text":"Link"}]}]}]}]}}'),
 (4, '24'),
 (5, '1.50'),
 (6, 'true'),
 (7, '"2026-03-01"'),
 (8, '"2026-10-02T04:30:00.000Z"'),
 (9, '"https://example.test/manual"'),
 (10, '"#1a2b3c"'),
 (11, '{"amount": 499950, "currency": "INR"}'),
 (12, '"Matte"'),
 (13, '["Fast", "Quiet"]'),
 (14, '{"label": "Size chart", "url": "/pages/size-chart"}'),
 (15, '{"value": 8.5, "max": 10}'),
 (16, '{"value": 1.5, "unit": "kg"}'),
 (17, '{"value": 49, "unit": "cm"}'),
 (18, '[{"value": 500, "unit": "ml"}, {"value": 1.0, "unit": "l"}, {"value": 16, "unit": "fl_oz"}]'),
 (19, '"01a2f000-0001-7000-8000-000000000001"'),
 (20, '["01a291d0-7de5-75d0-a5a2-3f760a8f6abe", "01a2f000-0001-7000-8000-000000000003", "01a2f000-0001-7000-8000-0000000000ff"]'),
 (21, '"01a291d0-7e0d-751c-a28b-3f18aa35a5ae"'),
 (22, '["01a291d0-7e3e-76f3-beda-c54ec1158624", "01a2f000-ffff-7000-8000-000000000000", "01a291d0-7e6c-7433-a97b-cf4681fe6c44"]'),
 (23, '"01a291d0-91d8-7644-97c0-d7d55cd7bdbf"'),
 (24, '"01a291d0-8aa7-7566-9be8-e28150958f5e"'),
 (25, '"01a291d0-7dfe-733a-a83e-0bf2e182a071"'),
 (26, '"01a2f000-ffff-7000-8000-000000000001"'),
 (27, '"01a2f000-0005-7000-8000-000000000001"'),
 (28, '["01a2f000-0005-7000-8000-000000000002", "01a2f000-0005-7000-8000-000000000004", "01a2f000-0005-7000-8000-000000000003"]'),
 (29, '[{"label": "DPI", "icon": "01a291d0-7de5-75d0-a5a2-3f760a8f6abe", "price": {"amount": 100, "currency": "INR"}}, {"label": "Manual", "icon": "01a2f000-0001-7000-8000-000000000001"}, {"label": "None", "icon": null}]'),
 (30, '[1, 2, 3]'),
 (31, '[1.5, 2.0, 0.1]'),
 (32, '[{"amount": 1000, "currency": "USD"}, {"amount": 250, "currency": "EUR"}]'),
 (33, '["#fff", "#00000080"]'),
 (34, '[{"label": "A", "url": "/a"}, {"url": "/b"}]'),
 (35, '"secret"'),
 (36, '{"value": 3.2, "max": 5}'),
 (37, '26000')
) as t(n, v);

insert into metafield (id, store_id, definition_id, owner_type, owner_id, value) values
 ('01a2f000-0003-7000-8000-000000000201', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000001', 'product', '01a291d0-7e0d-751c-a28b-3f18aa35a5ae', '"Abyss subtitle"'),
 ('01a2f000-0003-7000-8000-000000000202', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000027', 'product', '01a291d0-7e0d-751c-a28b-3f18aa35a5ae', '"01a2f000-0005-7000-8000-000000000005"'),
 ('01a2f000-0003-7000-8000-000000000203', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000003', 'product', '01a291d0-7e0d-751c-a28b-3f18aa35a5ae', '"Plain words"'),
 ('01a2f000-0003-7000-8000-000000000204', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000001', 'product', '01a291d0-7e3e-76f3-beda-c54ec1158624', '""'),
 ('01a2f000-0003-7000-8000-000000000301', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000036', 'product', '01a291d0-7e3e-76f3-beda-c54ec1158624', '{"value": 4.1, "max": 5}'),
 ('01a2f000-0003-7000-8000-000000000401', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000041', 'collection', '01a291d0-91d8-7644-97c0-d7d55cd7bdbf', '"All the glass"'),
 ('01a2f000-0003-7000-8000-000000000402', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000042', 'collection', '01a291d0-91d8-7644-97c0-d7d55cd7bdbf', '"01a291d0-7de5-75d0-a5a2-3f760a8f6abe"'),
 ('01a2f000-0003-7000-8000-000000000403', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000043', 'collection', '01a291d0-91d8-7644-97c0-d7d55cd7bdbf', '"01a291d0-7dd7-77dc-8323-589d63997117"'),
 ('01a2f000-0003-7000-8000-000000000404', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0002-7000-8000-000000000044', 'collection', '01a291d0-91fb-742f-978c-7ad7e36f9e25', '"01a2f000-0005-7000-8000-000000000003"');

-- The Reviews app, installed with its default settings, and some reviews.
update store set apps = jsonb_set(apps, '{installed}', (apps -> 'installed') || '["reviews"]') where id = '01a291d0-7db4-7741-8351-91fff6736828';

insert into review (id, store_id, product_id, rating, title, body, reviewer_name, status, verified_buyer, source, featured, created_at) values
 ('01a2f000-0006-7000-8000-000000000001', '01a291d0-7db4-7741-8351-91fff6736828', '01a291d0-7dd7-77dc-8323-589d63997117', 5, 'Superb', 'Glides well.', 'asha V.', 'published', true, 'storefront', false, '2026-02-01T10:00:00Z'),
 ('01a2f000-0006-7000-8000-000000000002', '01a291d0-7db4-7741-8351-91fff6736828', '01a291d0-7dd7-77dc-8323-589d63997117', 4, 'Good', 'A bit loud.', ' ravi K.', 'published', false, 'judgeme', false, '2026-02-02T10:00:00Z'),
 ('01a2f000-0006-7000-8000-000000000003', '01a291d0-7db4-7741-8351-91fff6736828', '01a291d0-7dd7-77dc-8323-589d63997117', 5, '', 'Waiting', 'Neha', 'pending', false, 'storefront', false, '2026-02-03T10:00:00Z'),
 ('01a2f000-0006-7000-8000-000000000004', '01a291d0-7db4-7741-8351-91fff6736828', '01a291d0-7e0d-751c-a28b-3f18aa35a5ae', 3, 'Okay', 'Fine.', 'émile', 'published', true, 'storefront', true, '2026-01-15T10:00:00Z'),
 ('01a2f000-0006-7000-8000-000000000005', '01a291d0-7db4-7741-8351-91fff6736828', null, 4, 'Nice shop', 'Fast delivery.', 'Kiran', 'published', true, 'judgeme', false, '2026-02-04T10:00:00Z'),
 ('01a2f000-0006-7000-8000-000000000006', '01a291d0-7db4-7741-8351-91fff6736828', '01a291d0-7e0d-751c-a28b-3f18aa35a5ae', 4, 'Hidden', 'x', 'Z', 'hidden', false, 'storefront', false, '2026-02-05T10:00:00Z');

insert into review_media (id, store_id, review_id, media_id, position) values
 ('01a2f000-0007-7000-8000-000000000001', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0006-7000-8000-000000000005', '01a2f000-0001-7000-8000-000000000002', 0),
 ('01a2f000-0007-7000-8000-000000000002', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0006-7000-8000-000000000001', '01a2f000-0001-7000-8000-000000000003', 1),
 ('01a2f000-0007-7000-8000-000000000003', '01a291d0-7db4-7741-8351-91fff6736828', '01a2f000-0006-7000-8000-000000000001', null, 0);
commit;
